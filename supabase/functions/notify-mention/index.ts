// Edge Function "notify-mention": quando alguém marca pessoas com @ num comentário,
// envia um e-mail para cada pessoa marcada (pelo Resend).
// Secret: RESEND_API_KEY (o mesmo da share-review). Opcional: SITE_URL e MAIL_FROM_ADDRESS.
// SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY o Supabase já fornece sozinho.
// Pode ficar com "Verify JWT" LIGADO: só quem está logado comenta.
//
// Corpo da chamada: { commentId, userIds }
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
    const caller = createClient(url, req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "", {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    });
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: u } = await caller.auth.getUser();
    const me = u?.user;
    if (!me) return json({ error: "Sign in first" }, 401);
    const { data: isMember } = await caller.rpc("is_member");
    if (!isMember) return json({ error: "Not on the team" }, 403);

    const key = Deno.env.get("RESEND_API_KEY");
    if (!key) return json({ error: "RESEND_API_KEY secret is missing in Supabase" }, 500);
    const site = (Deno.env.get("SITE_URL") || "https://youknowwhatidid.com").replace(/\/$/, "");
    const fromAddr = Deno.env.get("MAIL_FROM_ADDRESS") || "hello@youknowwhatidid.com";

    const { commentId, userIds } = await req.json().catch(() => ({}));
    const ids = [...new Set((Array.isArray(userIds) ? userIds : []).map(String))].filter((x) => x !== me.id).slice(0, 20);
    if (!commentId || !ids.length) return json({ error: "Nobody to notify" }, 400);

    // O comentário tem que ser de quem está chamando e recente (evita reenviar e-mails depois).
    const { data: c } = await admin.from("comments").select("id,item_id,user_id,text,created_at").eq("id", commentId).maybeSingle();
    if (!c || c.user_id !== me.id) return json({ error: "Comment not found" }, 404);
    if (Date.now() - Date.parse(c.created_at) > 10 * 60 * 1000) return json({ error: "Comment is too old to notify" }, 400);

    const { data: item } = await admin.from("items").select("id,title,front,images").eq("id", c.item_id).maybeSingle();
    if (!item) return json({ error: "Work not found" }, 404);

    // Só avisa quem está no time.
    const { data: members } = await admin.from("members").select("email");
    const team = new Set((members || []).map((m) => m.email.toLowerCase()));
    const { data: profs } = await admin.from("profiles").select("id,name,email").in("id", [...ids, me.id]);
    const who = clean(profs?.find((p) => p.id === me.id)?.name || "Someone");
    const to = (profs || []).filter((p) => p.id !== me.id && p.email && team.has(p.email.toLowerCase()));
    if (!to.length) return json({ error: "Nobody to notify" }, 400);

    let img = "";
    const first = (item.images || [])[0];
    if (first) {
      const { data: s } = await admin.storage.from("screens").createSignedUrl(first, 60 * 60 * 24 * 7);
      if (s?.signedUrl) img = s.signedUrl;
    }
    const link = `${site}/#w-${encodeURIComponent(item.id)}`;
    const nms = (profs || []).map((p) => p.name).filter(Boolean).sort((a, b) => b.length - a.length);
    const re = nms.length ? new RegExp("@(" + nms.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "g") : null;
    let text = "", last = 0;
    if (re) for (const m of c.text.matchAll(re)) {
      text += esc(c.text.slice(last, m.index)) + `<b style="color:#5b6af0">${esc(m[0])}</b>`;
      last = m.index! + m[0].length;
    }
    text += esc(c.text.slice(last));
    const subject = `${who} mentioned you on ${item.title}`;
    const from = `"${who} via You Know What I Did" <${fromAddr}>`;

    const mails = to.map((p) => ({
      from,
      to: [p.email],
      subject,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:28px;color:#1b2152">
  <p style="color:#7c82a3;font-size:14px;margin:0 0 6px"><b style="color:#1b2152">${esc(who)}</b> mentioned you on</p>
  <h2 style="margin:0 0 6px;font-size:24px">${esc(item.title)}</h2>
  <p style="color:#7c82a3;margin:0 0 16px">${esc(item.front)}</p>
  <p style="background:#f3f4fb;border-radius:12px;padding:14px;margin:0 0 18px;white-space:pre-wrap;font-size:15px;line-height:1.45">${text}</p>
  ${img ? `<a href="${link}"><img src="${img}" alt="" style="width:100%;max-height:320px;object-fit:cover;object-position:top;border-radius:12px;border:1px solid #e6e8f3;display:block"></a>` : ""}
  <p style="margin:24px 0"><a href="${link}" style="background:#5b6af0;color:#fff;padding:13px 24px;border-radius:12px;text-decoration:none;font-weight:bold">View comment</a></p>
  <p style="color:#9ba0c4;font-size:12px">You can reply on the site.</p>
</div>`,
    }));

    const r = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(mails),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: out?.message || `Resend error ${r.status}` }, 502);
    return json({ sent: to.map((p) => p.email) });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
