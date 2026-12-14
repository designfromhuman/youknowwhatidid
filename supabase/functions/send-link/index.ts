// Edge Function "send-link": envia o e-mail de login (e o de convite) pelo Resend,
// com o nome e o e-mail do dono do painel no remetente e no assunto, lidos do banco.
// Assim, se o dono mudar, o e-mail muda junto.
//
// Publicar com "Verify JWT" DESLIGADO: quem ainda não entrou no site também precisa chamar.
// Secrets: RESEND_API_KEY (o mesmo da share-review). Opcional: SITE_URL e MAIL_FROM_ADDRESS.
// SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY o Supabase já fornece sozinho.
//
// Corpo da chamada: { email, redirectTo, invite? }
//  - invite: true  -> só o dono pode chamar; é o e-mail de convite.
//  - invite: false -> login normal; só e-mails que estão no time recebem.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (t: unknown) =>
  String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const clean = (t: string) => t.replace(/[<>"\r\n]/g, "").trim();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const key = Deno.env.get("RESEND_API_KEY");
    if (!key) return json({ error: "RESEND_API_KEY secret is missing in Supabase" }, 500);
    const site = (Deno.env.get("SITE_URL") || "https://youknowwhatidid.com").replace(/\/$/, "");
    const fromAddr = Deno.env.get("MAIL_FROM_ADDRESS") || "hello@youknowwhatidid.com";

    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const invite = body.invite === true;
    const redirectTo = typeof body.redirectTo === "string" && body.redirectTo ? body.redirectTo : site;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Enter a valid email" }, 400);

    // Convite: só o dono pode mandar.
    if (invite) {
      const caller = createClient(url, req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "", {
        global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
      });
      const { data: isOwner, error: oe } = await caller.rpc("is_owner");
      if (oe || !isOwner) return json({ error: "Only the owner can send invites" }, 403);
    }

    // Só quem está no time recebe link.
    const { data: members } = await admin.from("members").select("email,role,invited_at").order("invited_at");
    const list = members || [];
    const member = list.find((m) => m.email.toLowerCase() === email);
    if (!member) return json({ error: "not_invited" }, 403);

    // Dono atual do painel (nome + e-mail), lido do banco.
    const ownerRow = list.find((m) => m.role === "owner");
    const ownerEmail = ownerRow?.email.toLowerCase() || "";
    const { data: ownerProf } = ownerEmail
      ? await admin.from("profiles").select("name").eq("email", ownerEmail).maybeSingle()
      : { data: null };
    const ownerName = clean(ownerProf?.name || "");
    // Se o nome do perfil já tiver o e-mail (ex.: "Rian Dutra (eu@…)"), não repete.
    const ownerLabel = ownerName && ownerEmail && !ownerName.toLowerCase().includes(ownerEmail)
      ? `${ownerName} (${ownerEmail})`
      : ownerName || ownerEmail || "You Know What I Did";
    const isOwnerSelf = member.role === "owner";

    // Cria a conta se ainda não existir e gera o link de login.
    const { error: ce } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: invite ? { invited_by: ownerName || ownerEmail } : {},
    });
    if (ce && !/already|registered|exists/i.test(ce.message)) return json({ error: ce.message }, 500);
    const { data: gl, error: ge } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email,
      options: { redirectTo },
    });
    // O link NÃO faz login sozinho: abre o site, que mostra um botão "Sign in".
    // Assim robôs de segurança de e-mail (que abrem todos os links) não gastam o link nem contam como login.
    const tok = gl?.properties?.hashed_token;
    if (ge || !tok) return json({ error: ge?.message || "Could not create the sign-in link" }, 500);
    const link = `${redirectTo.split("#")[0]}#signin=${encodeURIComponent(tok)}&e=${encodeURIComponent(email)}`;

    // Nome de quem recebe (se já escolheu um).
    const { data: prof } = await admin.from("profiles").select("name").eq("email", email).maybeSingle();
    const name = clean(prof?.name || "");

    const from = isOwnerSelf
      ? `"You Know What I Did" <${fromAddr}>`
      : `"${clean(ownerLabel)} via You Know What I Did" <${fromAddr}>`;
    const subject = isOwnerSelf
      ? "Your sign-in link to You Know What I Did"
      : invite
        ? `${ownerLabel} invited you to You Know What I Did`
        : `${ownerLabel} sent you a sign-in link to You Know What I Did`;
    const lead = invite
      ? `<b style="color:#1b2152">${esc(ownerLabel)}</b> invited you to see their design work`
      : isOwnerSelf || !name
        ? "Here is your sign-in link"
        : `Hi <b style="color:#1b2152">${esc(name)}</b>, here is your sign-in link`;

    const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:28px;color:#1b2152">
  <p style="color:#7c82a3;font-size:14px;margin:0 0 6px">${lead}</p>
  <h2 style="margin:0 0 6px;font-size:24px">You Know What I Did</h2>
  <p style="color:#7c82a3;margin:0 0 16px">Sign in as ${esc(email)}</p>
  <p style="margin:24px 0"><a href="${esc(link)}" style="background:#5b6af0;color:#fff;padding:13px 24px;border-radius:12px;text-decoration:none;font-weight:bold">Sign in</a></p>
  <p style="color:#9ba0c4;font-size:12px">${invite ? "You can like, comment and approve each project. " : ""}This link works once and expires soon. If you didn't ask for it, you can ignore this email.</p>
</div>`;

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [email], subject, html }),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: out?.message || `Resend error ${r.status}` }, 502);
    return json({ sent: email });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
