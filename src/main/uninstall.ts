import * as fs from 'fs';
import * as path from 'path';
import { isProtected } from './installer';

function norm(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/**
 * Apaga a pasta do jogo, preservando as pastas de save que estiverem dentro dela.
 * Se não houver nenhuma, a pasta inteira é removida.
 */
export async function removeInstallKeepingSaves(installDir: string, protectedList: string[]): Promise<void> {
  if (!fs.existsSync(installDir)) return;
  if (protectedList.length === 0) {
    await fs.promises.rm(installDir, { recursive: true, force: true });
    return;
  }
  const prefixes = protectedList.map(norm);

  async function prune(dir: string, rel: string): Promise<void> {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      const n = norm(relPath);
      const full = path.join(dir, entry.name);
      if (isProtected(relPath, protectedList)) continue; // é save (ou está dentro de um)
      if (entry.isDirectory() && prefixes.some((p) => p.startsWith(n + '/'))) {
        await prune(full, relPath); // contém um save mais embaixo
      } else {
        await fs.promises.rm(full, { recursive: true, force: true });
      }
    }
  }
  await prune(installDir, '');
}
