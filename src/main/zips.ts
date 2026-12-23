import * as fs from 'fs';
import * as path from 'path';
import { Library } from './library';

/** Nome do ZIP de um jogo dentro da pasta dos ZIPs. Igual em todos os PCs (usa o id do jogo). */
export function zipName(id: string): string {
  return `${id}.zip`;
}

/**
 * Acha o ZIP de um jogo neste PC: primeiro o caminho conhecido,
 * depois o arquivo padrão dentro da pasta dos ZIPs (ex.: pasta do Google Drive).
 */
export function findZip(zipsRoot: string, id: string, knownPath: string | null): string | null {
  if (knownPath && fs.existsSync(knownPath)) return knownPath;
  const std = path.join(zipsRoot, zipName(id));
  return fs.existsSync(std) ? std : null;
}

/** Garante que a pasta existe e dá para gravar nela. Devolve um erro legível ou null. */
export async function checkWritable(dir: string): Promise<string | null> {
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    const probe = path.join(dir, `.teste-${process.pid}`);
    await fs.promises.writeFile(probe, 'ok');
    await fs.promises.rm(probe, { force: true });
    return null;
  } catch {
    return 'Não consegui gravar nessa pasta. Escolha outra (no Google Drive, espere a pasta aparecer no Explorador de Arquivos).';
  }
}

/** Copia os ZIPs dos jogos da biblioteca para a nova pasta e atualiza os caminhos. */
export async function moveZips(lib: Library, newRoot: string, removeOld: boolean): Promise<number> {
  let moved = 0;
  for (const g of lib.list()) {
    if (!g.zipPath || !fs.existsSync(g.zipPath)) continue;
    const dest = path.join(newRoot, zipName(g.id));
    if (path.resolve(g.zipPath).toLowerCase() === path.resolve(dest).toLowerCase()) continue;
    const src = g.zipPath;
    if (!fs.existsSync(dest) || fs.statSync(dest).size !== fs.statSync(src).size) await fs.promises.copyFile(src, dest);
    lib.upsert({ ...g, zipPath: dest });
    if (removeOld) await fs.promises.rm(src, { force: true });
    moved++;
  }
  return moved;
}

/* ---------- configurações simples do app ---------- */

export interface Settings {
  zipsRoot?: string;
  /** O usuário disse "agora não" para a sugestão de usar o Google Drive/MEGA. */
  cloudPromptDismissed?: boolean;
}

export function loadSettings(file: string): Settings {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

export function saveSettings(file: string, s: Settings): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(s, null, 2));
}

/* ---------- achar o Google Drive / MEGA neste PC ---------- */

export interface CloudFolder {
  kind: 'drive' | 'mega';
  label: string;
  /** Pasta sincronizada (ex.: G:\\Meu Drive). */
  root: string;
  /** Onde os ZIPs ficam: <pasta sincronizada>\\Central de Jogos\\ZIPs. */
  target: string;
}

const DRIVE_NAMES = ['Meu Drive', 'My Drive', 'Mi unidad', 'Mon Drive', 'Mein Laufwerk', 'Il mio Drive'];

export interface Candidate {
  kind: 'drive' | 'mega';
  label: string;
  root: string;
}

/** Lugares onde o Google Drive para computador e o MEGA costumam criar a pasta sincronizada. */
export function candidateRoots(o: { platform: string; home: string; documents: string }): Candidate[] {
  const out: Candidate[] = [];
  if (o.platform === 'win32') {
    // O Google Drive para computador cria uma unidade virtual (normalmente G:) com a pasta "Meu Drive".
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      for (const name of DRIVE_NAMES) out.push({ kind: 'drive', label: `Google Drive (${letter}:)`, root: `${letter}:\\${name}` });
    }
  }
  // Modo "espelhar arquivos": uma pasta normal dentro do perfil.
  for (const name of [...DRIVE_NAMES, 'Google Drive']) out.push({ kind: 'drive', label: 'Google Drive', root: path.join(o.home, name) });
  for (const base of [o.home, o.documents]) {
    out.push({ kind: 'mega', label: 'MEGA', root: path.join(base, 'MEGA') });
  }
  out.push({ kind: 'mega', label: 'MEGA', root: path.join(o.home, 'MEGAsync') });
  return out;
}

export function detectCloudFolders(candidates: Candidate[]): CloudFolder[] {
  const found: CloudFolder[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const key = path.resolve(c.root).toLowerCase();
    if (seen.has(key)) continue;
    try {
      if (!fs.statSync(c.root).isDirectory()) continue;
    } catch {
      continue;
    }
    seen.add(key);
    found.push({ ...c, target: path.join(c.root, 'Central de Jogos', 'ZIPs') });
  }
  return found.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'drive' ? -1 : 1));
}
