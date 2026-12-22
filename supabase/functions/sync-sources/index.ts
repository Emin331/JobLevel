// JobLevel: mənbələrin sinxronizasiyası və admin əməliyyatları.
//   1) Cron (hər 5 dəq, "x-cron-secret"): vaxtı çatmış BİR mənbəni yeniləyir (server yüklənməsin).
//   2) Admin paneli (JWT + is_admin): sync, probe, add, approve, enable, disable, manual, delete
// Deploy:  supabase functions deploy sync-sources --no-verify-jwt   (icazə aşağıda yoxlanır)
import { createClient } from "npm:@supabase/supabase-js@2";
import { ADAPTER_IDS, probe, safeUrl, syncSource } from "../_shared/engine.js";
import { continentOf, countryInfo } from "../_shared/matching.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  // deno-lint-ignore no-explicit-any
  const db: any = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  // deno-lint-ignore no-explicit-any
  const body: any = await req.json().catch(() => ({}));
  const cron = safeEqual(req.headers.get("x-cron-secret") ?? "", Deno.env.get("CRON_SECRET") ?? "");
  if (!cron) {
    const { data: { user } } = await db.auth.getUser((req.headers.get("Authorization") ?? "").replace("Bearer ", ""));
    if (!user) return json({ error: "unauthorized" }, 401);
    const { data: adm } = await db.from("app_admins").select("user_id").eq("user_id", user.id).maybeSingle();
    if (!adm) return json({ error: "forbidden" }, 403);
  }
  const role = async () => {
    const { data } = await db.from("job_profiles").select("target_role").not("target_role", "is", null).order("updated_at", { ascending: false }).limit(1).maybeSingle();
    return String(data?.target_role ?? "");
  };

  if (!body.action) {
    if (!cron) return json({ error: "no_action" }, 400);
    const { data, error } = await db.rpc("claim_due_source");
    if (error) return json({ error: error.message }, 500);
    if (!data?.length) return json({ idle: true });
    return json(await syncSource(db, data[0], { role: await role() }));
  }

  if (body.action === "add") {
    const u = safeUrl(/^https?:\/\//i.test(body.url ?? "") ? body.url : "https://" + (body.url ?? ""));
    if (!u) return json({ error: "bad_url" }, 400);
    const countries = [...new Set((body.countries ?? []).map((c: string) => String(c).toUpperCase()))].filter((c) => countryInfo(c)) as string[];
    const domain = u.hostname.replace(/^www\./, "");
    const p = await probe(u.origin + "/");
    const row = {
      domain, name: String(body.name || domain).slice(0, 100), url: u.origin, countries, continents: [...new Set(countries.map((c) => continentOf(c)))],
      status: p.status, verified: p.verified, feed_type: p.feed_type ?? null, adapter: p.adapter ?? null, feed_url: p.feed_url ?? null, note: p.note, discovered: true, last_checked_at: new Date().toISOString(),
    };
    const { data, error } = await db.from("job_sources").insert(row).select("*").single();
    if (error) return json({ error: error.code === "23505" ? "exists" : error.message }, 400);
    return json({ source: data, probe: p });
  }

  const { data: s } = await db.from("job_sources").select("*").eq("id", Number(body.id)).maybeSingle();
  if (!s) return json({ error: "not_found" }, 404);
  const set = async (patch: Record<string, unknown>) => {
    const { data, error } = await db.from("job_sources").update(patch).eq("id", s.id).select("*").single();
    return error ? json({ error: error.message }, 400) : json({ source: data });
  };
  switch (body.action) {
    case "sync":
      if (!s.enabled) return json({ error: "not_enabled" }, 400);
      return json(await syncSource(db, s, { role: await role() }));
    case "probe": {
      const p = await probe(s.url + (s.domain.includes("/") ? "" : "/"), { feedUrl: s.adapter === "rss" ? s.feed_url?.replace("{q}", "developer") : null });
      const patch: Record<string, unknown> = { last_checked_at: new Date().toISOString() };
      // İşləyən avtomatik mənbəyə toxunmuruq: onun sağlamlığını sinxronizasiya göstərir
      if (!s.enabled && s.status !== "automatic") Object.assign(patch, { status: p.status, verified: p.verified, note: p.note, ...(p.feed_url && !s.feed_url ? { feed_url: p.feed_url, feed_type: p.feed_type, adapter: p.adapter } : {}) });
      const { data } = await db.from("job_sources").update(patch).eq("id", s.id).select("*").single();
      return json({ source: data, probe: p });
    }
    case "approve":     // admin nümunələrə baxıb təsdiqləyir
      if (!s.feed_url || !ADAPTER_IDS.includes(s.adapter)) return json({ error: "no_feed" }, 400);
      return await set({ status: "automatic", verified: true, enabled: true, next_sync_at: new Date().toISOString() });
    case "enable":
      if (s.status !== "automatic" || !s.verified || !s.feed_url || !s.adapter) return json({ error: "no_feed" }, 400);
      return await set({ enabled: true, fail_count: 0, next_sync_at: new Date().toISOString() });
    case "disable": return await set({ enabled: false });
    case "manual": return await set({ enabled: false, status: "manual" });
    default: return json({ error: "unknown_action" }, 400);
  }
});
