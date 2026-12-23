# Guia sem comandos: guardar, gerar o instalador e atualizar

Tudo por cliques, sem digitar comandos.

## Jeito recomendado: GitHub Desktop

### Primeira vez
1. Instale o **GitHub Desktop** (https://desktop.github.com) e entre com a sua conta.
2. **File → Clone repository**, escolha o repositório **Central** e uma pasta no PC.
3. Abra essa pasta. Se tiver arquivos antigos, apague tudo **menos a pasta oculta `.git`** (ela liga a pasta ao GitHub).
4. Extraia o `central-de-jogos.zip` e copie o **conteúdo** dele para essa pasta (não a pasta de fora). Inclua a pasta `.github`: é ela que gera o instalador.
5. No GitHub Desktop, escreva uma frase curta em **Summary** (por exemplo "Fase 3"), clique em **Commit to main** e depois em **Push origin**.
6. Aba **Actions** do repositório no site do GitHub: espere o ícone ficar verde (uns 5 minutos).
7. Na página inicial do repositório, em **Releases**, baixe o `Central-de-Jogos-Setup.exe` e instale.

**Aviso do Windows:** como o app não tem assinatura paga, pode aparecer "O Windows protegeu seu computador". Clique em **Mais informações** e depois em **Executar assim mesmo**.

### Para atualizar
1. Peça a mudança ao Claude. Ele entrega um novo ZIP.
2. Na pasta do repositório, apague tudo **menos `.git`** e cole o conteúdo do ZIP novo. Assim os arquivos removidos também somem do GitHub.
3. No GitHub Desktop: Summary, **Commit to main**, **Push origin**. Em uns 5 minutos sai uma nova versão em **Releases**. Instale por cima: sua biblioteca e seus saves não são apagados.

## Atualização automática do app (a partir da versão 0.3)

Depois que a versão 0.3 estiver instalada, o app **procura sozinho versões novas** ao abrir (e a cada 4 horas), baixa em segundo plano e avisa no topo da janela. Clique em **Reiniciar e atualizar**, ou apenas feche o app: a atualização é instalada ao fechar. Para forçar a procura, clique no número da versão (por exemplo `v0.3.12`), no topo.

Cada envio ao GitHub que fica verde em **Actions** vira uma versão nova, numerada sozinha.

**Requisito: o repositório precisa ser público.** O app consulta as versões no GitHub sem senha, e isso só funciona em repositório público (Settings › General › Danger Zone › Change visibility › Make public).
- O que fica visível: o código do app e o endereço/chave **pública** do Supabase. Não há senhas nem chaves secretas no projeto, e os jogos, ZIPs e saves não vão para o GitHub.
- Depois de criar sua conta no app, desligue o cadastro de novas contas no Supabase (veja o fim do SUPABASE-PASSO-A-PASSO.md).
- Se preferir manter privado, o app não consegue se atualizar sozinho: continue baixando o instalador em Releases.

## Alternativa: pelo navegador
No repositório, **Add file → Upload files**, arraste o conteúdo do ZIP e clique em **Commit changes**. Arquivos que foram removidos numa atualização continuam lá até você excluí-los à mão.

## Ligar as nuvens
- **Saves (Supabase):** **SUPABASE-PASSO-A-PASSO.md**
- **ZIPs (Google Drive):** **GUIA-GOOGLE-DRIVE.md**

## Para recuperar algo
- **Instalador antigo:** a aba Releases guarda todas as versões geradas.
- **Código antigo:** no GitHub Desktop, aba **History**; clique com o botão direito num envio antigo e escolha **Revert**.
- **PC resetado:** baixe o instalador na aba Releases, de qualquer computador.

Os jogos e os saves não vão para o GitHub: os saves ficam no Supabase e os ZIPs no seu Google Drive.
