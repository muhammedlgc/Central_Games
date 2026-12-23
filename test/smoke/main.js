// Teste de fumaça: abre o app DE VERDADE (Electron), confere que a interface carrega e que os botões respondem.
// Uso: npx electron test/smoke   (no Linux/CI sem tela: CJ_NO_SANDBOX=1 xvfb-run -a npx electron test/smoke)
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yazl = require('yazl');

const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-smoke-'));
app.setPath('userData', ud);
app.setPath('documents', path.join(ud, 'Documentos'));
app.setPath('home', path.join(ud, 'Casa'));
fs.mkdirSync(path.join(ud, 'Casa', 'Google Drive'), { recursive: true }); // finge que o Google Drive está instalado
if (process.env.CJ_NO_SANDBOX) app.commandLine.appendSwitch('no-sandbox');
// Nuvem configurada com valores de teste (não faz nenhuma conexão sem você clicar em Entrar)
fs.writeFileSync(path.join(ud, 'nuvem.json'), JSON.stringify({ url: 'https://exemplo.supabase.co', key: 'sb_publishable_chave_de_teste_000000' }));

// ZIP de teste com um "jogo" falso
const zipPath = path.join(ud, 'Meu Jogo Teste.zip');
const z = new yazl.ZipFile();
z.addBuffer(Buffer.from('fake'), 'MeuJogo-1.0/jogo.exe');
z.addBuffer(Buffer.from('dados'), 'MeuJogo-1.0/data/nivel1.dat');
z.addBuffer(Buffer.from('save'), 'MeuJogo-1.0/saves/slot1.sav');
z.end();
const zipDone = new Promise((res) => z.outputStream.pipe(fs.createWriteStream(zipPath)).on('close', res));

const errors = [];
let finished = false;
function finish(ok, msg) {
  if (finished) return;
  finished = true;
  console.log(ok ? 'OK: ' + msg : 'FALHOU: ' + msg);
  if (errors.length) console.log('Erros da página:\n  ' + errors.join('\n  '));
  app.exit(ok && errors.length === 0 ? 0 : 1);
}
setTimeout(() => finish(false, 'o app não abriu a janela em 40 segundos'), 40000);

app.on('browser-window-created', (_e, win) => {
  const wc = win.webContents;
  wc.on('console-message', (_ev, level, msg, line, src) => { if (level >= 2) errors.push(`${msg} (${path.basename(src)}:${line})`); });
  wc.on('preload-error', (_ev, _p, err) => errors.push('preload: ' + (err && err.message)));
  wc.once('did-finish-load', async () => {
    try {
      await new Promise((r) => setTimeout(r, 1500));
      const r = JSON.parse(await wc.executeJavaScript(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const out = { api: typeof window.api, vazioVisivel: !document.getElementById('empty').hidden };
        document.getElementById('btn-zips').click(); await wait(500);
        out.zips = document.getElementById('dlg-zips').open; document.getElementById('dlg-zips').close();
        document.getElementById('btn-account').click(); await wait(500);
        out.conta = document.getElementById('dlg-auth').open || document.getElementById('dlg-config').open;
        return JSON.stringify(out);
      })()`));
      // Importa um jogo de verdade pelo app (testa ZIP, pontes da interface e biblioteca)
      await zipDone;
      const j = JSON.parse(await wc.executeJavaScript(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const insp = await window.api.inspectZip(${JSON.stringify(zipPath)});
        const sum = await window.api.importGame({ zipPath: ${JSON.stringify(zipPath)}, name: insp.suggestedName, exe: insp.exeCandidates[0], saveDirs: ['{GAME}/saves'] });
        document.getElementById('dlg-zips').close();
        let list = await window.api.listGames();
        const antes = { n: list.length, instalado: list[0] && list[0].installed, zipCopiado: list[0] && !list[0].zipMissing };
        return JSON.stringify({ insp: insp.exeCandidates, sum, antes });
      })()`));
      // Recarrega a janela, como se o usuário reabrisse o app: o jogo precisa aparecer na biblioteca
      const reloaded = new Promise((r) => wc.once('did-finish-load', r));
      wc.reload();
      await reloaded;
      await new Promise((r) => setTimeout(r, 1500));
      const k = JSON.parse(await wc.executeJavaScript(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const cards = document.querySelectorAll('.card').length;
        const g = (await window.api.listGames())[0];
        await window.api.uninstallGame(g.id); await wait(300);
        const depois = (await window.api.listGames())[0];
        await window.api.installGame(g.id); await wait(300);
        const reinst = (await window.api.listGames())[0];
        return JSON.stringify({ cards, desinstalado: !depois.installed, reinstalado: reinst.installed });
      })()`));
      // Tela de saves: adicionar dois caminhos digitados e conferir que aparecem na lista
      const sv = JSON.parse(await wc.executeJavaScript(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        [...document.querySelectorAll('.menu-list button')].find((b) => b.textContent.includes('Pastas de save')).click();
        await wait(400);
        const input = document.querySelector('#gs-saves .save-typed input');
        for (const v of ['%APPDATA%/MeuJogo', 'C:/Users/Teste/Documents/MeuJogo/config.ini']) {
          input.value = v; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(200);
        }
        return JSON.stringify({ aberto: document.getElementById('dlg-saves').open, linhas: document.querySelectorAll('#gs-saves .save-row').length });
      })()`));
      // Pasta dos ZIPs: o app deve achar o "Google Drive" falso e configurar a pasta com um clique
      if (process.env.CJ_SHOT3) setTimeout(async () => { fs.writeFileSync(process.env.CJ_SHOT3, (await wc.capturePage()).toPNG()); }, 1500);
      const dz = JSON.parse(await wc.executeJavaScript(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        document.getElementById('dlg-saves').close();
        const sugestao = !document.getElementById('cloud-bar').hidden;
        document.getElementById('btn-zips').click(); await wait(600);
        const botoes = [...document.querySelectorAll('#z-detected .cloud-row button')].map((b) => b.textContent);
        window.__antes = true;
        if (window.__pausa) await window.__pausa();
        const usar = document.querySelector('#z-detected .cloud-row button.primary');
        await wait(1500); usar.click(); await wait(1500);
        const z = await window.api.getZipsRoot();
        return JSON.stringify({ sugestao, botoes, zipsRoot: z.zipsRoot, padrao: z.isDefault });
      })()`));
      const dzOk = dz.sugestao && dz.botoes.includes('Usar') && !dz.padrao && /Google Drive[\\/]Central de Jogos[\\/]ZIPs$/.test(dz.zipsRoot) && fs.existsSync(dz.zipsRoot);
      if (process.env.CJ_SHOT2) { await new Promise((r) => setTimeout(r, 300)); fs.writeFileSync(process.env.CJ_SHOT2, (await wc.capturePage()).toPNG()); }
      if (process.env.CJ_SHOT) { await new Promise((r) => setTimeout(r, 500)); fs.writeFileSync(process.env.CJ_SHOT, (await wc.capturePage()).toPNG()); }
      const ok = r.api === 'object' && r.vazioVisivel && r.zips && r.conta &&
        j.insp[0] === 'jogo.exe' && j.antes.n === 1 && j.antes.instalado && j.antes.zipCopiado &&
        k.cards === 1 && k.desinstalado && k.reinstalado && sv.aberto && sv.linhas === 3 && dzOk;
      finish(ok, ok ? 'interface, importar, desinstalar e reinstalar funcionam ' + JSON.stringify({ ...r, ...k, ...sv, drive: dz }) : 'estado inesperado ' + JSON.stringify({ r, j, k, sv, dz }));
    } catch (e) { finish(false, String(e)); }
  });
});

require('../../dist/main/main.js');
