# Central de Jogos

Biblioteca de jogos para PC: você importa ZIPs, o app extrai, mantém a biblioteca, abre os jogos e atualiza versões novas mexendo só no que mudou, sem tocar nos saves.

**Fase atual: 3.** Instala/desinstala jogos a partir de ZIPs (com cópia local do ZIP) e sincroniza os saves com o Supabase (grátis), como a Steam: confere ao abrir o jogo e envia ao fechar. Para ligar a nuvem, siga o **SUPABASE-PASSO-A-PASSO.md** (saves) e o **GUIA-GOOGLE-DRIVE.md** (ZIPs).

> Sem programar? Siga o guia **COMO-ATUALIZAR.md**: o GitHub gera o instalador sozinho.

## Como rodar (Windows)

1. Instale o Node.js 20 ou mais novo: https://nodejs.org
2. Na pasta do projeto:
   ```
   npm install
   npm start
   ```
3. Para gerar o instalador: `npm run dist` (saída na pasta `release/`).
4. Para testar a lógica de ZIP sem abrir o app: `npm test` (precisa do comando `zip`; no Windows use o Git Bash ou WSL).

## O que já funciona

- Arrastar um ZIP na janela (ou botão "Adicionar jogo") para instalar.
- Detecta a pasta-raiz do ZIP e sugere o executável (ignora desinstaladores e crash handlers).
- Atualização incremental: compara tamanho e CRC32 de cada arquivo do ZIP com o manifesto instalado.
  Extrai só o que é novo ou mudou, remove o que saiu da versão nova e repara arquivos apagados.
- Pastas de save: informadas por jogo (aceita `%APPDATA%` etc.).
  Se a pasta de save ficar dentro da pasta do jogo, ela é protegida nas atualizações.
  Antes de atualizar, o app copia os saves para um backup (guarda os 5 mais recentes).
- Remover um jogo nunca apaga saves nem backups.
- Instalar e desinstalar: o ZIP é copiado para a **pasta dos ZIPs** (padrão `Documentos\Central de Jogos\ZIPs`; troque no botão do topo para uma pasta do Google Drive, assim os ZIPs ficam na nuvem). Desinstalar apaga só os arquivos do jogo (saves ficam) e "Instalar" reinstala a partir da cópia.
- Conta (Supabase): login por e-mail e senha. Os jogos da conta aparecem em qualquer PC como "Só na nuvem" até você instalar com o ZIP.
- Sincronização de saves: ao abrir, baixa o save mais novo da nuvem (pergunta se os dois lados mudaram); ao fechar, envia a nova versão. Guarda as 5 últimas versões por jogo.
- O app acha sozinho o Google Drive (e o MEGA) neste PC e oferece guardar os ZIPs lá com um clique (botão "Usar meu Google Drive").
- Vários saves por jogo: pastas e arquivos soltos, configuráveis a qualquer momento em **Pastas de save** (lista com Adicionar pasta, Adicionar arquivo, Abrir e Remover). Tudo é enviado junto, e outro PC liga as pastas pelo nome.
- Atualização automática pelo GitHub Releases (repositório público): aviso no topo e instalação ao fechar.
- Detecta que o jogo fechou vigiando todos os processos dentro da pasta do jogo (funciona com launchers que abrem outro programa).
- Proteção contra ZIP malicioso que tente gravar fora da pasta do jogo.

## Onde ficam os dados

| O quê | Onde |
|---|---|
| Jogos instalados | `Documentos\Central de Jogos\Jogos\<nome>` |
| Biblioteca | `%APPDATA%\central-de-jogos\biblioteca.json` |
| Backups de save | `%APPDATA%\central-de-jogos\backups-saves\<id-do-jogo>\` |
| Cópias dos ZIPs | pasta dos ZIPs (padrão `Documentos\Central de Jogos\ZIPs`), um arquivo `<id-do-jogo>.zip` por jogo |
| Login (criptografado) | `%APPDATA%\central-de-jogos\sessao.bin` |

## Estrutura

```
src/main/installer.ts   núcleo: lê o ZIP, calcula o plano de atualização, extrai
src/main/importer.ts    instala/atualiza um jogo (backup de save + manifesto)
src/main/saves.ts       pastas de save (caminhos portáteis), proteção e backup
src/main/uninstall.ts   desinstala preservando as pastas de save
src/main/zips.ts        pasta dos ZIPs (achar, mover para a pasta do Drive) e configurações
src/main/savesync.ts    empacota/desempacota saves e decide baixar, enviar ou perguntar
src/main/cloud.ts       Supabase: login, jogos, saves
src/main/watcher.ts     espera o jogo fechar (vigia os processos)
supabase/setup.sql      tabelas e pasta de saves (colar no SQL Editor)
src/main/library.ts     biblioteca em JSON (escrita atômica)
src/main/main.ts        janela e comandos (IPC)
src/main/preload.ts     ponte segura entre a interface e o app
src/renderer/           interface (HTML, CSS, JS)
test/installer.test.js  teste: instalar, atualizar, desinstalar, preservar save, ZIP slip
test/sync.test.js       teste: sincronização entre dois PCs, conflitos e vigia de processos
test/zips.test.js       teste: pasta dos ZIPs (achar e mover)
test/multisave.test.js  teste: vários saves (pastas e arquivos) e ligação entre PCs
test/cloud.test.js      teste: a nuvem liga no Node 20 (o do Electron)
test/smoke/             abre o app de verdade (Electron): tela, botões, importar, desinstalar, reinstalar (`npm run smoke`)
```

## Próximos passos

- Capas automáticas, banco de caminhos de save (Ludusavi), tempo de jogo.
- Assinar o instalador e atualização automática do app.
