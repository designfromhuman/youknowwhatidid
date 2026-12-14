// Edge Function "change-email": troca o e-mail de quem está logado, com confirmação por código.
//  1) { action: "start", email }  -> manda um código de 6 dígitos para o e-mail novo (vale 15 min)
//  2) { action: "confirm", code } -> confere o código e troca o e-mail no login, na lista do time e no perfil
// Precisa da tabela public.email_changes (ver supabase/schema.sql).
// Secret: RESEND_API_KEY (o mesmo das outras funções). Opcional: MAIL_FROM_ADDRESS.
// Pode ficar com "Verify JWT" LIGADO: só quem está logado usa.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const sha = async (t: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const caller = createClient(url, req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "", {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    });
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: u } = await caller.auth.getUser();
    const me = u?.user;
    if (!me?.email) return json({ error: "Sign in first" }, 401);
    const oldEmail = me.email.toLowerCase();

    const body = await req.json().catch(() => ({}));

    if (body.action === "start") {
      const email = String(body.email || "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Enter a valid email" }, 400);
      if (email === oldEmail) return json({ error: "That is already your email" }, 400);
      const [{ data: ms }, { data: ps }] = await Promise.all([
        admin.from("members").select("email"),
        admin.from("profiles").select("email"),
      ]);
      const used = [...(ms || []), ...(ps || [])].some((r) => String(r.email || "").toLowerCase() === email);
      if (used) return json({ error: "This email is already in use" }, 409);

      const key = Deno.env.get("RESEND_API_KEY");
      if (!key) return json({ error: "RESEND_API_KEY secret is missing in Supabase" }, 500);
      const fromAddr = Deno.env.get("MAIL_FROM_ADDRESS") || "hello@youknowwhatidid.com";

      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
      const { error: se } = await admin.from("email_changes").upsert({
        user_id: me.id,
        new_email: email,
        code_hash: await sha(me.id + ":" + code),
        expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        tries: 0,
      });
      if (se) return json({ error: se.message }, 500);

      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `"You Know What I Did" <${fromAddr}>`,
          to: [email],
          subject: `${code} is your code to confirm your new email`,
          html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:28px;color:#1b2152">
  <p style="color:#7c82a3;font-size:14px;margin:0 0 6px">Confirm your new email</p>
  <h2 style="margin:0 0 6px;font-size:24px">You Know What I Did</h2>
  <p style="color:#7c82a3;margin:0 0 16px">Type this code on the site to use ${email} from now on:</p>
  <p style="font-size:34px;font-weight:bold;letter-spacing:8px;background:#f3f4fb;border-radius:12px;padding:16px;text-align:center;margin:0 0 18px">${code}</p>
  <p style="color:#9ba0c4;font-size:12px">The code expires in 15 minutes. If you didn't ask for this, you can ignore this email.</p>
</div>`,
        }),
      });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) return json({ error: out?.message || `Resend error ${r.status}` }, 502);
      return json({ sent: email });
    }

    if (body.action === "confirm") {
      const code = String(body.code || "").replace(/\D/g, "");
      const { data: row } = await admin.from("email_changes").select("*").eq("user_id", me.id).maybeSingle();
      if (!row) return json({ error: "Ask for a new code" }, 400);
      if (Date.parse(row.expires_at) < Date.now()) return json({ error: "The code expired. Ask for a new one" }, 400);
      if (row.tries >= 5) return json({ error: "Too many tries. Ask for a new code" }, 429);
      if ((await sha(me.id + ":" + code)) !== row.code_hash) {
        await admin.from("email_changes").update({ tries: row.tries + 1 }).eq("user_id", me.id);
        return json({ error: "Wrong code" }, 400);
      }
      const email = row.new_email;
      const { error: ue } = await admin.auth.admin.updateUserById(me.id, { email, email_confirm: true });
      if (ue) return json({ error: ue.message }, 500);
      // Mantém o acesso: a lista do time e o perfil usam o e-mail.
      const { data: ms } = await admin.from("members").select("email");
      const mine = (ms || []).find((r) => r.email.toLowerCase() === oldEmail);
      if (mine) await admin.from("members").update({ email }).eq("email", mine.email);
      await admin.from("profiles").update({ email }).eq("id", me.id);
      await admin.from("email_changes").delete().eq("user_id", me.id);
      return json({ email });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
