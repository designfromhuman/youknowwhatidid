# You Know What I Did — como está montado

Site: https://youknowwhatidid.com (também www. e youknowwhatidid.rian-83b.workers.dev)

## Peças
- **Código:** GitHub `designfromhuman/youknowwhatidid` (branch `main`). Site estático: `index.html` + `config.js`. Cada push publica sozinho na Cloudflare.
- **Hospedagem:** Cloudflare Workers (static assets), projeto `youknowwhatidid`, config em `wrangler.jsonc` + `.assetsignore`.
- **Domínio:** comprado na GoDaddy; nameservers apontados para a Cloudflare (brett / ines.ns.cloudflare.com).
- **Banco, login, imagens:** Supabase, projeto "You Know What I Did" (ref `jlzfpjrkmzqhdirkbtrh`, us-east-1, plano Free). Esquema em `supabase/schema.sql`. Dono do painel (login do site): eu@riandutra.com. As contas de serviço (Supabase, GitHub, Cloudflare, Resend) seguem no rian@designfromhuman.com.
- **Importar do Figma:** Edge Function `figma-import` (código em `supabase/functions/figma-import/index.ts`, publicada pelo painel do Supabase). Usa o secret `FIGMA_TOKEN` (token pessoal do Figma, escopo `file_content:read`). Quando o token expirar, gere outro no Figma e troque o secret.
- **Mantém ativo:** GitHub Actions `.github/workflows/keepalive.yml` chama `rpc/ping` a cada 2 dias.

## Funcionalidades
Login por link de e-mail; só quem está na lista "Team & invites" acessa. Trabalhos com telas em carrossel (nome, descrição e link do Figma por tela), destaque, 👍/👎, comentários com fixar, revisão (Approve / Request changes / Reject), registro de quem viu e quando, filtro por período e por frente.

## Pendências / ideias
- E-mails de login saem pelo Resend (SMTP) como hello@youknowwhatidid.com; o convite em "Team & invites" já envia o link.
- Projeto Supabase `mentoria-homologacao` (Ângulo R) foi pausado para liberar a vaga gratuita; ao reativá-lo, ele volta a contar no limite de 2.
