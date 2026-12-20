// Teste da lógica central (sem Electron): instalar, atualizar sem perder save, remover arquivos antigos.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Library } = require('../dist/main/library');
const { importGame, inspectZip, uninstallGame } = require('../dist/main/importer');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-'));
const w = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };

function makeZip(name, files) {
  const src = path.join(tmp, 'src-' + name);
  for (const [rel, c] of Object.entries(files)) w(path.join(src, rel), c);
  const zip = path.join(tmp, name + '.zip');
  execFileSync('zip', ['-qr', zip, '.'], { cwd: src });
  return zip;
}

(async () => {
  const lib = new Library(path.join(tmp, 'biblioteca.json'));
  const gamesRoot = path.join(tmp, 'Jogos');
  const backups = path.join(tmp, 'backups');
  const roots = { gamesRoot, backupsRoot: backups, zipsRoot: path.join(tmp, 'ZIPs') };

  // v1 com pasta-raiz "Hollow-1.0/", um save de exemplo dentro do jogo e um exe de desinstalação (deve ser ignorado)
  const v1 = makeZip('v1', {
    'Hollow-1.0/Hollow.exe': 'EXE-V1',
    'Hollow-1.0/unins000.exe': 'x',
    'Hollow-1.0/data/level1.dat': 'LEVEL1',
    'Hollow-1.0/data/old.dat': 'OLD',
    'Hollow-1.0/saves/slot1.sav': 'SAVE-INICIAL',
  });
  const info = await inspectZip(v1);
  assert.deepStrictEqual(info.exeCandidates, ['Hollow.exe']);

  const r1 = await importGame({ zipPath: v1, name: 'Hollow', exe: 'Hollow.exe', saveDirs: [path.join(gamesRoot, 'Hollow', 'saves')] }, lib, roots);
  assert.strictEqual(r1.added, 4);

  const gameDir = path.join(gamesRoot, 'Hollow');
  assert.strictEqual(fs.readFileSync(path.join(gameDir, 'Hollow.exe'), 'utf8'), 'EXE-V1');
  assert.ok(fs.existsSync(path.join(gameDir, 'saves', 'slot1.sav')), 'save inicial do ZIP deve ser criado na 1a instalacao');

  // Jogador joga: o save muda
  fs.writeFileSync(path.join(gameDir, 'saves', 'slot1.sav'), 'SAVE-DO-JOGADOR');
  // Usuário apagou um arquivo por acidente: a atualização deve reparar
  fs.rmSync(path.join(gameDir, 'data', 'level1.dat'));

  // v2: exe mudou, level1 igual, old.dat removido, level2 novo, save do ZIP diferente (não pode sobrescrever)
  const v2 = makeZip('v2', {
    'Hollow-1.1/Hollow.exe': 'EXE-V2-MAIOR',
    'Hollow-1.1/unins000.exe': 'x',
    'Hollow-1.1/data/level1.dat': 'LEVEL1',
    'Hollow-1.1/data/level2.dat': 'LEVEL2',
    'Hollow-1.1/saves/slot1.sav': 'SAVE-INICIAL-V2',
  });
  const gameId = lib.list()[0].id;
  const r2 = await importGame({ zipPath: v2, name: '', exe: '', saveDirs: [], updateGameId: gameId }, lib, roots);

  assert.strictEqual(r2.changed, 2, 'exe alterado + level1 reparado');
  assert.strictEqual(r2.added, 1, 'level2');
  assert.strictEqual(r2.unchanged, 1, 'unins000');
  assert.strictEqual(r2.removed, 1, 'old.dat');
  assert.strictEqual(r2.skippedProtected, 1, 'slot1.sav protegido');
  assert.ok(r2.backupDir && fs.existsSync(r2.backupDir), 'backup do save criado');

  assert.strictEqual(fs.readFileSync(path.join(gameDir, 'Hollow.exe'), 'utf8'), 'EXE-V2-MAIOR');
  assert.strictEqual(fs.readFileSync(path.join(gameDir, 'saves', 'slot1.sav'), 'utf8'), 'SAVE-DO-JOGADOR', 'save preservado');
  assert.ok(!fs.existsSync(path.join(gameDir, 'data', 'old.dat')));
  assert.ok(fs.existsSync(path.join(gameDir, 'data', 'level2.dat')));
  assert.ok(fs.existsSync(path.join(gameDir, 'data', 'level1.dat')), 'arquivo apagado foi reparado');

  // O ZIP é copiado para a pasta local de ZIPs e a pasta de save fica em formato portátil
  const g2 = lib.get(gameId);
  assert.ok(fs.existsSync(g2.zipPath) && g2.zipPath.startsWith(roots.zipsRoot), 'cópia local do ZIP');
  assert.deepStrictEqual(g2.saveDirs, ['{GAME}/saves'], 'save dentro do jogo vira {GAME}/saves');

  // Desinstalar: apaga o jogo, mantém o save e o item da biblioteca
  await uninstallGame(g2, lib, backups);
  assert.ok(!fs.existsSync(path.join(gameDir, 'Hollow.exe')), 'exe removido');
  assert.ok(!fs.existsSync(path.join(gameDir, 'data')), 'pasta data removida');
  assert.strictEqual(fs.readFileSync(path.join(gameDir, 'saves', 'slot1.sav'), 'utf8'), 'SAVE-DO-JOGADOR', 'save mantido ao desinstalar');
  assert.ok(lib.get(gameId), 'item continua na biblioteca');

  // Reinstalar a partir da cópia local
  const r3 = await importGame({ zipPath: g2.zipPath, name: g2.name, exe: g2.exe, saveDirs: [], updateGameId: gameId }, lib, roots);
  assert.ok(fs.existsSync(path.join(gameDir, 'Hollow.exe')), 'exe de volta');
  assert.strictEqual(fs.readFileSync(path.join(gameDir, 'saves', 'slot1.sav'), 'utf8'), 'SAVE-DO-JOGADOR', 'save intacto na reinstalação');
  assert.strictEqual(r3.skippedProtected, 1);

  // Pasta de save perigosa é recusada
  await assert.rejects(importGame({ zipPath: g2.zipPath, name: 'X', exe: 'Hollow.exe', saveDirs: [os.homedir()] }, lib, roots), /ampla demais/);

  // Zip slip: um ZIP malicioso não pode escrever fora da pasta do jogo
  const { safeJoin } = require('../dist/main/installer');
  assert.throws(() => safeJoin(gameDir, '../fora.txt'));

  console.log('OK: todos os testes passaram', JSON.stringify(r2));
})().catch((e) => { console.error(e); process.exit(1); });
