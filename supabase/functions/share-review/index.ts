// Edge Function "share-review": o dono envia um projeto por e-mail para membros do time revisarem.
// Secret necessário: RESEND_API_KEY (Resend > API keys, permissão "Sending access").
// Opcional: SITE_URL (padrão https://youknowwhatidid.com) e MAIL_FROM_ADDRESS (padrão hello@youknowwhatidid.com).
// O remetente aparece como "<Seu nome> via You Know What I Did".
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const apikey = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, apikey, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    });
    const { data: isOwner, error: oe } = await sb.rpc("is_owner");
    if (oe || !isOwner) return json({ error: "Only the owner can share for review" }, 403);

    const key = Deno.env.get("RESEND_API_KEY");
    if (!key) return json({ error: "RESEND_API_KEY secret is missing in Supabase" }, 500);
    const site = (Deno.env.get("SITE_URL") || "https://youknowwhatidid.com").replace(/\/$/, "");
    const fromAddr = Deno.env.get("MAIL_FROM_ADDRESS") || "hello@youknowwhatidid.com";

    const { itemId, emails, all, message } = await req.json().catch(() => ({}));
    const { data: item, error: ie } = await sb.from("items").select("*").eq("id", itemId).maybeSingle();
    if (ie || !item) return json({ error: "Work not found" }, 404);

    const { data: members } = await sb.from("members").select("email,role");
    const team = (members || []).filter((m) => m.role !== "owner").map((m) => m.email.toLowerCase());
    const wanted = all ? team : (Array.isArray(emails) ? emails : []).map((e: string) => String(e).toLowerCase());
    const to = [...new Set(wanted.filter((e) => team.includes(e)))];
    if (!to.length) return json({ error: "Choose at least one team member" }, 400);

    const { data: me } = await sb.auth.getUser();
    const { data: prof } = me?.user ? await sb.from("profiles").select("name").eq("id", me.user.id).maybeSingle() : { data: null };
    const who = prof?.name || "The designer";
    const from = `${who.replace(/[<>"\r\n]/g, "")} via You Know What I Did <${fromAddr}>`;

    let img = "";
    const first = (item.images || [])[0];
    if (first) {
      const { data: s } = await sb.storage.from("screens").createSignedUrl(first, 60 * 60 * 24 * 7);
      if (s?.signedUrl) img = s.signedUrl;
    }
    const link = `${site}/#w-${encodeURIComponent(item.id)}`;
    const n = (item.images || []).length;
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:28px;color:#1b2152">
  <p style="color:#7c82a3;font-size:14px;margin:0 0 6px"><b style="color:#1b2152">${esc(who)}</b> is asking you to review</p>
  <h2 style="margin:0 0 6px;font-size:24px">${esc(item.title)}</h2>
  <p style="color:#7c82a3;margin:0 0 16px">${esc(item.front)}${n ? ` · ${n} screen${n > 1 ? "s" : ""}` : ""}</p>
  ${message ? `<p style="background:#f3f4fb;border-radius:12px;padding:14px;margin:0 0 18px;white-space:pre-wrap">${esc(message)}</p>` : ""}
  ${img ? `<a href="${link}"><img src="${img}" alt="" style="width:100%;max-height:320px;object-fit:cover;object-position:top;border-radius:12px;border:1px solid #e6e8f3;display:block"></a>` : ""}
  <p style="margin:24px 0"><a href="${link}" style="background:#5b6af0;color:#fff;padding:13px 24px;border-radius:12px;text-decoration:none;font-weight:bold">Review now</a></p>
  <p style="color:#9ba0c4;font-size:12px">You can approve, request changes, like and comment on the site.</p>
</div>`;
    const subject = `${who} is asking you to review: ${item.title}`;
    const r = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(to.map((t) => ({ from, to: [t], subject, html }))),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: out?.message || `Resend error ${r.status}` }, 502);
    return json({ sent: to });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
