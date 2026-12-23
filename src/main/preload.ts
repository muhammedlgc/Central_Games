import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('api', {
  listGames: () => ipcRenderer.invoke('library:list'),
  pickZip: () => ipcRenderer.invoke('zip:pick'),
  pickFile: () => ipcRenderer.invoke('file:pick'),
  inspectSaves: (id: string | null, dirs: string[]) => ipcRenderer.invoke('saves:inspect', id, dirs),
  openSave: (id: string, dir: string) => ipcRenderer.invoke('saves:open', id, dir),
  appVersion: () => ipcRenderer.invoke('app:version'),
  getUpdate: () => ipcRenderer.invoke('update:get'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: (cb: (u: { state: string; version?: string; percent?: number; message?: string }) => void) => {
    ipcRenderer.on('update:state', (_e, u) => cb(u));
  },
  pickDir: (title?: string) => ipcRenderer.invoke('dir:pick', title),
  inspectZip: (p: string) => ipcRenderer.invoke('zip:inspect', p),
  importGame: (req: unknown) => ipcRenderer.invoke('game:import', req),
  installGame: (id: string) => ipcRenderer.invoke('game:install', id),
  uninstallGame: (id: string) => ipcRenderer.invoke('game:uninstall', id),
  authStatus: () => ipcRenderer.invoke('auth:status'),
  authConfig: (url: string, key: string) => ipcRenderer.invoke('auth:config', url, key),
  signIn: (email: string, password: string) => ipcRenderer.invoke('auth:signin', email, password),
  signUp: (email: string, password: string) => ipcRenderer.invoke('auth:signup', email, password),
  signOut: () => ipcRenderer.invoke('auth:signout'),
  deleteCloudGame: (id: string) => ipcRenderer.invoke('cloud:delete-game', id),
  onGameState: (cb: (p: { id: string; state: string; message: string }) => void) => {
    ipcRenderer.on('game:state', (_e, p) => cb(p));
  },
  onToast: (cb: (msg: string) => void) => {
    ipcRenderer.on('toast', (_e, m) => cb(m));
  },
  onLibraryChanged: (cb: () => void) => {
    ipcRenderer.on('library:changed', () => cb());
  },
  launch: (id: string) => ipcRenderer.invoke('game:launch', id),
  openFolder: (id: string) => ipcRenderer.invoke('game:open-folder', id),
  setSaveDirs: (id: string, dirs: string[]) => ipcRenderer.invoke('game:set-save-dirs', id, dirs),
  removeGame: (id: string, deleteFiles: boolean, deleteZip: boolean) => ipcRenderer.invoke('game:remove', id, deleteFiles, deleteZip),
  detectCloud: () => ipcRenderer.invoke('zips:detect'),
  dismissCloudPrompt: () => ipcRenderer.invoke('zips:dismiss'),
  openUrl: (url: string) => ipcRenderer.invoke('app:open-url', url),
  getZipsRoot: () => ipcRenderer.invoke('zips:get'),
  setZipsRoot: (dir: string, move: boolean) => ipcRenderer.invoke('zips:set', dir, move),
  pathForFile: (f: File) => webUtils.getPathForFile(f),
  paths: () => ipcRenderer.invoke('app:paths'),
  onProgress: (cb: (p: { done: number; total: number; file: string }) => void) => {
    ipcRenderer.on('import:progress', (_e, p) => cb(p));
  },
});
