import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import { autoUpdater } from 'electron-updater';
import { Cloud, CloudConfig } from './cloud';
import { importGame, inspectZip, Roots, uninstallGame } from './importer';
import { Library } from './library';
import { countExistingSaveDirs, inspectSaveDir, toPortable, validateSaveDir } from './saves';
import { CloudSave, ConflictChoice, SaveSync } from './savesync';
import { CloudGame, Game, GameView, ImportRequest } from './types';
import { waitForGameExit } from './watcher';
import { candidateRoots, checkWritable, detectCloudFolders, findZip, loadSettings, moveZips, saveSettings } from './zips';

let win: BrowserWindow | null = null;
let lib: Library;
let cloud: Cloud;
let sync: SaveSync;
let roots: Roots;
let userData = '';
let settingsFile = '';
let logFile = '';
let defaultZipsRoot = '';
let cloudGames: CloudGame[] = [];
const running = new Set<string>();

/* ---------- utilidades ---------- */

function logError(where: string, e: unknown): void {
  const text = `[${new Date().toISOString()}] ${where}: ${(e as Error)?.stack ?? e}\n`;
  try {
    if (logFile) fs.appendFileSync(logFile, text);
  } catch {
    // sem log
  }
}


function emit(channel: string, payload: unknown): void {
  win?.webContents.send(channel, payload);
}
function gameState(id: string, state: string, message = ''): void {
  emit('game:state', { id, state, message });
}

function toView(g: Game): GameView {
  return {
    ...g,
    installed: fs.existsSync(path.join(g.installDir, g.exe)),
    zipMissing: !findZip(roots.zipsRoot, g.id, g.zipPath),
    saveFoldersFound: countExistingSaveDirs(g.saveDirs, g.installDir),
    cloudOnly: false,
  };
}

/** Jogos que estão na nuvem mas ainda não foram instalados neste PC. */
function cloudOnlyView(c: CloudGame): GameView {
  const now = new Date().toISOString();
  return {
    id: c.id,
    name: c.name,
    installDir: '',
    exe: c.exe ?? '',
    saveDirs: c.saveDirs,
    zipPath: findZip(roots.zipsRoot, c.id, null),
    manifest: {},
    addedAt: now,
    updatedAt: now,
    lastPlayedAt: null,
    sync: { lastHash: null, lastCloudId: null, lastSyncAt: null },
    installed: false,
    zipMissing: !findZip(roots.zipsRoot, c.id, null),
    saveFoldersFound: 0,
    cloudOnly: true,
  };
}

function cleanMessage(e: unknown): string {
  return String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

/* ---------- configuração da nuvem ---------- */

function readJson(file: string): any {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function loadCloudConfig(): CloudConfig | null {
  const mine = readJson(path.join(userData, 'nuvem.json'));
  const bundled = readJson(path.join(app.getAppPath(), 'supabase.config.json'));
  const cfg = mine?.url && mine?.key ? mine : bundled;
  return cfg?.url && cfg?.key ? { url: String(cfg.url).trim().replace(/\/+$/, ''), key: String(cfg.key).trim() } : null;
}

async function refreshCloudGames(): Promise<void> {
  try {
    cloudGames = cloud.configured && (await cloud.email()) ? await cloud.listGames() : [];
  } catch {
    // sem internet: mantém a última lista conhecida
  }
}

async function pushGameInfo(g: Game): Promise<void> {
  try {
    if (cloud.configured && (await cloud.email())) {
      await cloud.upsertGame({ id: g.id, name: g.name, exe: g.exe, saveDirs: g.saveDirs });
      await refreshCloudGames();
    }
  } catch {
    // será atualizado na próxima vez
  }
}

async function askConflict(info: { gameName: string; cloud: CloudSave; localHasFiles: boolean }): Promise<ConflictChoice> {
  const when = new Date(info.cloud.createdAt).toLocaleString('pt-BR');
  const from = info.cloud.deviceName ? ` (enviado de ${info.cloud.deviceName})` : '';
  const r = await dialog.showMessageBox(win!, {
    type: 'question',
    title: 'Qual save usar?',
    message: `${info.gameName}: o save da nuvem é diferente do deste PC.`,
    detail: `Save da nuvem: ${when}${from}.\n${info.localHasFiles ? 'Este PC também tem um save com alterações que ainda não foram enviadas.' : ''}\nO save que você não escolher continua guardado em backup.`,
    buttons: ['Usar o da nuvem', 'Manter o deste PC', 'Cancelar'],
    defaultId: 0,
    cancelId: 2,
  });
  return (['cloud', 'local', 'cancel'] as const)[r.response];
}

/* ---------- jogar: baixar save -> abrir -> esperar fechar -> enviar save ---------- */

async function monitorGame(g0: Game, child: ReturnType<typeof spawn>): Promise<void> {
  try {
    await waitForGameExit({ installDir: g0.installDir });
    let g = lib.get(g0.id) ?? g0;
    if ((await cloud.email()) && g.saveDirs.length) {
      gameState(g.id, 'syncing-up', 'Enviando o save…');
      try {
        const r = await sync.afterPlay(g);
        lib.upsert(r.game);
        if (r.outcome === 'uploaded') emit('toast', `Save de ${g.name} enviado para a nuvem.`);
        if (r.outcome === 'too-big') emit('toast', `O save de ${g.name} passa de 50 MB e não foi enviado.`);
      } catch (e) {
        emit('toast', `Não consegui enviar o save de ${g.name}: ${cleanMessage(e)} Ele será enviado na próxima vez.`);
      }
    }
  } finally {
    running.delete(g0.id);
    gameState(g0.id, 'idle');
    child.removeAllListeners();
    // Se a janela foi fechada durante o jogo, o app ficou em segundo plano só para enviar o save.
    if (BrowserWindow.getAllWindows().length === 0 && running.size === 0) app.quit();
  }
}

async function launch(id: string): Promise<void> {
  const found = lib.get(id);
  if (!found) throw new Error('Jogo não encontrado.');
  if (running.has(id)) throw new Error('Este jogo já está aberto.');
  const exePath = path.join(found.installDir, found.exe);
  if (!fs.existsSync(exePath)) throw new Error('O jogo não está instalado. Use "Instalar".');

  running.add(id);
  let g = found;
  try {
    if ((await cloud.email()) && g.saveDirs.length) {
      gameState(id, 'syncing-down', 'Conferindo o save na nuvem…');
      try {
        const r = await sync.beforePlay(g);
        if (r.outcome === 'cancelled') throw new Error('Cancelado.');
        g = r.game;
        lib.upsert(g);
        if (r.outcome === 'downloaded') emit('toast', `Save de ${g.name} atualizado a partir da nuvem.`);
        if (r.skipped) emit('toast', `${r.skipped} arquivo(s) do save da nuvem não tinham pasta correspondente neste PC. Confira "Pastas de save" do jogo.`, );
      } catch (e) {
        if (cleanMessage(e) === 'Cancelado.') throw e;
        emit('toast', `Sem sincronizar o save agora (${cleanMessage(e)}). Abrindo o jogo mesmo assim.`);
      }
    }
    const child = spawn(exePath, [], {
      cwd: path.dirname(exePath),
      detached: true,
      stdio: 'ignore',
      shell: /\.(bat|cmd)$/i.test(exePath),
    });
    child.unref();
    lib.upsert({ ...g, lastPlayedAt: new Date().toISOString() });
    gameState(id, 'playing', 'Jogando…');
    void monitorGame(g, child);
  } catch (e) {
    running.delete(id);
    gameState(id, 'idle');
    throw e;
  }
}

/* ---------- atualização automática do app ---------- */

let lastUpdate: { state: string; version?: string; percent?: number; message?: string } = { state: 'idle' };
let manualCheck = false;

function emitUpdate(u: typeof lastUpdate): void {
  lastUpdate = u;
  emit('update:state', u);
}

function setupUpdates(): void {
  if (!app.isPackaged) return; // só no app instalado
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (i) => emitUpdate({ state: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => emitUpdate({ state: 'downloading', version: lastUpdate.version, percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => emitUpdate({ state: 'ready', version: i.version }));
  autoUpdater.on('update-not-available', () => {
    if (manualCheck) emitUpdate({ state: 'none' });
    manualCheck = false;
  });
  autoUpdater.on('error', (e) => {
    logError('atualização', e);
    // Verificações automáticas falham em silêncio; só avisa quando o usuário pediu.
    if (manualCheck) emitUpdate({ state: 'error', message: cleanMessage(e) });
    manualCheck = false;
  });
  const check = () => void autoUpdater.checkForUpdates().catch((e) => logError('atualização', e));
  setTimeout(check, 10_000);
  setInterval(check, 4 * 60 * 60 * 1000);
}

/* ---------- janela e comandos ---------- */

function createWindow(): void {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: '#161a2b',
    title: 'Central de Jogos',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Erros da interface vão para o arquivo de log, para ajudar a diagnosticar.
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 2) logError('interface', `${message} (${path.basename(source)}:${line})`);
  });
  win.webContents.on('preload-error', (_e, file, err) => logError('preload ' + file, err));
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.on('closed', () => (win = null));
}

function registerIpc(): void {
  ipcMain.handle('library:list', () => {
    const local = lib.list().map(toView);
    const known = new Set(local.map((g) => g.id));
    const remote = cloudGames.filter((c) => !known.has(c.id)).map(cloudOnlyView);
    return [...local, ...remote].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  });

  /* arquivos */
  ipcMain.handle('zip:pick', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Escolha o ZIP do jogo', filters: [{ name: 'ZIP', extensions: ['zip'] }], properties: ['openFile'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('dir:pick', async (_e, title?: string) => {
    const r = await dialog.showOpenDialog(win!, { title: title || 'Escolha a pasta de saves', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('file:pick', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Escolha o arquivo de save', properties: ['openFile'] });
    return r.canceled ? null : r.filePaths[0];
  });

  /** Para a tela de saves: cada pasta/arquivo existe neste PC? É arquivo ou pasta? */
  ipcMain.handle('saves:inspect', (_e, id: string | null, dirs: string[]) => {
    const g = id ? lib.get(id) : undefined;
    return dirs.map((d) => (g ? inspectSaveDir(d, g.installDir) : { resolved: d, exists: null, isFile: false }));
  });

  ipcMain.handle('saves:open', (_e, id: string, dir: string) => {
    const g = lib.get(id);
    if (!g) return;
    const info = inspectSaveDir(dir, g.installDir);
    if (!info.exists) throw new Error('Essa pasta ainda não existe. Ela é criada quando o jogo salva pela primeira vez.');
    return info.isFile ? shell.showItemInFolder(info.resolved) : shell.openPath(info.resolved);
  });

  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('update:get', () => lastUpdate);
  ipcMain.handle('update:check', async () => {
    if (!app.isPackaged) return { state: 'dev' };
    manualCheck = true;
    emitUpdate({ state: 'checking' });
    try {
      const r = await autoUpdater.checkForUpdates();
      if (!r) emitUpdate({ state: 'none' });
    } catch (e) {
      manualCheck = false;
      emitUpdate({ state: 'error', message: cleanMessage(e) });
    }
    return lastUpdate;
  });
  ipcMain.handle('update:install', () => {
    if (running.size > 0) throw new Error('Feche os jogos abertos antes de atualizar o app.');
    setImmediate(() => autoUpdater.quitAndInstall());
  });

  ipcMain.handle('zip:inspect', (_e, zipPath: string) => inspectZip(zipPath));

  /* instalar / atualizar / desinstalar */
  const progress = (done: number, total: number, file: string) => emit('import:progress', { done, total, file });

  ipcMain.handle('game:import', async (_e, req: ImportRequest) => {
    const r = await importGame(req, lib, roots, progress);
    const g = lib.get(r.gameId);
    if (g) await pushGameInfo(g);
    return r;
  });

  /** Instala a partir do ZIP guardado na pasta dos ZIPs (inclusive jogos que só existem na nuvem). */
  ipcMain.handle('game:install', async (_e, id: string) => {
    const g = lib.get(id);
    if (g) {
      const zip = findZip(roots.zipsRoot, id, g.zipPath);
      if (!zip) throw new Error('O ZIP deste jogo não está na pasta dos ZIPs. Use "Instalar com ZIP…".');
      return importGame({ zipPath: zip, name: g.name, exe: g.exe, saveDirs: [], updateGameId: id }, lib, roots, progress);
    }
    const c = cloudGames.find((x) => x.id === id);
    if (!c) throw new Error('Jogo não encontrado.');
    const zip = findZip(roots.zipsRoot, id, null);
    if (!zip) throw new Error('O ZIP deste jogo ainda não está na pasta dos ZIPs deste PC.');
    const r = await importGame({ zipPath: zip, name: c.name, exe: c.exe ?? '', saveDirs: c.saveDirs, cloudGameId: id }, lib, roots, progress);
    const installed = lib.get(r.gameId);
    if (installed) await pushGameInfo(installed);
    return r;
  });

  ipcMain.handle('game:uninstall', async (_e, id: string) => {
    const g = lib.get(id);
    if (!g) return;
    if (running.has(id)) throw new Error('Feche o jogo antes de desinstalar.');
    await uninstallGame(g, lib, roots.backupsRoot);
  });

  ipcMain.handle('game:launch', (_e, id: string) => launch(id));

  ipcMain.handle('game:open-folder', (_e, id: string) => {
    const g = lib.get(id);
    if (g) return shell.openPath(g.installDir);
  });

  ipcMain.handle('game:set-save-dirs', async (_e, id: string, dirs: string[]) => {
    const g = lib.get(id);
    if (!g) throw new Error('Jogo não encontrado.');
    const clean = dirs.map((d) => d.trim()).filter(Boolean);
    for (const d of clean) {
      const problem = validateSaveDir(d, g.installDir);
      if (problem) throw new Error(problem);
    }
    const next = { ...g, saveDirs: clean.map((d) => toPortable(d, g.installDir)) };
    lib.upsert(next);
    await pushGameInfo(next);
  });

  /** Remove só da biblioteca deste PC. Saves na nuvem e backups nunca são apagados aqui. */
  ipcMain.handle('game:remove', async (_e, id: string, deleteFiles: boolean, deleteZip: boolean) => {
    const g = lib.get(id);
    if (!g) return;
    if (running.has(id)) throw new Error('Feche o jogo antes de remover.');
    if (deleteFiles) await uninstallGame(g, lib, roots.backupsRoot);
    // O ZIP pode estar numa pasta sincronizada (Google Drive): apagar aqui apaga em todos os PCs.
    if (deleteZip) {
      const zip = findZip(roots.zipsRoot, id, g.zipPath);
      if (zip) await fs.promises.rm(zip, { force: true });
    }
    lib.remove(id);
  });

  /* nuvem */
  ipcMain.handle('auth:status', async () => ({ configured: cloud.configured, email: await cloud.email().catch(() => null), error: cloud.lastError }));

  ipcMain.handle('auth:config', async (_e, url: string, key: string) => {
    fs.writeFileSync(path.join(userData, 'nuvem.json'), JSON.stringify({ url, key }));
    cloud.configure(loadCloudConfig());
  });

  ipcMain.handle('auth:signin', async (_e, email: string, password: string) => {
    await cloud.signIn(email.trim(), password);
    await afterLogin();
  });

  ipcMain.handle('auth:signup', async (_e, email: string, password: string) => {
    const signedIn = await cloud.signUp(email.trim(), password);
    if (signedIn) await afterLogin();
    return signedIn;
  });

  ipcMain.handle('auth:signout', async () => {
    await cloud.signOut();
    cloudGames = [];
  });

  ipcMain.handle('cloud:delete-game', async (_e, id: string) => {
    await cloud.deleteGame(id);
    await refreshCloudGames();
  });

  ipcMain.handle('zips:get', () => ({
    zipsRoot: roots.zipsRoot,
    isDefault: roots.zipsRoot === defaultZipsRoot,
    promptDismissed: !!loadSettings(settingsFile).cloudPromptDismissed,
  }));

  ipcMain.handle('zips:detect', () =>
    detectCloudFolders(candidateRoots({ platform: process.platform, home: app.getPath('home'), documents: app.getPath('documents') })),
  );

  ipcMain.handle('zips:dismiss', () => saveSettings(settingsFile, { ...loadSettings(settingsFile), cloudPromptDismissed: true }));

  /** Só abre as páginas de download dos programas de sincronização. */
  ipcMain.handle('app:open-url', (_e, url: string) => {
    const allowed = ['https://www.google.com/drive/download/', 'https://mega.io/desktop'];
    if (!allowed.includes(url)) throw new Error('Endereço não permitido.');
    return shell.openExternal(url);
  });

  ipcMain.handle('zips:set', async (_e, newRoot: string, move: boolean) => {
    const dir = path.resolve(newRoot);
    const problem = await checkWritable(dir);
    if (problem) throw new Error(problem);
    const old = roots.zipsRoot;
    roots.zipsRoot = dir;
    saveSettings(settingsFile, { ...loadSettings(settingsFile), zipsRoot: dir });
    let moved = 0;
    if (move && path.resolve(old).toLowerCase() !== dir.toLowerCase()) moved = await moveZips(lib, dir, true);
    return { zipsRoot: dir, moved };
  });

  ipcMain.handle('app:paths', () => roots);
}

/** Ao entrar na conta: registra os jogos deste PC na nuvem e envia saves pendentes. */
async function afterLogin(): Promise<void> {
  for (const g of lib.list()) await pushGameInfo(g);
  await refreshCloudGames();
  emit('library:changed', null);
  for (const g of lib.list()) {
    if (running.has(g.id)) continue;
    try {
      const r = await sync.reconcile(g);
      if (r.outcome === 'uploaded') {
        lib.upsert(r.game);
        emit('toast', `Save pendente de ${g.name} enviado para a nuvem.`);
      }
    } catch {
      // tenta de novo na próxima vez
    }
  }
  emit('library:changed', null);
}

/* ---------- inicialização ---------- */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) createWindow();
    else {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  process.on('uncaughtException', (e) => logError('erro inesperado', e));
  process.on('unhandledRejection', (e) => logError('promessa rejeitada', e));

  app.whenReady().then(async () => {
    userData = app.getPath('userData');
    logFile = path.join(userData, 'erros.log');
    settingsFile = path.join(userData, 'config.json');
    defaultZipsRoot = path.join(app.getPath('documents'), 'Central de Jogos', 'ZIPs');
    roots = {
      gamesRoot: path.join(app.getPath('documents'), 'Central de Jogos', 'Jogos'),
      zipsRoot: loadSettings(settingsFile).zipsRoot || defaultZipsRoot,
      backupsRoot: path.join(userData, 'backups-saves'),
    };

    // Qualquer falha na preparação NÃO pode impedir a janela de abrir.
    const problems: string[] = [];
    lib = new Library(path.join(userData, 'biblioteca.json'));
    try {
      fs.mkdirSync(roots.gamesRoot, { recursive: true });
      lib.load();
    } catch (e) {
      logError('biblioteca', e);
      problems.push('Não consegui preparar a pasta dos jogos: ' + cleanMessage(e));
    }

    const canEncrypt = safeStorage.isEncryptionAvailable();
    cloud = new Cloud(
      path.join(userData, 'sessao.bin'),
      (s) => (canEncrypt ? safeStorage.encryptString(s) : Buffer.from(s, 'utf8')),
      (b) => (canEncrypt ? safeStorage.decryptString(b) : b.toString('utf8')),
    );
    try {
      cloud.configure(loadCloudConfig());
      if (cloud.lastError) {
        logError('nuvem', cloud.lastError);
        problems.push('A nuvem não pôde ser ligada: ' + cloud.lastError);
      }
    } catch (e) {
      logError('nuvem', e);
    }
    sync = new SaveSync({ cloud, backupsRoot: roots.backupsRoot, deviceName: os.hostname(), askConflict });

    registerIpc();
    createWindow();
    setupUpdates();
    if (problems.length) dialog.showErrorBox('Central de Jogos', problems.join('\n\n') + `\n\nDetalhes em: ${logFile}`);

    if (cloud.configured && (await cloud.email().catch(() => null))) void afterLogin().catch((e) => logError('afterLogin', e));
  }).catch((e) => {
    logError('inicialização', e);
    dialog.showErrorBox('Central de Jogos não conseguiu iniciar', `${cleanMessage(e)}\n\nDetalhes em: ${logFile}`);
    app.quit();
  });

  // Se um jogo estiver aberto, o app continua em segundo plano até enviar o save.
  app.on('window-all-closed', () => {
    if (running.size === 0) app.quit();
  });
}
