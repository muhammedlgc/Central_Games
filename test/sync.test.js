// Teste da sincronização de saves (com uma "nuvem" falsa na memória) e do vigia de processos.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SaveSync, decidePull, shouldPush, hashSaves, packSaves, unpackSaves } = require('../dist/main/savesync');
const { waitForGameExit, isInside } = require('../dist/main/watcher');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-sync-'));
const w = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };
const r = (p) => fs.readFileSync(p, 'utf8');

/** Nuvem falsa: guarda as versões na memória. */
class FakeCloud {
  constructor() { this.saves = {}; this.n = 0; this.pruned = []; }
  async latestSave(gid) { const l = this.saves[gid] || []; return l.length ? l[l.length - 1].meta : null; }
  async uploadSave(gid, data, m) {
    const meta = { id: 's' + ++this.n, contentHash: m.contentHash, deviceName: m.deviceName, createdAt: new Date(Date.now() + this.n * 1000).toISOString(), sizeBytes: data.length, storagePath: gid + '/' + this.n };
    (this.saves[gid] = this.saves[gid] || []).push({ meta, data });
    return meta;
  }
  async downloadSave(meta) { for (const l of Object.values(this.saves)) for (const s of l) if (s.meta.id === meta.id) return s.data; throw new Error('sem save'); }
  async pruneSaves(gid, keep) { this.pruned.push([gid, keep]); }
}

function pc(name, cloud, ask) {
  const installDir = path.join(tmp, name, 'Hollow');
  fs.mkdirSync(installDir, { recursive: true });
  const game = { id: 'g1', name: 'Hollow', installDir, exe: 'h.exe', saveDirs: ['{GAME}/saves'], zipPath: null, manifest: {}, addedAt: '', updatedAt: '', lastPlayedAt: null, sync: { lastHash: null, lastCloudId: null, lastSyncAt: null } };
  const sync = new SaveSync({ cloud, backupsRoot: path.join(tmp, name, 'backups'), deviceName: name, askConflict: async (i) => ask.fn(i) });
  return { game, sync, file: path.join(installDir, 'saves', 'slot1.sav') };
}

(async () => {
  /* ---- decisões ---- */
  const c1 = { id: 'x', contentHash: 'H1' };
  assert.strictEqual(decidePull({ cloud: null, lastCloudId: null, lastHash: null, localHash: 'A' }), 'nothing');
  assert.strictEqual(decidePull({ cloud: c1, lastCloudId: 'x', lastHash: 'A', localHash: 'B' }), 'nothing', 'já em dia: o envio é depois');
  assert.strictEqual(decidePull({ cloud: c1, lastCloudId: null, lastHash: null, localHash: null }), 'download');
  assert.strictEqual(decidePull({ cloud: c1, lastCloudId: 'old', lastHash: 'A', localHash: 'A' }), 'download');
  assert.strictEqual(decidePull({ cloud: c1, lastCloudId: 'old', lastHash: 'A', localHash: 'B' }), 'ask');
  assert.strictEqual(decidePull({ cloud: c1, lastCloudId: null, lastHash: null, localHash: 'B' }), 'ask', 'primeira vez com save local');
  assert.strictEqual(decidePull({ cloud: c1, lastCloudId: null, lastHash: null, localHash: 'H1' }), 'adopt');
  assert.strictEqual(shouldPush('A', 'A'), false);
  assert.strictEqual(shouldPush('B', 'A'), true);
  assert.strictEqual(shouldPush(null, 'A'), false);

  /* ---- empacotar / hash ---- */
  const d = path.join(tmp, 'pack'); w(path.join(d, 'a.sav'), 'AAA'); w(path.join(d, 'sub', 'b.sav'), 'BBB');
  const h1 = await hashSaves([d], d), p = await packSaves([d], d);
  assert.strictEqual(h1, p.contentHash); assert.strictEqual(await hashSaves([d], d), h1, 'hash estável');
  const out = path.join(tmp, 'unpacked');
  await unpackSaves(p.data, [out], out);
  assert.strictEqual(r(path.join(out, 'sub', 'b.sav')), 'BBB');
  assert.strictEqual(await hashSaves([path.join(tmp, 'nao-existe')], d), null, 'sem arquivos = null');

  /* ---- dois PCs ---- */
  const cloud = new FakeCloud();
  const ask = { fn: async () => { throw new Error('não deveria perguntar'); } };
  const A = pc('PC-A', cloud, ask), B = pc('PC-B', cloud, ask);

  // A joga e fecha: envia
  w(A.file, 'NIVEL-1');
  let x = await A.sync.afterPlay(A.game); A.game = x.game;
  assert.strictEqual(x.outcome, 'uploaded'); assert.ok(A.game.sync.lastCloudId);
  assert.deepStrictEqual(cloud.pruned.at(-1), ['g1', 5]);
  // fecha de novo sem mudar nada: não envia outra versão
  x = await A.sync.afterPlay(A.game); assert.strictEqual(x.outcome, 'skipped'); assert.strictEqual(cloud.saves.g1.length, 1);

  // B abre: baixa
  let y = await B.sync.beforePlay(B.game); B.game = y.game;
  assert.strictEqual(y.outcome, 'downloaded'); assert.strictEqual(r(B.file), 'NIVEL-1');

  // B joga mais e envia
  w(B.file, 'NIVEL-2');
  x = await B.sync.afterPlay(B.game); B.game = x.game; assert.strictEqual(x.outcome, 'uploaded');

  // A abre: o local não mudou desde a última sincronização, então baixa sem perguntar
  y = await A.sync.beforePlay(A.game); A.game = y.game;
  assert.strictEqual(y.outcome, 'downloaded'); assert.strictEqual(r(A.file), 'NIVEL-2');
  assert.ok(fs.readdirSync(path.join(tmp, 'PC-A', 'backups', 'g1')).length >= 1, 'backup antes de sobrescrever');

  /* ---- conflito: os dois mudaram ---- */
  w(A.file, 'A-OFFLINE');
  w(B.file, 'B-ONLINE');
  x = await B.sync.afterPlay(B.game); B.game = x.game;
  let asked = null;
  ask.fn = async (i) => { asked = i; return 'local'; };
  y = await A.sync.beforePlay(A.game); A.game = y.game;
  assert.ok(asked && asked.cloud.deviceName === 'PC-B'); assert.strictEqual(y.outcome, 'kept-local'); assert.strictEqual(r(A.file), 'A-OFFLINE');
  x = await A.sync.afterPlay(A.game); A.game = x.game; assert.strictEqual(x.outcome, 'uploaded', 'o local escolhido é enviado');
  y = await B.sync.beforePlay(B.game); B.game = y.game; assert.strictEqual(r(B.file), 'A-OFFLINE', 'B recebe a escolha de A');

  // conflito, escolhendo a nuvem
  w(A.file, 'A-3'); w(B.file, 'B-3');
  x = await B.sync.afterPlay(B.game); B.game = x.game;
  ask.fn = async () => 'cloud';
  y = await A.sync.beforePlay(A.game); A.game = y.game; assert.strictEqual(y.outcome, 'downloaded'); assert.strictEqual(r(A.file), 'B-3');
  // conflito, cancelando
  w(A.file, 'A-4'); w(B.file, 'B-4'); x = await B.sync.afterPlay(B.game); B.game = x.game;
  ask.fn = async () => 'cancel';
  y = await A.sync.beforePlay(A.game); assert.strictEqual(y.outcome, 'cancelled'); assert.strictEqual(r(A.file), 'A-4', 'nada muda ao cancelar');

  /* ---- reconcile: save pendente de uma sessão em que o app fechou ---- */
  const C = pc('PC-C', cloud, ask);
  w(C.file, 'C-PENDENTE'); // jogo novo, nada na nuvem para o jogo g-c
  C.game.id = 'g-c';
  x = await C.sync.reconcile(C.game); assert.strictEqual(x.outcome, 'uploaded');

  /* ---- save grande demais ---- */
  const D = pc('PC-D', new FakeCloud(), ask); D.game.id = 'g-d';
  w(path.join(D.game.installDir, 'saves', 'big.bin'), crypto.randomBytes(50 * 1024 * 1024));
  x = await D.sync.afterPlay(D.game); assert.strictEqual(x.outcome, 'too-big');

  /* ---- vigia de processos ---- */
  const dir = 'C:\\Jogos\\Hollow';
  assert.ok(isInside(dir, 'c:/jogos/hollow/data/game.exe')); assert.ok(!isInside(dir, 'C:\\Jogos\\Hollow2\\game.exe'));
  const script = (steps) => { let i = 0; return async () => steps[Math.min(i++, steps.length - 1)]; };
  const noSleep = async () => {};
  const inside = 'C:\\Jogos\\Hollow\\launcher.exe', game = 'C:\\Jogos\\Hollow\\bin\\game.exe', other = 'C:\\Windows\\explorer.exe';
  let polls = 0;
  const counting = (steps) => { const f = script(steps); return async () => { polls++; return f(); }; };
  // launcher abre o jogo e fecha: só termina quando o jogo fecha
  await waitForGameExit({ installDir: dir, list: counting([[other], [inside, other], [game], [game], [game], [other], [other]]), sleep: noSleep, intervalMs: 1, startTimeoutMs: 100 });
  assert.strictEqual(polls, 7, 'esperou o segundo processo e 2 verificações vazias');
  // jogo que nunca abre: desiste após o tempo limite
  polls = 0;
  await waitForGameExit({ installDir: dir, list: counting([[other]]), sleep: noSleep, intervalMs: 10, startTimeoutMs: 50 });
  assert.ok(polls > 1 && polls < 20);
  // uma verificação vazia no meio do jogo não conta como fechado
  polls = 0;
  await waitForGameExit({ installDir: dir, list: counting([[game], [], [game], [], []]), sleep: noSleep, intervalMs: 1 });
  assert.strictEqual(polls, 5);

  console.log('OK: sincronização e vigia passaram');
})().catch((e) => { console.error(e); process.exit(1); });
