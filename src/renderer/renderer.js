'use strict';
// Tudo dentro de uma função: o Electron já cria uma variável global "api", e declarar outra no topo do script dava erro.
(function () {
const $ = (id) => document.getElementById(id);
const api = window.api;

let games = [];
let account = { configured: false, email: null };
const live = {}; // id -> { state, message }  (jogando, sincronizando…)
let pending = null; // { zipPath, inspection, cloud }
let savesTarget = null;
let removeTarget = null;

/* ---------- utilidades ---------- */
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  if (tag === 'button') n.type = 'button'; // dentro de um formulário, botão sem tipo enviaria o formulário
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const c of children) n.append(c);
  return n;
}
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function toast(msg, ms = 6000) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}
function fmtSize(b) {
  if (b > 1e9) return (b / 1e9).toFixed(1) + ' GB';
  if (b > 1e6) return (b / 1e6).toFixed(0) + ' MB';
  return Math.max(1, Math.round(b / 1e3)) + ' KB';
}
function cleanError(e) { return String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
function fmtDate(iso) { return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }

/* Capa gerada a partir do nome: cada jogo ganha a sua, sem depender de imagens. */
function cover(name) {
  const h = hash(name);
  const hue = h % 360;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 160 120');
  svg.setAttribute('class', 'cover');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const n = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.append(n);
    return n;
  };
  add('rect', { width: 160, height: 120, fill: `hsl(${hue} 38% 24%)` });
  const cell = 20;
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 4; x++) {
      const bit = (hash(name + x + ':' + y) >> 3) & 3;
      if (bit === 0) continue;
      const color = `hsl(${(hue + (bit === 3 ? 150 : 30)) % 360} ${bit === 3 ? 60 : 45}% ${bit === 3 ? 58 : 34}%)`;
      for (const px of [x, 7 - x]) {
        if (bit === 1) add('rect', { x: px * cell, y: y * cell, width: cell, height: cell, fill: color, opacity: .85 });
        else add('circle', { cx: px * cell + cell / 2, cy: y * cell + cell / 2, r: cell / 2.4, fill: color });
      }
    }
  }
  add('rect', { width: 160, height: 120, fill: 'rgba(12,14,28,.38)' });
  const t = add('text', { x: 80, y: 78, 'text-anchor': 'middle', 'font-size': 58, 'font-weight': 700, fill: '#fff', 'font-family': 'Segoe UI, system-ui, sans-serif' });
  t.textContent = (name.trim()[0] || '?').toUpperCase();
  return svg;
}

window.addEventListener('error', (e) => toast('Erro na interface: ' + e.message, 15000));
window.addEventListener('unhandledrejection', (e) => toast('Erro na interface: ' + cleanError(e.reason || 'desconhecido'), 15000));

/* ---------- editor de saves: vários caminhos, pastas ou arquivos ---------- */
function saveEditor(root) {
  let dirs = [];
  let gameId = null;
  let info = [];
  const norm = (d) => d.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const pretty = (d) => d.replace(/^\{game\}[\\/]?/i, 'Pasta do jogo › ').replace(/[\\/]+/g, ' › ').replace(/ › $/, '');

  const list = el('div', { class: 'save-list' });
  const input = el('input', { type: 'text', placeholder: 'ou digite o caminho, ex.: %APPDATA%\\NomeDoJogo', autocomplete: 'off' });

  function add(p) {
    const v = (p || '').trim();
    if (!v || dirs.some((d) => norm(d) === norm(v))) return;
    dirs.push(v);
    reload();
  }
  function remove(i) { dirs.splice(i, 1); reload(); }

  async function reload() {
    info = gameId && dirs.length ? await api.inspectSaves(gameId, dirs).catch(() => []) : [];
    draw();
  }

  function draw() {
    list.replaceChildren();
    if (dirs.length === 0) list.append(el('div', { class: 'save-empty' }, 'Nenhuma pasta ou arquivo de save ainda.'));
    dirs.forEach((d, i) => {
      const st = info[i];
      const row = el('div', { class: 'save-row' }, el('span', { class: 'save-path', title: d }, pretty(d)));
      if (st && st.exists === true) row.append(tag(st.isFile ? 'arquivo encontrado' : 'pasta encontrada', 'ok'));
      else if (st && st.exists === false) row.append(tag('ainda não existe'));
      if (gameId && st && st.exists) row.append(el('button', { class: 'btn small ghost', onclick: () => api.openSave(gameId, d).catch((e) => toast(cleanError(e))) }, 'Abrir'));
      row.append(el('button', { class: 'btn small ghost', 'aria-label': 'Remover ' + d, onclick: () => remove(i) }, 'Remover'));
      list.append(row);
    });
  }

  const addTyped = () => { add(input.value); input.value = ''; };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } });

  root.replaceChildren(
    list,
    el('div', { class: 'save-add' },
      el('button', { class: 'btn small', onclick: async () => add(await api.pickDir('Escolha a pasta de save')) }, 'Adicionar pasta'),
      el('button', { class: 'btn small', onclick: async () => add(await api.pickFile()) }, 'Adicionar arquivo'),
    ),
    el('div', { class: 'save-typed' }, input, el('button', { class: 'btn small ghost', onclick: addTyped }, 'Adicionar')),
  );
  draw();
  return {
    get: () => dirs.slice(),
    set: (newDirs, id) => { dirs = [...newDirs]; gameId = id || null; reload(); },
  };
}

/* ---------- barra de progresso global ---------- */
function showBusy(text) { $('busy-text').textContent = text; $('busy-fill').style.width = '0'; $('busy').hidden = false; }
function hideBusy() { $('busy').hidden = true; }
function setProgress(done, total, file) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  $('progress-bar').style.width = pct + '%';
  $('progress-text').textContent = `${done}/${total} · ${file}`;
  $('busy-fill').style.width = pct + '%';
  if (!$('busy').hidden) $('busy-text').textContent = `${$('busy-text').dataset.base || ''} ${done}/${total}`.trim();
}
api.onProgress((p) => setProgress(p.done, p.total, p.file));

const importSaves = saveEditor($('imp-saves'));
const gameSaves = saveEditor($('gs-saves'));

/* ---------- conta ---------- */
async function refreshAccount() {
  account = await api.authStatus();
  const logged = !!account.email;
  $('account-email').hidden = !logged;
  $('account-email').textContent = account.email || '';
  $('btn-account').textContent = !account.configured ? 'Configurar nuvem' : logged ? 'Sair' : 'Entrar';
}

$('btn-account').addEventListener('click', async () => {
  if (!account.configured) return openConfig();
  if (account.email) {
    await api.signOut();
    await refreshAccount();
    await refresh();
    toast('Você saiu da conta. Seus saves continuam na nuvem.');
    return;
  }
  openAuth();
});

function openAuth() {
  $('auth-error').hidden = true;
  $('auth-info').hidden = true;
  $('a-pass').value = '';
  $('dlg-auth').showModal();
}
function authBusy(on) { $('btn-signin').disabled = on; $('btn-signup').disabled = on; }

$('form-auth').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('auth-error').hidden = true;
  authBusy(true);
  try {
    await api.signIn($('a-email').value, $('a-pass').value);
    $('dlg-auth').close();
    await refreshAccount();
    await refresh();
    toast('Você entrou. Seus jogos e saves da nuvem estão na biblioteca.');
  } catch (e) { $('auth-error').textContent = cleanError(e); $('auth-error').hidden = false; }
  authBusy(false);
});
$('btn-signup').addEventListener('click', async () => {
  $('auth-error').hidden = true;
  $('auth-info').hidden = true;
  authBusy(true);
  try {
    const signedIn = await api.signUp($('a-email').value, $('a-pass').value);
    if (signedIn) {
      $('dlg-auth').close();
      await refreshAccount();
      await refresh();
      toast('Conta criada. Você já está dentro.');
    } else {
      $('auth-info').textContent = 'Conta criada. Abra o e-mail que o Supabase enviou e clique no link de confirmação. Se o navegador mostrar um erro (localhost), pode ignorar: a conta já fica confirmada. Depois volte aqui e clique em Entrar.';
      $('auth-info').hidden = false;
    }
  } catch (e) { $('auth-error').textContent = cleanError(e); $('auth-error').hidden = false; }
  authBusy(false);
});
$('btn-auth-cancel').addEventListener('click', () => $('dlg-auth').close());
$('btn-auth-config').addEventListener('click', () => { $('dlg-auth').close(); openConfig(); });

function openConfig() { $('dlg-config').showModal(); }
$('form-config').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const url = $('c-url').value.trim(), key = $('c-key').value.trim();
  if (!/^https:\/\/.+/i.test(url) || key.length < 20) { toast('Confira o endereço (começa com https://) e a chave.'); return; }
  if (/service_role/i.test(key)) { toast('Essa é a chave service_role. Use só a chave pública (publishable/anon).'); return; }
  await api.authConfig(url, key);
  $('dlg-config').close();
  await refreshAccount();
  openAuth();
});
$('btn-config-cancel').addEventListener('click', () => $('dlg-config').close());

/* ---------- biblioteca ---------- */
async function refresh() {
  games = await api.listGames();
  render();
}

function tag(text, kind = '') { return el('span', { class: 'tag ' + kind }, text); }
const LIVE_TEXT = { 'syncing-down': 'Baixando o save…', playing: 'Jogando', 'syncing-up': 'Enviando o save…' };

function render() {
  const grid = $('grid');
  grid.replaceChildren();
  $('empty').hidden = games.length > 0;
  $('count').textContent = games.length === 0 ? '' : games.length === 1 ? '1 jogo' : `${games.length} jogos`;

  for (const g of games) {
    const st = live[g.id];
    const busy = !!st && st.state !== 'idle';

    const status = el('div', { class: 'status' });
    if (busy) status.append(tag(LIVE_TEXT[st.state] || st.message, 'live'));
    else if (g.cloudOnly) status.append(tag('Só na nuvem', 'warn'));
    else status.append(g.installed ? tag('Instalado', 'ok') : tag('Não instalado', 'warn'));
    if (!g.cloudOnly) {
      if (g.saveDirs.length === 0) status.append(tag('Sem pasta de save'));
      else if (g.sync && g.sync.lastSyncAt && account.email) status.append(tag('Save na nuvem · ' + fmtDate(g.sync.lastSyncAt), 'ok'));
      else status.append(g.saveFoldersFound > 0 ? tag('Save neste PC') : tag('Nenhum save ainda'));
      if (!g.installed && g.zipMissing) status.append(tag('ZIP ausente', 'warn'));
    }

    // botão principal
    let primary;
    if (busy && st.state === 'playing') primary = el('button', { class: 'btn primary', disabled: '' }, 'Jogando…');
    else if (busy) primary = el('button', { class: 'btn primary', disabled: '' }, 'Aguarde…');
    else if (g.installed) primary = el('button', { class: 'btn primary', onclick: () => play(g) }, 'Jogar');
    else if (!g.zipMissing) primary = el('button', { class: 'btn primary', onclick: () => installLocal(g) }, 'Instalar');
    else primary = el('button', { class: 'btn primary', onclick: () => pickForInstall(g) }, 'Instalar com ZIP…');

    const items = [];
    if (!g.cloudOnly) items.push(el('button', { onclick: () => pickUpdate(g) }, 'Atualizar com novo ZIP'));
    if (g.installed) items.push(el('button', { onclick: () => api.openFolder(g.id) }, 'Abrir pasta do jogo'));
    if (!g.cloudOnly) items.push(el('button', { onclick: () => openSaves(g) }, 'Pastas de save'));
    if (g.installed) items.push(el('button', { onclick: () => uninstall(g) }, 'Desinstalar (mantém o save)'));
    if (!g.cloudOnly) items.push(el('button', { class: 'danger', onclick: () => openRemove(g) }, 'Remover da biblioteca'));
    if (g.cloudOnly) items.push(el('button', { class: 'danger', onclick: () => deleteFromCloud(g) }, 'Excluir da nuvem'));
    const list = el('div', { class: 'menu-list', hidden: '' }, ...items);
    const more = el('button', { class: 'btn', 'aria-label': 'Mais opções de ' + g.name, onclick: (e) => { e.stopPropagation(); toggleMenu(list); } }, '⋯');
    if (busy) more.disabled = true;

    const played = g.cloudOnly ? 'Instale com o ZIP do jogo' : g.lastPlayedAt ? 'Jogado em ' + new Date(g.lastPlayedAt).toLocaleDateString('pt-BR') : 'Ainda não jogado';
    grid.append(el('article', { class: 'card' },
      cover(g.name),
      el('div', { class: 'card-body' },
        el('h3', {}, g.name),
        status,
        el('span', { class: 'tag' }, played),
        el('div', { class: 'card-actions' }, primary, el('div', { class: 'menu' }, more, list)),
      ),
    ));
  }
}

function toggleMenu(list) {
  const open = !list.hidden;
  closeMenus();
  list.hidden = open;
}
function closeMenus() { document.querySelectorAll('.menu-list').forEach((m) => (m.hidden = true)); }
document.addEventListener('click', closeMenus);

api.onGameState((p) => { live[p.id] = p; render(); if (p.state === 'idle') refresh(); });
api.onToast((m) => toast(m, 9000));
api.onLibraryChanged(() => refresh());

/* ---------- ações dos jogos ---------- */
async function play(g) {
  try { await api.launch(g.id); }
  catch (e) { toast(cleanError(e)); }
}

async function installLocal(g) {
  showBusy(`Instalando ${g.name}…`);
  $('busy-text').dataset.base = `Instalando ${g.name}…`;
  try {
    const r = await api.installGame(g.id);
    toast(`${g.name} instalado (${r.added + r.changed + r.skippedProtected} arquivos).`);
  } catch (e) { toast(cleanError(e)); }
  hideBusy();
  refresh();
}

async function uninstall(g) {
  if (!confirm(`Desinstalar ${g.name}?\n\nOs arquivos do jogo serão apagados deste PC. Seus saves e a cópia do ZIP ficam guardados, e você pode instalar de novo quando quiser.`)) return;
  try { await api.uninstallGame(g.id); toast(`${g.name} desinstalado. O save foi mantido.`); }
  catch (e) { toast(cleanError(e)); }
  refresh();
}

async function deleteFromCloud(g) {
  if (!confirm(`Excluir ${g.name} da nuvem?\n\nIsso APAGA TAMBÉM todos os saves dele guardados na nuvem. Não dá para desfazer.`)) return;
  try { await api.deleteCloudGame(g.id); toast(`${g.name} foi excluído da nuvem.`); }
  catch (e) { toast(cleanError(e)); }
  refresh();
}

/* ---------- importar / atualizar ---------- */
async function pickNew() {
  const zip = await api.pickZip();
  if (zip) openImport(zip, null, null);
}
async function pickUpdate(g) {
  const zip = await api.pickZip();
  if (zip) openImport(zip, g.id, null);
}
/** Instalar com ZIP: jogo só da nuvem (liga ao mesmo jogo) ou jogo local sem cópia do ZIP. */
async function pickForInstall(g) {
  const zip = await api.pickZip();
  if (!zip) return;
  if (g.cloudOnly) openImport(zip, null, g);
  else openImport(zip, g.id, null);
}

async function openImport(zipPath, updateId, cloudGame) {
  let inspection;
  try { inspection = await api.inspectZip(zipPath); }
  catch (e) { toast('Não foi possível ler o ZIP: ' + cleanError(e)); return; }
  pending = { zipPath, inspection, cloud: cloudGame };

  $('import-file').textContent = `${zipPath} · ${inspection.fileCount} arquivos · ${fmtSize(inspection.totalSize)}`;
  $('f-name').value = cloudGame ? cloudGame.name : inspection.suggestedName;
  $('f-name').disabled = !!cloudGame;
  $('import-error').hidden = true;
  $('progress').hidden = true;
  $('btn-import-ok').disabled = false;

  const upd = $('f-update');
  upd.replaceChildren(el('option', { value: '' }, 'Nenhum, é um jogo novo'));
  for (const g of games.filter((x) => !x.cloudOnly)) upd.append(el('option', { value: g.id }, g.name));
  upd.value = updateId || '';
  $('row-update').hidden = !!cloudGame;

  const exe = $('f-exe');
  exe.replaceChildren();
  for (const c of inspection.exeCandidates) exe.append(el('option', { value: c }, c));

  importSaves.set(cloudGame ? cloudGame.saveDirs : [], null);
  syncImportMode();
  $('dlg-import').showModal();
}

function syncImportMode() {
  const cloud = pending && pending.cloud;
  const g = cloud ? null : games.find((x) => x.id === $('f-update').value);
  const exe = $('f-exe');
  const wantExe = cloud ? cloud.exe : g ? g.exe : null;
  $('row-name').hidden = !!g;
  $('import-title').textContent = cloud ? `Instalar ${cloud.name}` : g ? `Atualizar ${g.name}` : 'Adicionar jogo';
  $('btn-import-ok').textContent = g ? 'Atualizar' : 'Instalar';
  if (g) importSaves.set(g.saveDirs, null);
  if (wantExe && [...exe.options].some((o) => o.value.toLowerCase() === wantExe.toLowerCase())) exe.value = wantExe;
  $('import-hint').textContent = cloud
    ? 'Este jogo já está na sua conta. Ao abrir, o save da nuvem é baixado para este PC.'
    : g
      ? 'Só os arquivos novos ou alterados serão extraídos. Seus saves ficam protegidos e um backup é feito antes.'
      : 'O jogo será instalado em Documentos, na pasta Central de Jogos. Uma cópia do ZIP vai para a pasta dos ZIPs (botão no topo) para reinstalar depois.';
  if (exe.options.length === 0) {
    $('import-error').textContent = 'Nenhum arquivo .exe, .bat ou .cmd encontrado neste ZIP.';
    $('import-error').hidden = false;
    $('btn-import-ok').disabled = true;
  }
}
$('f-update').addEventListener('change', syncImportMode);

$('form-import').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!pending) return;
  const req = {
    zipPath: pending.zipPath,
    name: $('f-name').value,
    exe: $('f-exe').value,
    saveDirs: importSaves.get(),
    updateGameId: pending.cloud ? undefined : $('f-update').value || undefined,
    cloudGameId: pending.cloud ? pending.cloud.id : undefined,
  };
  $('btn-import-ok').disabled = true;
  $('import-error').hidden = true;
  $('progress').hidden = false;
  setProgress(0, 1, 'Lendo o ZIP…');
  try {
    const r = await api.importGame(req);
    $('dlg-import').close();
    const isUpdate = !!req.updateGameId;
    pending = null;
    toast(summaryText(r, isUpdate), 9000);
    refresh();
  } catch (e) {
    $('import-error').textContent = cleanError(e);
    $('import-error').hidden = false;
    $('progress').hidden = true;
    $('btn-import-ok').disabled = false;
  }
});

function summaryText(r, isUpdate) {
  if (!isUpdate) return `Jogo instalado: ${r.added + r.skippedProtected} arquivos extraídos.`;
  const parts = [`${r.changed} alterados`, `${r.added} novos`, `${r.unchanged} iguais`];
  if (r.removed) parts.push(`${r.removed} removidos`);
  let t = 'Atualizado: ' + parts.join(', ') + '.';
  if (r.skippedProtected) t += ` ${r.skippedProtected} arquivo(s) de save preservado(s).`;
  if (r.backupDir) t += ' Backup do save criado.';
  return t;
}

$('btn-import-cancel').addEventListener('click', () => $('dlg-import').close());

/* ---------- pastas de save ---------- */
function openSaves(g) {
  savesTarget = g;
  $('saves-title').textContent = 'Pastas de save de ' + g.name;
  gameSaves.set(g.saveDirs, g.id);
  $('dlg-saves').showModal();
}
$('form-saves').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dirs = gameSaves.get();
  try {
    await api.setSaveDirs(savesTarget.id, dirs);
    $('dlg-saves').close();
    refresh();
  } catch (e) { toast(cleanError(e)); }
});
$('btn-saves-cancel').addEventListener('click', () => $('dlg-saves').close());

/* ---------- remover da biblioteca ---------- */
function openRemove(g) {
  removeTarget = g;
  $('remove-title').textContent = 'Remover ' + g.name;
  $('r-files').checked = false;
  $('r-zip').checked = false;
  $('dlg-remove').showModal();
}
$('form-remove').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try { await api.removeGame(removeTarget.id, $('r-files').checked, $('r-zip').checked); }
  catch (e) { toast(cleanError(e)); }
  $('dlg-remove').close();
  refresh();
});
$('btn-remove-cancel').addEventListener('click', () => $('dlg-remove').close());

/* ---------- arrastar e soltar ---------- */
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('dropzone').hidden = false; });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('dropzone').hidden = true; } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('dropzone').hidden = true;
  const f = [...e.dataTransfer.files].find((x) => /\.zip$/i.test(x.name));
  if (!f) return toast('Solte um arquivo .zip.');
  openImport(api.pathForFile(f), null, null);
});

/* ---------- pasta dos ZIPs ---------- */
async function useCloudFolder(folder) {
  $('dlg-zips').close();
  $('cloud-bar').hidden = true;
  showBusy('Preparando a pasta dos ZIPs…');
  $('busy-text').dataset.base = 'Levando os ZIPs para a nova pasta…';
  try {
    const r = await api.setZipsRoot(folder.target, $('z-move').checked);
    toast(`Pronto! Os ZIPs agora ficam em ${folder.target}. ${folder.kind === 'drive' ? 'O Google Drive' : 'O MEGA'} envia para a nuvem sozinho` + (r.moved > 0 ? ` (${r.moved} ZIP(s) copiado(s)).` : '.'), 10000);
  } catch (e) { toast(cleanError(e)); }
  hideBusy();
  refresh();
}

async function openZips() {
  const z = await api.getZipsRoot();
  $('z-current').textContent = 'Pasta atual: ' + z.zipsRoot + (z.isDefault ? ' (padrão, só neste PC)' : '');
  const box = $('z-detected');
  box.replaceChildren();
  const found = await api.detectCloud();
  for (const f of found) {
    box.append(el('div', { class: 'cloud-row' },
      el('span', { class: 'save-path' }, `${f.kind === 'drive' ? 'Usar meu Google Drive' : 'Usar meu MEGA'}`, el('small', {}, f.target)),
      el('button', { class: 'btn small primary', onclick: () => useCloudFolder(f) }, 'Usar'),
    ));
  }
  if (!found.some((f) => f.kind === 'drive')) {
    box.append(el('div', { class: 'cloud-row' },
      el('span', { class: 'save-path' }, 'Google Drive para computador não encontrado', el('small', {}, 'Instale, entre na sua conta e abra esta janela de novo.')),
      el('button', { class: 'btn small', onclick: () => api.openUrl('https://www.google.com/drive/download/') }, 'Baixar'),
    ));
  }
  $('dlg-zips').showModal();
}

/** Na primeira vez, se o Drive/MEGA existir neste PC, oferece usá-lo para os ZIPs. */
async function suggestCloud() {
  try {
    const z = await api.getZipsRoot();
    if (!z.isDefault || z.promptDismissed) return;
    const found = await api.detectCloud();
    const f = found[0];
    if (!f) return;
    $('cloud-text').textContent = `Encontrei o ${f.kind === 'drive' ? 'Google Drive' : 'MEGA'} neste PC. Quer guardar os ZIPs nele (pasta Central de Jogos › ZIPs) para ficarem na nuvem?`;
    $('btn-cloud-yes').onclick = () => useCloudFolder(f);
    $('btn-cloud-no').onclick = async () => { $('cloud-bar').hidden = true; await api.dismissCloudPrompt(); };
    $('cloud-bar').hidden = false;
  } catch { /* sem sugestão */ }
}
$('btn-zips').addEventListener('click', openZips);
$('btn-zips-cancel').addEventListener('click', () => $('dlg-zips').close());
$('btn-zips-pick').addEventListener('click', async () => {
  const dir = await api.pickDir('Escolha a pasta dos ZIPs (dentro do Google Drive)');
  if (!dir) return;
  $('dlg-zips').close();
  showBusy('Preparando a pasta dos ZIPs…');
  $('busy-text').dataset.base = 'Levando os ZIPs para a nova pasta…';
  try {
    const r = await api.setZipsRoot(dir, $('z-move').checked);
    toast(r.moved > 0 ? `Pasta trocada. ${r.moved} ZIP(s) copiado(s); o Google Drive sobe sozinho.` : 'Pasta dos ZIPs trocada.', 9000);
  } catch (e) { toast(cleanError(e)); }
  hideBusy();
  refresh();
});

/* ---------- versão e atualização do app ---------- */
function showUpdate(u) {
  const bar = $('update-bar'), text = $('update-text'), btn = $('btn-update-install');
  btn.hidden = true;
  if (u.state === 'downloading') { bar.hidden = false; text.textContent = `Baixando a versão ${u.version || 'nova'}… ${u.percent || 0}%`; }
  else if (u.state === 'ready') { bar.hidden = false; text.textContent = `A versão ${u.version} está pronta. Ela também é instalada sozinha quando você fechar o app.`; btn.hidden = false; }
  else if (u.state === 'checking') { bar.hidden = false; text.textContent = 'Procurando atualizações…'; }
  else {
    bar.hidden = true;
    if (u.state === 'none') toast('Você já está na versão mais recente.');
    if (u.state === 'dev') toast('As atualizações só funcionam no app instalado.');
    if (u.state === 'error') toast('Não consegui verificar atualizações: ' + u.message);
  }
}
api.onUpdate(showUpdate);
$('btn-version').addEventListener('click', () => api.checkUpdate().catch((e) => toast(cleanError(e))));
$('btn-update-install').addEventListener('click', () => api.installUpdate().catch((e) => toast(cleanError(e))));
(async () => {
  $('btn-version').textContent = 'v' + (await api.appVersion());
  const u = await api.getUpdate();
  if (u && (u.state === 'downloading' || u.state === 'ready')) showUpdate(u);
})();

$('btn-add').addEventListener('click', pickNew);
$('btn-add-empty').addEventListener('click', pickNew);
(async () => { await refreshAccount(); await refresh(); await suggestCloud(); })();
})();
