# Ligar a nuvem (Supabase, grátis)

> **Nota:** neste ZIP o projeto já foi criado, o SQL já foi aplicado e o arquivo `supabase.config.json` já vem preenchido com o endereço e a chave pública. Se for usar esse mesmo projeto, vá direto para o passo 5. Os passos 1 a 4 servem para recriar tudo do zero.

Você faz isso uma vez só. Leva uns 10 minutos e é tudo no navegador.

## 1. Criar o projeto
1. Entre em https://supabase.com e faça login.
2. Clique em **New project**.
   - Name: `Central de Jogos`
   - Database password: crie uma senha e guarde (o app não usa, mas o Supabase pede).
   - Region: escolha **South America (São Paulo)**, se aparecer.
   - Plano: **Free**.
3. Espere uns 2 minutos até o projeto ficar pronto.

## 2. Criar as tabelas e a pasta de saves
1. No menu da esquerda, abra **SQL Editor** e clique em **New query**.
2. Abra o arquivo `supabase/setup.sql` deste projeto, copie **tudo** e cole lá.
3. Clique em **Run**. Deve aparecer "Success".

## 3. Facilitar o cadastro (opcional)
Em **Authentication**, na parte de login por e-mail, você pode desligar **Confirm email**. Assim a conta funciona na hora. Se não desligar, tudo bem: o Supabase manda um e-mail e você confirma nele antes de entrar.

> **Sobre o link do e-mail:** o link de confirmação leva a uma página `localhost` que dá erro no navegador. Isso é normal (o Supabase não sabe o endereço de um app de computador): a conta já foi confirmada no clique. Cada link só vale uma vez, e alguns leitores de e-mail "clicam" sozinhos, por isso o segundo clique pode mostrar "link expirado". Para nunca precisar disso, desligue **Confirm email** (passo 3).

## 4. Pegar o endereço e a chave
1. Abra **Project Settings** e depois **API Keys** (ou "API").
2. Copie:
   - **Project URL** (algo como `https://abcd1234.supabase.co`)
   - a chave **publishable** (começa com `sb_publishable_`) ou, em projetos mais antigos, a **anon**.
3. **Nunca use a chave `secret` ou `service_role`.** Ela dá acesso total ao projeto. O app recusa essa chave, mas não cole em lugar nenhum.

## 5. Ligar no app
1. Abra o app e clique em **Configurar nuvem**. Cole o endereço e a chave publishable.
2. Clique em **Criar conta**, com seu e-mail e uma senha, e depois em **Entrar**.
3. Pronto: seus jogos passam a aparecer na conta, e os saves sobem sozinhos quando você fecha o jogo.

### Para não ter que colar de novo em outros PCs
No GitHub, abra o arquivo `supabase.config.json`, clique no lápis, preencha `url` e `key` e faça **Commit changes**. O próximo instalador já vem configurado. Esses dois valores são públicos por natureza (quem protege seus dados são as regras do passo 2), então não tem problema ficarem no repositório.

Esse mesmo arquivo é usado pelo fluxo **Manter Supabase ativo**, que consulta o projeto duas vezes por semana para o plano grátis não pausar.

## Onde mexer depois (painel do Supabase)
| Aba | O que tem |
|---|---|
| **Table Editor** | `games` (seus jogos) e `saves` (versões de save) |
| **Storage** | pasta `saves`, com os arquivos de save de cada jogo |
| **Authentication** | sua conta |

## Limites do plano grátis
- 1 GB de arquivos no total e 50 MB por save. O app guarda as 5 últimas versões de cada jogo e avisa se um save passar de 50 MB.
- Se o projeto pausar mesmo assim, entre no painel e clique em **Restore project**.

## Como funciona a sincronização
- **Ao abrir o jogo:** o app confere a nuvem. Se há um save mais novo e você não mexeu no deste PC, ele baixa sozinho (e faz backup do que tinha). Se os dois mudaram, o app pergunta qual usar.
- **Ao fechar o jogo:** se o save mudou, ele é enviado como uma nova versão.
- **Sem internet:** o jogo abre normalmente e o save é enviado na próxima vez.
- Se você fechar a janela do app com o jogo aberto, o app continua em segundo plano só até enviar o save.

## Depois de criar a sua conta: feche o cadastro
O endereço e a chave pública ficam dentro do app. Para ninguém mais criar contas no seu projeto (e gastar seu 1 GB grátis), desligue **Allow new users to sign up** em **Authentication**, na parte de configurações de login. Você continua entrando normalmente, e novas contas só podem ser criadas por você no painel.
