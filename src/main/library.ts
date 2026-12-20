import * as fs from 'fs';
import * as path from 'path';
import { Game } from './types';

/** Guarda a biblioteca em um JSON simples. Na fase da nuvem, este arquivo vira cache local. */
export class Library {
  private games: Game[] = [];

  constructor(private readonly file: string) {}

  load(): void {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const list: Game[] = Array.isArray(data.games) ? data.games : [];
      // Bibliotecas criadas por versões antigas não tinham o estado de sincronização.
      this.games = list.map((g) => ({ ...g, sync: g.sync ?? { lastHash: null, lastCloudId: null, lastSyncAt: null } }));
    } catch {
      this.games = [];
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, games: this.games }, null, 2));
    fs.renameSync(tmp, this.file); // escrita atômica: não corrompe se o app fechar no meio
  }

  list(): Game[] {
    return [...this.games].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  get(id: string): Game | undefined {
    return this.games.find((g) => g.id === id);
  }

  upsert(game: Game): void {
    const i = this.games.findIndex((g) => g.id === game.id);
    if (i >= 0) this.games[i] = game;
    else this.games.push(game);
    this.persist();
  }

  remove(id: string): void {
    this.games = this.games.filter((g) => g.id !== id);
    this.persist();
  }
}
