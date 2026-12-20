/** Arquivo registrado no manifesto: usado para saber o que mudou entre duas versões do ZIP. */
export interface ManifestFile {
  size: number;
  crc32: number;
}

/** Caminho relativo (com "/") -> dados do arquivo. */
export type Manifest = Record<string, ManifestFile>;

/** Estado da sincronização de saves deste jogo neste PC. */
export interface SyncState {
  /** Hash do conteúdo local no momento da última sincronização. */
  lastHash: string | null;
  /** Versão da nuvem com a qual este PC está em dia. */
  lastCloudId: string | null;
  lastSyncAt: string | null;
}

export interface Game {
  id: string;
  name: string;
  /** Pasta onde o jogo foi extraído. */
  installDir: string;
  /** Executável, relativo à pasta de instalação. */
  exe: string;
  /**
   * Pastas de save em formato portátil, igual em qualquer PC:
   * "%APPDATA%\\Jogo", "{GAME}/saves" (dentro da pasta do jogo) ou caminho absoluto.
   */
  saveDirs: string[];
  /** Cópia local do ZIP (usada para reinstalar). */
  zipPath: string | null;
  manifest: Manifest;
  addedAt: string;
  updatedAt: string;
  lastPlayedAt: string | null;
  sync: SyncState;
}

/** Jogo + estados calculados na hora de listar. */
export interface GameView extends Game {
  installed: boolean;
  /** A cópia local do ZIP não existe mais (não dá para reinstalar sem escolher outro ZIP). */
  zipMissing: boolean;
  saveFoldersFound: number;
  /** Jogo que existe só na nuvem (ainda não instalado neste PC). */
  cloudOnly: boolean;
}

export interface ZipInspection {
  suggestedName: string;
  fileCount: number;
  totalSize: number;
  exeCandidates: string[];
}

export interface ImportRequest {
  zipPath: string;
  name: string;
  exe: string;
  saveDirs: string[];
  /** Se informado, o ZIP é tratado como atualização/reinstalação desse jogo. */
  updateGameId?: string;
  /** Se informado, liga este jogo a um jogo que já existe na nuvem (mesmo id). */
  cloudGameId?: string;
}

export interface ImportSummary {
  gameId: string;
  added: number;
  changed: number;
  unchanged: number;
  removed: number;
  skippedProtected: number;
  backupDir: string | null;
}

/** Jogo registrado na nuvem (tabela "games"). */
export interface CloudGame {
  id: string;
  name: string;
  exe: string | null;
  saveDirs: string[];
}
