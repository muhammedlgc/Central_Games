import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as yauzl from 'yauzl';
import * as yazl from 'yazl';
import { safeJoin } from './installer';
import { backupSaves, resolveSaveDir } from './saves';
import { Game } from './types';

/** O plano grátis do Supabase aceita arquivos de até 50 MB. */
export const MAX_SAVE_BYTES = 49 * 1024 * 1024;
const MAX_HASH_BYTES = 300 * 1024 * 1024;
const KEEP_VERSIONS = 5;

export interface CloudSave {
  id: string;
  contentHash: string;
  deviceName: string | null;
  createdAt: string;
  sizeBytes: number;
  storagePath: string;
}

/** O que a sincronização precisa da nuvem. A implementação real usa o Supabase. */
export interface CloudApi {
  latestSave(gameId: string): Promise<CloudSave | null>;
  uploadSave(gameId: string, data: Buffer, meta: { contentHash: string; deviceName: string }): Promise<CloudSave>;
  downloadSave(save: CloudSave): Promise<Buffer>;
  pruneSaves(gameId: string, keep: number): Promise<void>;
}

export type ConflictChoice = 'cloud' | 'local' | 'cancel';

export interface SyncDeps {
  cloud: CloudApi;
  backupsRoot: string;
  deviceName: string;
  /** Pergunta ao usuário qual save manter quando este PC e a nuvem divergem. */
  askConflict(info: { gameName: string; cloud: CloudSave; localHasFiles: boolean }): Promise<ConflictChoice>;
}

/* ---------- arquivos de save: listar, hashear, empacotar, desempacotar ---------- */

interface SaveFile {
  index: number;
  rel: string;
  abs: string;
  size: number;
}

async function walk(root: string, rel: string, index: number, out: SaveFile[]): Promise<void> {
  const dir = rel ? path.join(root, rel) : root;
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) await walk(root, r, index, out);
    else if (e.isFile()) {
      const abs = path.join(root, ...r.split('/'));
      out.push({ index, rel: r, abs, size: (await fs.promises.stat(abs)).size });
    }
  }
}

async function collectFiles(dirs: string[], installDir: string): Promise<SaveFile[]> {
  const out: SaveFile[] = [];
  for (let i = 0; i < dirs.length; i++) {
    const root = resolveSaveDir(dirs[i], installDir);
    if (fs.existsSync(root) && (await fs.promises.stat(root)).isDirectory()) await walk(root, '', i, out);
  }
  return out.sort((a, b) => a.index - b.index || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

async function hashFiles(files: SaveFile[]): Promise<string | null> {
  if (files.length === 0) return null;
  if (files.reduce((s, f) => s + f.size, 0) > MAX_HASH_BYTES) throw new Error('A pasta de save é grande demais para sincronizar.');
  const all = crypto.createHash('sha256');
  for (const f of files) all.update(`${f.index}/${f.rel}:${f.size}:${await sha256File(f.abs)}\n`);
  return all.digest('hex');
}

/** Impressão digital do conteúdo dos saves. null = não há nenhum arquivo de save. */
export async function hashSaves(dirs: string[], installDir: string): Promise<string | null> {
  return hashFiles(await collectFiles(dirs, installDir));
}

export async function packSaves(
  dirs: string[],
  installDir: string,
): Promise<{ data: Buffer; contentHash: string } | null> {
  const files = await collectFiles(dirs, installDir);
  const contentHash = await hashFiles(files);
  if (!contentHash) return null;
  const zip = new yazl.ZipFile();
  for (const f of files) zip.addFile(f.abs, `${f.index}/${f.rel}`);
  zip.addBuffer(Buffer.from(JSON.stringify({ app: 'central-de-jogos', contentHash, dirs: dirs.length })), 'manifest.json');
  zip.end();
  const chunks: Buffer[] = [];
  for await (const c of zip.outputStream) chunks.push(c as Buffer);
  return { data: Buffer.concat(chunks), contentHash };
}

/** Escreve o conteúdo do save nas pastas deste PC. Só cria/sobrescreve; nunca apaga. */
export async function unpackSaves(data: Buffer, dirs: string[], installDir: string): Promise<void> {
  const zf = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.fromBuffer(data, { lazyEntries: true }, (err, z) => (err || !z ? reject(err) : resolve(z))),
  );
  await new Promise<void>((resolve, reject) => {
    zf.on('error', reject);
    zf.on('end', resolve);
    zf.on('entry', (entry: yauzl.Entry) => {
      const m = /^(\d+)\/(.+)$/.exec(entry.fileName);
      if (!m || entry.fileName.endsWith('/') || Number(m[1]) >= dirs.length) return zf.readEntry();
      let target: string;
      try {
        target = safeJoin(resolveSaveDir(dirs[Number(m[1])], installDir), m[2]);
      } catch (e) {
        return reject(e);
      }
      fs.promises
        .mkdir(path.dirname(target), { recursive: true })
        .then(
          () =>
            new Promise<void>((res, rej) =>
              zf.openReadStream(entry, (err, stream) => {
                if (err || !stream) return rej(err ?? new Error('Falha ao ler o save.'));
                const out = fs.createWriteStream(target);
                stream.pipe(out);
                out.on('finish', res);
                out.on('error', rej);
                stream.on('error', rej);
              }),
            ),
        )
        .then(() => zf.readEntry())
        .catch(reject);
    });
    zf.readEntry();
  });
}

/* ---------- decisões (funções puras, fáceis de testar) ---------- */

export type PullDecision = 'nothing' | 'adopt' | 'download' | 'ask';

/**
 * Antes de jogar: o que fazer com o save da nuvem?
 *  - nothing: nada a baixar (sem save na nuvem, ou este PC já está em dia)
 *  - adopt:   o local já é idêntico ao da nuvem; só registrar
 *  - download: a nuvem é mais nova e o local não tem alterações próprias
 *  - ask:     os dois mudaram (ou é a primeira vez e já existem saves locais): perguntar
 */
export function decidePull(a: {
  cloud: CloudSave | null;
  lastCloudId: string | null;
  lastHash: string | null;
  localHash: string | null;
}): PullDecision {
  const { cloud, lastCloudId, lastHash, localHash } = a;
  if (!cloud) return 'nothing';
  if (cloud.id === lastCloudId) return 'nothing';
  if (localHash && localHash === cloud.contentHash) return 'adopt';
  if (!localHash) return 'download';
  if (lastHash && localHash === lastHash) return 'download';
  return 'ask';
}

/** Depois de jogar: o save local mudou desde a última sincronização? */
export function shouldPush(localHash: string | null, lastHash: string | null): boolean {
  return !!localHash && localHash !== lastHash;
}

/* ---------- sincronização ---------- */

export type PullOutcome = 'nothing' | 'adopted' | 'downloaded' | 'kept-local' | 'cancelled';
export type PushOutcome = 'skipped' | 'uploaded' | 'too-big';

export class SaveSync {
  constructor(private readonly deps: SyncDeps) {}

  private withSync(g: Game, cloud: CloudSave, localHash: string | null): Game {
    return { ...g, sync: { lastHash: localHash, lastCloudId: cloud.id, lastSyncAt: new Date().toISOString() } };
  }

  /** Chamar antes de abrir o jogo. */
  async beforePlay(game: Game): Promise<{ game: Game; outcome: PullOutcome }> {
    if (game.saveDirs.length === 0) return { game, outcome: 'nothing' };
    const cloud = await this.deps.cloud.latestSave(game.id);
    const localHash = await hashSaves(game.saveDirs, game.installDir);
    const decision = decidePull({ cloud, lastCloudId: game.sync.lastCloudId, lastHash: game.sync.lastHash, localHash });

    if (decision === 'nothing' || !cloud) return { game, outcome: 'nothing' };
    if (decision === 'adopt') return { game: this.withSync(game, cloud, localHash), outcome: 'adopted' };

    if (decision === 'ask') {
      const choice = await this.deps.askConflict({ gameName: game.name, cloud, localHasFiles: !!localHash });
      if (choice === 'cancel') return { game, outcome: 'cancelled' };
      if (choice === 'local') return { game, outcome: 'kept-local' }; // será enviado ao fechar o jogo
    }

    const data = await this.deps.cloud.downloadSave(cloud);
    await backupSaves(this.deps.backupsRoot, game.id, game.saveDirs, game.installDir);
    await unpackSaves(data, game.saveDirs, game.installDir);
    const after = await hashSaves(game.saveDirs, game.installDir);
    return { game: this.withSync(game, cloud, after), outcome: 'downloaded' };
  }

  /** Chamar depois que o jogo fechar. */
  async afterPlay(game: Game): Promise<{ game: Game; outcome: PushOutcome }> {
    if (game.saveDirs.length === 0) return { game, outcome: 'skipped' };
    const localHash = await hashSaves(game.saveDirs, game.installDir);
    if (!shouldPush(localHash, game.sync.lastHash)) return { game, outcome: 'skipped' };

    const packed = await packSaves(game.saveDirs, game.installDir);
    if (!packed) return { game, outcome: 'skipped' };
    if (packed.data.length > MAX_SAVE_BYTES) return { game, outcome: 'too-big' };

    const saved = await this.deps.cloud.uploadSave(game.id, packed.data, {
      contentHash: packed.contentHash,
      deviceName: this.deps.deviceName,
    });
    await this.deps.cloud.pruneSaves(game.id, KEEP_VERSIONS).catch(() => undefined);
    return { game: this.withSync(game, saved, packed.contentHash), outcome: 'uploaded' };
  }

  /** Ao abrir o app: envia saves que ficaram pendentes (ex.: o app foi fechado durante o jogo). */
  async reconcile(game: Game): Promise<{ game: Game; outcome: PushOutcome }> {
    if (game.saveDirs.length === 0) return { game, outcome: 'skipped' };
    const cloud = await this.deps.cloud.latestSave(game.id);
    // Se a nuvem tem uma versão que este PC não conhece, não sobrescrever: o conflito é tratado ao jogar.
    if (cloud && cloud.id !== game.sync.lastCloudId) return { game, outcome: 'skipped' };
    return this.afterPlay(game);
  }
}
