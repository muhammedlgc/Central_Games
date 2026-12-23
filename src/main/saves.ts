import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const GAME_TOKEN = /^\{game\}/i;

/** Troca %APPDATA%, %USERPROFILE% etc. pelos valores reais. */
export function expandEnv(p: string): string {
  return p.replace(/%([^%]+)%/g, (m, name: string) => {
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? (process.env[key] as string) : m;
  });
}

/** Caminho real de uma pasta de save neste PC. */
export function resolveSaveDir(dir: string, installDir: string): string {
  return path.resolve(expandEnv(dir.replace(GAME_TOKEN, installDir)));
}

/**
 * Converte um caminho para o formato portátil (vale em qualquer PC):
 * dentro da pasta do jogo vira "{GAME}/...", e dentro do perfil vira "%VARIAVEL%\...".
 */
export function toPortable(dir: string, installDir: string): string {
  const d = dir.trim();
  if (!d || GAME_TOKEN.test(d) || d.includes('%')) return d;
  const abs = path.resolve(d);
  const root = path.resolve(installDir);
  if (abs.startsWith(root + path.sep)) return '{GAME}/' + path.relative(root, abs).split(path.sep).join('/');
  const bases = ['LOCALAPPDATA', 'APPDATA', 'USERPROFILE']
    .map((v) => ({ v, p: process.env[v] }))
    .filter((b): b is { v: string; p: string } => !!b.p)
    .sort((a, b) => b.p.length - a.p.length);
  for (const b of bases) {
    const base = path.resolve(b.p);
    if (abs === base || abs.startsWith(base + path.sep)) return `%${b.v}%` + abs.slice(base.length);
  }
  return d;
}

/** Devolve uma mensagem de erro se a pasta for perigosa demais para ser tratada como "save". */
export function validateSaveDir(dir: string, installDir: string): string | null {
  const abs = resolveSaveDir(dir, installDir);
  if (path.parse(abs).root === abs) return `"${dir}" é a raiz de um disco. Escolha a pasta específica do jogo.`;
  const risky = [os.homedir(), path.dirname(os.homedir()), process.env.APPDATA, process.env.LOCALAPPDATA, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], installDir]
    .filter((x): x is string => !!x)
    .map((x) => path.resolve(x).toLowerCase());
  if (risky.includes(abs.toLowerCase())) return `"${dir}" é uma pasta ampla demais para ser a pasta de save. Escolha a subpasta do jogo.`;
  return null;
}

/** Caminhos de save que ficam DENTRO da pasta do jogo (relativos), para protegê-los na atualização. */
export function protectedPrefixes(installDir: string, saveDirs: string[]): string[] {
  const root = path.resolve(installDir);
  const out: string[] = [];
  for (const s of saveDirs) {
    const abs = resolveSaveDir(s, installDir);
    if (abs === root) continue; // pasta inteira do jogo não pode ser "save"
    if (abs.startsWith(root + path.sep)) out.push(path.relative(root, abs).split(path.sep).join('/'));
  }
  return out;
}

export function countExistingSaveDirs(saveDirs: string[], installDir: string): number {
  return saveDirs.filter((s) => fs.existsSync(resolveSaveDir(s, installDir))).length;
}

/**
 * Copia as pastas de save para um backup com data. Mantém só os 5 mais recentes.
 * Devolve a pasta do backup, ou null se não havia nada para copiar.
 */
export async function backupSaves(
  backupsRoot: string,
  gameId: string,
  saveDirs: string[],
  installDir: string,
): Promise<string | null> {
  const existing = saveDirs.map((s, i) => ({ src: resolveSaveDir(s, installDir), i })).filter((x) => fs.existsSync(x.src));
  if (existing.length === 0) return null;

  const gameRoot = path.join(backupsRoot, gameId);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(gameRoot, stamp);
  for (const { src, i } of existing) {
    await fs.promises.cp(src, path.join(dest, `${i}-${path.basename(src) || 'save'}`), { recursive: true });
  }

  const all = (await fs.promises.readdir(gameRoot)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - 5))) {
    await fs.promises.rm(path.join(gameRoot, old), { recursive: true, force: true });
  }
  return dest;
}

/** Situação de uma pasta ou arquivo de save neste PC (para a tela de configuração). */
export function inspectSaveDir(dir: string, installDir: string): { resolved: string; exists: boolean; isFile: boolean } {
  const resolved = resolveSaveDir(dir, installDir);
  try {
    const st = fs.statSync(resolved);
    return { resolved, exists: true, isFile: st.isFile() };
  } catch {
    return { resolved, exists: false, isFile: false };
  }
}
