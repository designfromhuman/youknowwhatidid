// Edge Function "figma-import": recebe links de frames do Figma, exporta cada um como PNG
// e salva no Storage (bucket "screens"). Só o dono do painel pode usar.
// Secret necessário: FIGMA_TOKEN (Figma > Settings > Security > Personal access tokens, leitura).
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// https://www.figma.com/design/KEY/Nome?node-id=12-34  ->  { key, node: "12:34" }
function parse(u: string) {
  try {
    const url = new URL(String(u).trim());
    if (!/(^|\.)figma\.com$/.test(url.hostname)) return null;
    const p = url.pathname.split("/").filter(Boolean);
    const i = p.findIndex((x) => x === "design" || x === "file" || x === "proto");
    if (i < 0 || !p[i + 1]) return null;
    let key = p[i + 1];
    const b = p.indexOf("branch");
    if (b >= 0 && p[b + 1]) key = p[b + 1];
    const node = url.searchParams.get("node-id");
    if (!node) return null;
    return { key, node: node.replace(/-/g, ":"), url: url.toString() };
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const apikey = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
    const userClient = createClient(SUPABASE_URL, apikey, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    });
    const { data: isOwner, error: oe } = await userClient.rpc("is_owner");
    if (oe || !isOwner) return json({ error: "Only the owner can import from Figma" }, 403);

    const token = Deno.env.get("FIGMA_TOKEN");
    if (!token) return json({ error: "FIGMA_TOKEN secret is missing in Supabase" }, 500);

    const body = await req.json().catch(() => ({}));
    const links: string[] = (Array.isArray(body.urls) ? body.urls : []).slice(0, 20);
    const list = links.map(parse);

    // Pede as imagens ao Figma, agrupando por arquivo
    const byKey = new Map<string, string[]>();
    for (const x of list) if (x) byKey.set(x.key, [...(byKey.get(x.key) || []), x.node]);
    const imgs = new Map<string, string>();
    const errs = new Map<string, string>();
    const names = new Map<string, string>();
    for (const [key, ids] of byKey) {
      // Nome de cada frame (como está no Figma), para já preencher o nome da tela
      const nr = await fetch(
        `https://api.figma.com/v1/files/${key}/nodes?ids=${encodeURIComponent([...new Set(ids)].join(","))}&depth=1`,
        { headers: { "X-Figma-Token": token } },
      );
      const nj = await nr.json().catch(() => ({}));
      if (nr.ok) for (const id of ids) {
        const nm = nj.nodes?.[id]?.document?.name;
        if (typeof nm === "string" && nm.trim()) names.set(key + id, nm.trim());
      }

      const r = await fetch(
        `https://api.figma.com/v1/images/${key}?ids=${encodeURIComponent([...new Set(ids)].join(","))}&format=png&scale=1`,
        { headers: { "X-Figma-Token": token } },
      );
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.err) {
        for (const id of ids) errs.set(key + id, j.err || j.message || `Figma error ${r.status}`);
        continue;
      }
      for (const id of ids) {
        const u = j.images?.[id];
        if (u) imgs.set(key + id, u);
        else errs.set(key + id, "Frame not found or empty");
      }
    }

    // Baixa cada PNG e guarda no Storage (com o login do dono, que tem permissão de upload)
    const results = [];
    for (let n = 0; n < list.length; n++) {
      const x = list[n];
      if (!x) { results.push({ url: links[n], ok: false, error: "Not a Figma frame link (needs ?node-id=)" }); continue; }
      const src = imgs.get(x.key + x.node);
      if (!src) { results.push({ url: x.url, ok: false, error: errs.get(x.key + x.node) || "No image" }); continue; }
      const im = await fetch(src);
      if (!im.ok) { results.push({ url: x.url, ok: false, error: "Download from Figma failed" }); continue; }
      const path = crypto.randomUUID() + ".png";
      const up = await userClient.storage.from("screens").upload(path, await im.arrayBuffer(), { contentType: "image/png" });
      if (up.error) { results.push({ url: x.url, ok: false, error: up.error.message }); continue; }
      results.push({ url: x.url, ok: true, path, name: names.get(x.key + x.node) || "" });
    }
    return json({ results });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
