# You know what I did

Painel para mostrar ao supervisor (e ao time) os trabalhos de design: telas em carrossel, 👍/👎, comentários, revisão (aprovado / pedir ajustes / reprovado), quem viu e quando, e convites por e-mail.

Site estático (HTML + JS, sem build) na **Cloudflare Pages**, com banco, login e imagens no **Supabase** (plano gratuito). Custo: só o domínio.

## Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | O site inteiro |
| `config.js` | Endereço e chave pública do seu Supabase (você preenche) |
| `supabase/schema.sql` | Cria tabelas, regras de acesso, armazenamento de imagens e os projetos atuais |
| `.github/workflows/keepalive.yml` | Consulta o banco a cada 2 dias para o Supabase não pausar |

---

## 1. Supabase (banco, login, imagens)

1. Em [supabase.com](https://supabase.com), crie um projeto (região: **South America (São Paulo)**). Guarde a senha do banco.
2. Abra `supabase/schema.sql`, troque `SEU_EMAIL@exemplo.com` pelo **seu e-mail** (é ele que vira dono do painel).
3. No Supabase: **SQL Editor → New query**, cole o arquivo inteiro e clique **Run**.
4. **Project Settings → API**: copie **Project URL** e a chave **anon public** para o `config.js`.
5. **Authentication → URL Configuration**:
   - **Site URL**: `https://youknowwhatidid.com`
   - **Redirect URLs**: adicione `https://youknowwhatidid.com/**` e o endereço `.pages.dev` que a Cloudflare vai te dar (passo 3), também com `/**` no final.

## 2. GitHub

1. Os arquivos já estão no repositório `designfromhuman/youknowwhatidid`. Para editar o `config.js`, abra-o no site do GitHub, clique no lápis, cole os valores e **Commit changes**.
2. **Settings → Secrets and variables → Actions → New repository secret**, crie:
   - `SUPABASE_URL` = Project URL
   - `SUPABASE_ANON_KEY` = anon public key
3. Aba **Actions → Keep Supabase awake → Run workflow** para testar (deve ficar verde).

## 3. Cloudflare Pages (hospedagem)

1. Em [dash.cloudflare.com](https://dash.cloudflare.com): **Workers & Pages → Create → Pages → Connect to Git** e escolha o repositório.
2. Configuração de build: **Framework preset: None**, **Build command:** (vazio), **Build output directory:** `/`.
3. **Save and Deploy**. Você ganha um endereço `algo.pages.dev` — teste o login por ele (e coloque esse endereço nas Redirect URLs do Supabase).

A cada alteração no GitHub, a Cloudflare publica sozinha.

## 4. Domínio youknowwhatidid.com

1. Na Cloudflare, no projeto do Pages: **Custom domains → Set up a domain → `youknowwhatidid.com`**.
2. Siga as instruções da tela. O mais simples é passar o domínio para a Cloudflare (ela mostra 2 *nameservers*; troque-os onde você comprou o domínio). Leva de minutos a algumas horas.

## 5. Primeiro acesso e convites

1. Abra o site, entre com **seu e-mail** (o mesmo do `schema.sql`) e clique no link que chega.
2. No menu lateral: **Team & invites** → digite o e-mail do supervisor → **Invite** → copie a mensagem e mande para ele.
3. Ele abre o site, digita o e-mail, clica no link e escolhe o nome. Pronto.

## Bom saber

- **Imagens**: são privadas — só quem está no time vê.
- **E-mails de login**: o envio padrão do Supabase tem limite baixo por hora. Para 2–10 pessoas é suficiente; se precisar de mais, configure um SMTP próprio em **Authentication → Emails**.
- **Pausa**: se o Supabase pausar mesmo assim, nada se perde — reative no painel do Supabase.
- As telas que estavam no painel do claude.ai não são migradas automaticamente: cole de novo pelo **Edit**.
