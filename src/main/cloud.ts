import * as fs from 'fs';
import * as path from 'path';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { CloudApi, CloudSave } from './savesync';
import { CloudGame } from './types';

export interface CloudConfig {
  url: string;
  key: string;
}

/** Guarda a sessão de login em disco (criptografada quando o sistema permite). */
class SessionStorage {
  constructor(
    private readonly file: string,
    private readonly encrypt: (s: string) => Buffer,
    private readonly decrypt: (b: Buffer) => string,
  ) {}
  private read(): Record<string, string> {
    try {
      return JSON.parse(this.decrypt(fs.readFileSync(this.file)));
    } catch {
      return {};
    }
  }
  private write(data: Record<string, string>): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, this.encrypt(JSON.stringify(data)));
  }
  getItem(key: string): string | null {
    return this.read()[key] ?? null;
  }
  setItem(key: string, value: string): void {
    const d = this.read();
    d[key] = value;
    this.write(d);
  }
  removeItem(key: string): void {
    const d = this.read();
    delete d[key];
    this.write(d);
  }
}

export function translateAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'E-mail ou senha incorretos.';
  if (m.includes('email not confirmed')) return 'Confirme seu e-mail (veja a caixa de entrada) antes de entrar.';
  if (m.includes('already registered')) return 'Esse e-mail já tem conta. Use "Entrar".';
  if (m.includes('password should be at least')) return 'A senha precisa ter pelo menos 6 caracteres.';
  if (m.includes('unable to validate email') || m.includes('invalid email')) return 'E-mail inválido.';
  if (m.includes('rate limit')) return 'Muitas tentativas. Aguarde alguns minutos.';
  if (m.includes('fetch failed') || m.includes('network')) return 'Sem conexão com a internet (ou endereço do Supabase errado).';
  return message;
}

export class Cloud implements CloudApi {
  private client: SupabaseClient | null = null;
  private readonly storage: SessionStorage;

  constructor(sessionFile: string, encrypt: (s: string) => Buffer, decrypt: (b: Buffer) => string) {
    this.storage = new SessionStorage(sessionFile, encrypt, decrypt);
  }

  /** Motivo pelo qual a nuvem não pôde ser ligada (para mostrar ao usuário). */
  lastError: string | null = null;

  configure(cfg: CloudConfig | null): void {
    this.lastError = null;
    if (!cfg || !cfg.url || !cfg.key) {
      this.client = null;
      return;
    }
    try {
      this.client = createClient(cfg.url, cfg.key, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storage: this.storage },
        // O Electron usa Node 20, que não tem WebSocket nativo: damos um.
        realtime: { transport: WebSocket as unknown as never },
      });
    } catch (e) {
      this.client = null;
      this.lastError = String((e as Error).message ?? e);
    }
  }

  get configured(): boolean {
    return this.client !== null;
  }

  private c(): SupabaseClient {
    if (!this.client) throw new Error('A nuvem ainda não foi configurada.');
    return this.client;
  }

  /* ----- login ----- */
  async email(): Promise<string | null> {
    if (!this.client) return null;
    const { data } = await this.client.auth.getSession();
    return data.session?.user.email ?? null;
  }

  private async userId(): Promise<string> {
    const { data } = await this.c().auth.getSession();
    if (!data.session) throw new Error('Entre na sua conta para usar a nuvem.');
    return data.session.user.id;
  }

  async signIn(email: string, password: string): Promise<void> {
    const { error } = await this.c().auth.signInWithPassword({ email, password });
    if (error) throw new Error(translateAuthError(error.message));
  }

  /** Devolve true se já entrou; false se o Supabase pediu confirmação por e-mail. */
  async signUp(email: string, password: string): Promise<boolean> {
    const { data, error } = await this.c().auth.signUp({ email, password });
    if (error) throw new Error(translateAuthError(error.message));
    return !!data.session;
  }

  async signOut(): Promise<void> {
    if (this.client) await this.client.auth.signOut();
  }

  /* ----- jogos ----- */
  async listGames(): Promise<CloudGame[]> {
    const { data, error } = await this.c().from('games').select('id,name,exe,save_dirs').order('name');
    if (error) throw new Error(error.message);
    return (data ?? []).map((r: any) => ({ id: r.id, name: r.name, exe: r.exe, saveDirs: r.save_dirs ?? [] }));
  }

  async upsertGame(g: { id: string; name: string; exe: string; saveDirs: string[] }): Promise<void> {
    const { error } = await this.c()
      .from('games')
      .upsert({ id: g.id, name: g.name, exe: g.exe, save_dirs: g.saveDirs, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (error) throw new Error(error.message);
  }

  /** Apaga o jogo e TODOS os saves dele na nuvem. */
  async deleteGame(gameId: string): Promise<void> {
    const uid = await this.userId();
    const { data } = await this.c().storage.from('saves').list(`${uid}/${gameId}`, { limit: 1000 });
    const paths = (data ?? []).map((f) => `${uid}/${gameId}/${f.name}`);
    if (paths.length) await this.c().storage.from('saves').remove(paths);
    const { error } = await this.c().from('games').delete().eq('id', gameId);
    if (error) throw new Error(error.message);
  }

  /* ----- saves (CloudApi) ----- */
  private toSave(r: any): CloudSave {
    return {
      id: r.id,
      contentHash: r.content_hash,
      deviceName: r.device_name,
      createdAt: r.created_at,
      sizeBytes: Number(r.size_bytes),
      storagePath: r.storage_path,
    };
  }

  async latestSave(gameId: string): Promise<CloudSave | null> {
    const { data, error } = await this.c()
      .from('saves')
      .select('*')
      .eq('game_id', gameId)
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    return data && data.length ? this.toSave(data[0]) : null;
  }

  async uploadSave(gameId: string, data: Buffer, meta: { contentHash: string; deviceName: string }): Promise<CloudSave> {
    const uid = await this.userId();
    const storagePath = `${uid}/${gameId}/${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
    const up = await this.c().storage.from('saves').upload(storagePath, data, { contentType: 'application/zip', upsert: false });
    if (up.error) throw new Error(up.error.message);
    const { data: row, error } = await this.c()
      .from('saves')
      .insert({ game_id: gameId, device_name: meta.deviceName, size_bytes: data.length, content_hash: meta.contentHash, storage_path: storagePath })
      .select('*')
      .single();
    if (error) {
      await this.c().storage.from('saves').remove([storagePath]);
      throw new Error(error.message);
    }
    return this.toSave(row);
  }

  async downloadSave(save: CloudSave): Promise<Buffer> {
    const { data, error } = await this.c().storage.from('saves').download(save.storagePath);
    if (error || !data) throw new Error(error?.message ?? 'Não foi possível baixar o save.');
    return Buffer.from(await data.arrayBuffer());
  }

  async pruneSaves(gameId: string, keep: number): Promise<void> {
    const { data, error } = await this.c()
      .from('saves')
      .select('id,storage_path')
      .eq('game_id', gameId)
      .order('created_at', { ascending: false });
    if (error || !data) return;
    const old = data.slice(keep);
    if (old.length === 0) return;
    await this.c().storage.from('saves').remove(old.map((r: any) => r.storage_path));
    await this.c().from('saves').delete().in('id', old.map((r: any) => r.id));
  }
}
