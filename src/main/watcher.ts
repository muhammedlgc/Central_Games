import { execFile } from 'child_process';

/** Devolve o caminho dos programas em execução. */
export type ProcessLister = () => Promise<string[]>;

function normalize(p: string): string {
  return p.replace(/\\/g, '/').toLowerCase();
}

/** O processo pertence ao jogo se o executável (ou a linha de comando) começa na pasta dele. */
export function isInside(dir: string, proc: string): boolean {
  const d = normalize(dir).replace(/\/+$/, '') + '/';
  return normalize(proc).startsWith(d);
}

export function defaultLister(): ProcessLister {
  if (process.platform === 'win32') {
    const script = 'Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | ForEach-Object { $_.ExecutablePath }';
    return () =>
      new Promise((resolve) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', script],
          { windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
          (err, stdout) => resolve(err ? [] : stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)),
        );
      });
  }
  // Fora do Windows (só para desenvolvimento): usa a linha de comando dos processos.
  return () =>
    new Promise((resolve) => {
      execFile('ps', ['-eo', 'args='], { maxBuffer: 8 * 1024 * 1024 }, (err, stdout) =>
        resolve(err ? [] : stdout.split('\n').map((l) => l.trim()).filter(Boolean)),
      );
    });
}

export interface WatchOptions {
  installDir: string;
  list?: ProcessLister;
  /** Intervalo entre verificações. */
  intervalMs?: number;
  /** Quanto esperar o jogo aparecer antes de desistir (jogos que falham ao abrir). */
  startTimeoutMs?: number;
  /** Verificações seguidas sem nenhum processo do jogo para considerar que fechou. */
  missesNeeded?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Espera o jogo fechar, como a Steam faz: acompanha TODOS os processos que estão
 * dentro da pasta do jogo (alguns jogos abrem um segundo programa e fecham o primeiro).
 */
export async function waitForGameExit(opts: WatchOptions): Promise<void> {
  const list = opts.list ?? defaultLister();
  const interval = opts.intervalMs ?? 5000;
  const startTimeout = opts.startTimeoutMs ?? 40000;
  const missesNeeded = opts.missesNeeded ?? 2;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let elapsed = 0;
  let seen = false;
  let misses = 0;
  for (;;) {
    const running = (await list()).filter((p) => isInside(opts.installDir, p));
    if (running.length > 0) {
      seen = true;
      misses = 0;
    } else {
      misses++;
      if (seen && misses >= missesNeeded) return;
      if (!seen && elapsed >= startTimeout) return;
    }
    await sleep(interval);
    elapsed += interval;
  }
}
