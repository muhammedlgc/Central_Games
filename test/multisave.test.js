// Jogos com mais de um save: várias pastas, arquivos únicos, e pastas em ordem diferente em outro PC.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { hashSaves, packSaves, unpackSaves } = require('../dist/main/savesync');
const { inspectSaveDir } = require('../dist/main/saves');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-multi-'));
const w = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };
const r = (p) => fs.readFileSync(p, 'utf8');

(async () => {
  // PC A: o jogo guarda o progresso em 3 lugares: uma pasta dentro do jogo, uma pasta no perfil e um arquivo solto
  const aGame = path.join(tmp, 'A', 'Jogo');
  const aProfile = path.join(tmp, 'A', 'perfil', 'MeuJogo');
  const aFile = path.join(tmp, 'A', 'perfil', 'config.ini');
  w(path.join(aGame, 'saves', 'slot1.sav'), 'SLOT1');
  w(path.join(aGame, 'saves', 'slot2.sav'), 'SLOT2');
  w(path.join(aProfile, 'progresso.dat'), 'PROGRESSO');
  w(aFile, 'CONFIG=1');
  const dirsA = ['{GAME}/saves', aProfile, aFile];

  const hashA = await hashSaves(dirsA, aGame);
  assert.ok(hashA);
  assert.strictEqual(await hashSaves([dirsA[2], dirsA[0], dirsA[1]], aGame), hashA, 'a ordem das pastas não muda o hash');
  assert.strictEqual(inspectSaveDir(aFile, aGame).isFile, true);
  assert.strictEqual(inspectSaveDir(dirsA[0], aGame).isFile, false);
  assert.strictEqual(inspectSaveDir(path.join(tmp, 'nao-existe'), aGame).exists, false);

  const packed = await packSaves(dirsA, aGame);
  assert.strictEqual(packed.contentHash, hashA);

  // PC B: caminhos diferentes e as pastas cadastradas em OUTRA ORDEM (e ainda sem nenhum arquivo)
  const bGame = path.join(tmp, 'B', 'Jogo');
  const bProfile = path.join(tmp, 'B', 'perfil', 'MeuJogo');
  const bFile = path.join(tmp, 'B', 'perfil', 'config.ini');
  fs.mkdirSync(bGame, { recursive: true });
  // nomes iguais aos do PC A não existem aqui; o mapeamento cai na posição (mesma quantidade de pastas)
  const dirsB = ['{GAME}/saves', bProfile, bFile];
  const res = await unpackSaves(packed.data, dirsB, bGame);
  assert.strictEqual(res.skipped, 0);
  assert.strictEqual(r(path.join(bGame, 'saves', 'slot2.sav')), 'SLOT2');
  assert.strictEqual(r(path.join(bProfile, 'progresso.dat')), 'PROGRESSO');
  assert.strictEqual(r(bFile), 'CONFIG=1', 'save em arquivo único volta como arquivo');
  assert.strictEqual(await hashSaves(dirsB, bGame), hashA, 'mesmo conteúdo = mesmo hash, mesmo com caminhos diferentes');

  // PC C: as mesmas pastas (mesmos nomes portáteis) em ordem trocada: o mapeamento é pelo nome
  const cGame = path.join(tmp, 'C', 'Jogo');
  fs.mkdirSync(cGame, { recursive: true });
  const cProfile = path.join(tmp, 'C', 'perfil');
  const portableProfile = '%CJ_TESTE%/MeuJogo';
  const portableFile = '%CJ_TESTE%/config.ini';
  process.env.CJ_TESTE = cProfile;
  w(path.join(cProfile, 'MeuJogo', 'progresso.dat'), 'DO-C');
  w(path.join(cProfile, 'config.ini'), 'CFG-C');
  w(path.join(cGame, 'saves', 'a.sav'), 'SAVE-C');
  const packedC = await packSaves([portableProfile, portableFile, '{GAME}/saves'], cGame);
  // outro PC cadastrou a lista em outra ordem
  const dGame = path.join(tmp, 'D', 'Jogo');
  const dProfile = path.join(tmp, 'D', 'perfil');
  process.env.CJ_TESTE = dProfile;
  fs.mkdirSync(dGame, { recursive: true });
  const resD = await unpackSaves(packedC.data, ['{GAME}/saves', portableFile, portableProfile], dGame);
  assert.strictEqual(resD.skipped, 0);
  assert.strictEqual(r(path.join(dGame, 'saves', 'a.sav')), 'SAVE-C', 'pasta do jogo achada pelo nome');
  assert.strictEqual(r(path.join(dProfile, 'config.ini')), 'CFG-C', 'arquivo achado pelo nome, mesmo em outra posição');
  assert.strictEqual(r(path.join(dProfile, 'MeuJogo', 'progresso.dat')), 'DO-C');

  // Pasta que não existe neste PC e quantidade diferente: arquivos sem destino são contados, nada é escrito fora
  const eGame = path.join(tmp, 'E', 'Jogo');
  fs.mkdirSync(eGame, { recursive: true });
  const resE = await unpackSaves(packedC.data, ['{GAME}/saves'], eGame);
  assert.strictEqual(resE.skipped, 2, 'os 2 arquivos do perfil ficaram sem pasta correspondente');
  assert.strictEqual(r(path.join(eGame, 'saves', 'a.sav')), 'SAVE-C');

  console.log('OK: vários saves (pastas e arquivos) passaram');
})().catch((e) => { console.error(e); process.exit(1); });
