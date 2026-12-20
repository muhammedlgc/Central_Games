import * as fs from 'fs';
import * as path from 'path';
import { pipeline } from 'stream/promises';
import * as yauzl from 'yauzl';
import { Manifest } from './types';

export interface ZipEntryInfo {
  /** Caminho dentro do ZIP, como está gravado. */
  rawName: string;
  /** Caminho relativo à pasta do jogo (sem a pasta-raiz comum, com "/"). */
  path: string;
  size: number;
  crc32: number;
}

export interface ZipContents {
  entries: ZipEntryInfo[];
  /** Pasta-raiz comum removida (ex.: "MeuJogo-1.2/"), ou "" se não havia. */
  stripPrefix: string;
}

export interface Plan {
  toWrite: ZipEntryInfo[];
  added: number;
  changed: number;
  unchanged: number;
  /** Arquivos da versão antiga que não existem mais no ZIP novo. */
  toRemove: string[];
  skippedProtected: number;
  /** Manifesto que deve ser salvo após aplicar o plano. */
  newManifest: Manifest;
}

function openZip(zipPath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true }, (err, zf) => {
      if (err || !zf) reject(err ?? new Error('Não foi possível abrir o ZIP.'));
      else resolve(zf);
    });
  });
}

/** Lê só o índice do ZIP (nome, tamanho, CRC32). Não extrai nada. */
export async function readZip(zipPath: string): Promise<ZipContents> {
  const zf = await openZip(zipPath);
  const raw: { rawName: string; size: number; crc32: number }[] = [];
  await new Promise<void>((resolve, reject) => {
    zf.on('entry', (e: yauzl.Entry) => {
      if (!e.fileName.endsWith('/')) {
        raw.push({ rawName: e.fileName, size: e.uncompressedSize, crc32: e.crc32 });
      }
      zf.readEntry();
    });
    zf.on('end', resolve);
    zf.on('error', reject);
    zf.readEntry();
  });

  const stripPrefix = commonRoot(raw.map((r) => r.rawName));
  const entries = raw
    .map((r) => ({ ...r, path: r.rawName.slice(stripPrefix.length) }))
    .filter((r) => r.path.length > 0 && !r.path.startsWith('__MACOSX/'));
  return { entries, stripPrefix };
}

/** Se todos os arquivos estão dentro de uma única pasta, devolve "pasta/". */
function commonRoot(names: string[]): string {
  const real = names.filter((n) => !n.startsWith('__MACOSX/'));
  if (real.length === 0) return '';
  const first = real[0].split('/')[0];
  if (!real.every((n) => n.includes('/') && n.split('/')[0] === first)) return '';
  return first + '/';
}

const IGNORED_EXE = /(unins|uninstall|crashhandler|crashpad|redist|vc_?redist|dxsetup|dotnet|setup|notification_helper|unitycrash)/i;

/** Sugere executáveis: perto da raiz primeiro, depois os maiores. */
export function findExeCandidates(entries: ZipEntryInfo[]): string[] {
  return entries
    .filter((e) => /\.(exe|bat|cmd)$/i.test(e.path) && !IGNORED_EXE.test(path.posix.basename(e.path)))
    .sort((a, b) => {
      const da = a.path.split('/').length;
      const db = b.path.split('/').length;
      return da - db || b.size - a.size;
    })
    .map((e) => e.path);
}

function norm(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function isProtected(relPath: string, protectedPrefixes: string[]): boolean {
  const p = norm(relPath);
  return protectedPrefixes.some((pre) => {
    const n = norm(pre);
    return n !== '' && (p === n || p.startsWith(n + '/'));
  });
}

/** Garante que o destino fica dentro da pasta do jogo (evita "zip slip"). */
export function safeJoin(root: string, rel: string): string {
  const full = path.resolve(root, ...rel.split('/'));
  const rootResolved = path.resolve(root);
  if (full !== rootResolved && !full.startsWith(rootResolved + path.sep)) {
    throw new Error(`Caminho inválido no ZIP: ${rel}`);
  }
  return full;
}

async function exists(p: string): Promise<fs.Stats | null> {
  try {
    return await fs.promises.stat(p);
  } catch {
    return null;
  }
}

/**
 * Compara o ZIP com o que está instalado e decide o que extrair.
 * - Arquivo igual (tamanho + CRC32) e presente no disco: ignorado.
 * - Arquivos em pastas de save protegidas: nunca sobrescritos; só criados se não existirem.
 */
export async function computePlan(
  contents: ZipContents,
  installDir: string,
  oldManifest: Manifest | null,
  protectedPrefixes: string[],
): Promise<Plan> {
  const plan: Plan = { toWrite: [], added: 0, changed: 0, unchanged: 0, toRemove: [], skippedProtected: 0, newManifest: {} };
  const newPaths = new Set<string>();

  for (const e of contents.entries) {
    const target = safeJoin(installDir, e.path);
    const st = await exists(target);

    if (isProtected(e.path, protectedPrefixes)) {
      if (st) plan.skippedProtected++;
      else plan.toWrite.push(e);
      continue; // arquivos protegidos não entram no manifesto
    }

    newPaths.add(e.path);
    plan.newManifest[e.path] = { size: e.size, crc32: e.crc32 };
    const old = oldManifest?.[e.path];

    if (!old) {
      plan.toWrite.push(e);
      plan.added++;
    } else if (old.size !== e.size || old.crc32 !== e.crc32 || !st || st.size !== e.size) {
      plan.toWrite.push(e);
      plan.changed++;
    } else {
      plan.unchanged++;
    }
  }

  if (oldManifest) {
    for (const oldPath of Object.keys(oldManifest)) {
      if (!newPaths.has(oldPath) && !isProtected(oldPath, protectedPrefixes)) plan.toRemove.push(oldPath);
    }
  }
  return plan;
}

export type ProgressFn = (done: number, total: number, currentFile: string) => void;

/** Extrai apenas as entradas do plano e remove os arquivos que saíram da versão nova. */
export async function applyPlan(
  zipPath: string,
  installDir: string,
  plan: Plan,
  onProgress?: ProgressFn,
): Promise<void> {
  await fs.promises.mkdir(installDir, { recursive: true });

  for (const rel of plan.toRemove) {
    await fs.promises.rm(safeJoin(installDir, rel), { force: true });
  }

  if (plan.toWrite.length === 0) return;
  const wanted = new Map(plan.toWrite.map((e) => [e.rawName, e]));
  const total = wanted.size;
  let done = 0;

  const zf = await openZip(zipPath);
  await new Promise<void>((resolve, reject) => {
    zf.on('error', reject);
    zf.on('end', resolve);
    zf.on('entry', (entry: yauzl.Entry) => {
      const info = wanted.get(entry.fileName);
      if (!info) {
        zf.readEntry();
        return;
      }
      const target = safeJoin(installDir, info.path);
      fs.promises
        .mkdir(path.dirname(target), { recursive: true })
        .then(
          () =>
            new Promise<void>((res, rej) => {
              zf.openReadStream(entry, (err, stream) => {
                if (err || !stream) return rej(err ?? new Error('Falha ao ler o ZIP.'));
                pipeline(stream, fs.createWriteStream(target)).then(res, rej);
              });
            }),
        )
        .then(() => {
          done++;
          onProgress?.(done, total, info.path);
          zf.readEntry();
        })
        .catch(reject);
    });
    zf.readEntry();
  });
}
