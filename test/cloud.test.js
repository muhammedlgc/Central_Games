// A nuvem precisa conseguir ligar no Node 20 (o do Electron). Foi esse erro que impediu o app de abrir a janela.
const assert = require('assert');
const os = require('os');
const path = require('path');
const { Cloud } = require('../dist/main/cloud');

(async () => {
  const c = new Cloud(path.join(os.tmpdir(), 'cj-sessao-' + process.pid + '.bin'), (s) => Buffer.from(s), (b) => b.toString());
  c.configure({ url: 'https://exemplo.supabase.co', key: 'sb_publishable_chave_de_teste_000000' });
  assert.strictEqual(c.lastError, null, 'erro ao ligar a nuvem: ' + c.lastError);
  assert.strictEqual(c.configured, true);
  assert.strictEqual(await c.email(), null, 'sem login ainda');
  c.configure(null);
  assert.strictEqual(c.configured, false);
  console.log('OK: nuvem liga no Node ' + process.version);
  process.exit(0); // encerra os temporizadores do Supabase
})().catch((e) => { console.error(e); process.exit(1); });
