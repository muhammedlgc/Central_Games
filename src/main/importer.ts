import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { Library } from './library';
import { applyPlan, computePlan, findExeCandidates, readZip, ProgressFn } from './installer';
import { backupSaves, protectedPrefixes, toPortable, validateSaveDir } from './saves';
import { removeInstallKeepingSaves } from './uninstall';
import { Game, ImportRequest, ImportSummary, ZipInspection } from './types';

export interface Roots {
  gamesRoot: string;
  backupsRoot: string;
  zipsRoot: string;
}

export async function inspectZip(zipPath: string): Promise<ZipInspection> {
  const { entries } = await readZip(zipPath);
  return {
    suggestedName: path.basename(zipPath).replace(/\.zip$/i, '').replace(/[_]+/g, ' ').trim(),
    fileCount: entries.length,
    totalSize: entries.reduce((s, e) => s + e.size, 0),
    exeCandidates: findExeCandidates(entries),
  };
}

function safeFolderName(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim().replace(/\.+$/, '') || 'jogo';
}

/** Instala um jogo novo ou atualiza/reinstala um existente aplicando só o que mudou. */
export async function importGame(
  req: ImportRequest,
  lib: Library,
  roots: Roots,
  onProgress?: ProgressFn,
): Promise<ImportSummary> {
  const existing = req.updateGameId ? lib.get(req.updateGameId) : undefined;
  if (req.updateGameId && !existing) throw new Error('Jogo a atualizar não encontrado na biblioteca.');

  const id = existing?.id ?? req.cloudGameId ?? randomUUID();
  const name = existing?.name ?? req.name.trim();
  if (!name) throw new Error('Informe o nome do jogo.');

  let installDir = existing?.installDir;
  if (!installDir) {
    installDir = path.join(roots.gamesRoot, safeFolderName(name));
    let n = 2;
    while (fs.existsSync(installDir)) installDir = path.join(roots.gamesRoot, `${safeFolderName(name)} (${n++})`);
  }

  const wanted = req.saveDirs.map((s) => s.trim()).filter(Boolean);
  for (const s of wanted) {
    const problem = validateSaveDir(s, installDir);
    if (problem) throw new Error(problem);
  }
  const saveDirs = wanted.length > 0 ? wanted.map((s) => toPortable(s, installDir!)) : existing?.saveDirs ?? [];
  const protectedList = protectedPrefixes(installDir, saveDirs);
  const contents = await readZip(req.zipPath);

  const exe = req.exe || existing?.exe || findExeCandidates(contents.entries)[0];
  if (!exe) throw new Error('Nenhum executável encontrado. Informe qual arquivo abre o jogo.');
  if (!contents.entries.some((e) => e.path.toLowerCase() === exe.toLowerCase())) {
    throw new Error(`O executável "${exe}" não existe dentro do ZIP.`);
  }

  // Backup dos saves ANTES de mexer em qualquer arquivo.
  const backupDir = existing ? await backupSaves(roots.backupsRoot, id, saveDirs, installDir) : null;

  const plan = await computePlan(contents, installDir, existing?.manifest ?? null, protectedList);
  await applyPlan(req.zipPath, installDir, plan, onProgress);

  // Guarda uma cópia do ZIP para poder reinstalar depois (só depois de extrair com sucesso).
  await fs.promises.mkdir(roots.zipsRoot, { recursive: true });
  const zipCopy = path.join(roots.zipsRoot, `${id}.zip`);
  if (path.resolve(req.zipPath).toLowerCase() !== path.resolve(zipCopy).toLowerCase()) {
    await fs.promises.copyFile(req.zipPath, zipCopy);
  }

  const now = new Date().toISOString();
  const game: Game = {
    id,
    name,
    installDir,
    exe,
    saveDirs,
    zipPath: zipCopy,
    manifest: plan.newManifest,
    addedAt: existing?.addedAt ?? now,
    updatedAt: now,
    lastPlayedAt: existing?.lastPlayedAt ?? null,
    sync: existing?.sync ?? { lastHash: null, lastCloudId: null, lastSyncAt: null },
  };
  lib.upsert(game);

  return {
    gameId: id,
    added: plan.added,
    changed: plan.changed,
    unchanged: plan.unchanged,
    removed: plan.toRemove.length,
    skippedProtected: plan.skippedProtected,
    backupDir,
  };
}

/** Desinstala: apaga os arquivos do jogo, mas mantém saves, biblioteca e a cópia do ZIP. */
export async function uninstallGame(game: Game, lib: Library, backupsRoot: string): Promise<void> {
  await backupSaves(backupsRoot, game.id, game.saveDirs, game.installDir);
  await removeInstallKeepingSaves(game.installDir, protectedPrefixes(game.installDir, game.saveDirs));
  lib.upsert({ ...game, manifest: {}, updatedAt: new Date().toISOString() });
}
