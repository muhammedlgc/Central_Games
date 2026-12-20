// Teste da pasta dos ZIPs (ex.: pasta do Google Drive): achar, mover e validar a pasta.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Library } = require('../dist/main/library');
const { findZip, moveZips, checkWritable, zipName, loadSettings, saveSettings } = require('../dist/main/zips');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-zips-'));
  const oldRoot = path.join(tmp, 'ZIPs-antigo'), drive = path.join(tmp, 'Drive', 'Central de Jogos', 'ZIPs');
  fs.mkdirSync(oldRoot, { recursive: true });

  // Jogo só da nuvem: o ZIP aparece na pasta do Drive com o nome padrão (id.zip)
  assert.strictEqual(findZip(drive, 'abc', null), null, 'sem ZIP ainda');
  fs.mkdirSync(drive, { recursive: true });
  fs.writeFileSync(path.join(drive, zipName('abc')), 'zip');
  assert.strictEqual(findZip(drive, 'abc', null), path.join(drive, 'abc.zip'), 'achado pelo nome padrão');
  assert.strictEqual(findZip(drive, 'abc', path.join(tmp, 'nao-existe.zip')), path.join(drive, 'abc.zip'), 'caminho antigo quebrado: usa o padrão');

  // Trocar a pasta: copia os ZIPs existentes e atualiza os caminhos
  const lib = new Library(path.join(tmp, 'biblioteca.json'));
  const mk = (id, zip) => ({ id, name: id, installDir: path.join(tmp, id), exe: 'a.exe', saveDirs: [], zipPath: zip, manifest: {}, addedAt: '', updatedAt: '', lastPlayedAt: null, sync: { lastHash: null, lastCloudId: null, lastSyncAt: null } });
  fs.writeFileSync(path.join(oldRoot, 'g1.zip'), 'UM');
  fs.writeFileSync(path.join(oldRoot, 'g2.zip'), 'DOIS-DOIS');
  lib.upsert(mk('g1', path.join(oldRoot, 'g1.zip')));
  lib.upsert(mk('g2', path.join(oldRoot, 'g2.zip')));
  lib.upsert(mk('g3', null)); // sem ZIP: ignorado
  const moved = await moveZips(lib, drive, true);
  assert.strictEqual(moved, 2);
  assert.strictEqual(fs.readFileSync(path.join(drive, 'g2.zip'), 'utf8'), 'DOIS-DOIS');
  assert.ok(!fs.existsSync(path.join(oldRoot, 'g1.zip')), 'o antigo foi removido');
  assert.strictEqual(lib.get('g1').zipPath, path.join(drive, 'g1.zip'));
  assert.strictEqual(await moveZips(lib, drive, true), 0, 'segunda vez não faz nada');

  // Validação da pasta
  assert.strictEqual(await checkWritable(path.join(tmp, 'nova', 'pasta')), null);
  fs.writeFileSync(path.join(tmp, 'arquivo.txt'), 'x');
  assert.ok(await checkWritable(path.join(tmp, 'arquivo.txt', 'dentro')), 'não dá para criar pasta dentro de um arquivo');

  // Configurações
  const cfg = path.join(tmp, 'config.json');
  assert.deepStrictEqual(loadSettings(cfg), {});
  saveSettings(cfg, { zipsRoot: drive });
  assert.strictEqual(loadSettings(cfg).zipsRoot, drive);

  console.log('OK: pasta dos ZIPs passou');
})().catch((e) => { console.error(e); process.exit(1); });
