// JobLevel: istifadəçi hesabını və bütün məlumatlarını silir (GDPR: silinmə hüququ).
// Sıra: CV faylları (Storage) -> Gmail token-i Google-da ləğv -> auth istifadəçisi.
// auth.users silinəndə profiles, job_profiles, jobs, application_attempts, gmail_connections,
// oauth_states "on delete cascade" ilə avtomatik silinir.
// body: { confirm: "DELETE" }. "Verify JWT" AÇIQ qalmalıdır.
// Sirr: TOKEN_ENCRYPTION_KEY (Gmail token-ini ləğv etmək üçün; olmasa bu addım ötürülür).

import { createClient } from "npm:@supabase/supabase-js@2";
import { decryptToken } from "../_shared/tokencrypt.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: { user }, error: authError } = await admin.auth.getUser(jwt);
  if (authError || !user) return json({ error: "unauthorized" }, 401);

  const { confirm } = await req.json().catch(() => ({}));
  if (confirm !== "DELETE") return json({ error: "bad_request" }, 400);

  // 1) CV faylları: istifadəçinin qovluğundakı hər şey
  const bucket = admin.storage.from("candidate-cvs");
  for (;;) {
    const { data: files, error } = await bucket.list(user.id, { limit: 100 });
    if (error) return json({ error: "storage_error", detail: error.message }, 500);
    if (!files?.length) break;
    const { error: rmErr } = await bucket.remove(files.map((f) => `${user.id}/${f.name}`));
    if (rmErr) return json({ error: "storage_error", detail: rmErr.message }, 500);
    if (files.length < 100) break;
  }

  // 2) Gmail: token-i Google-da ləğv et
  const key = Deno.env.get("TOKEN_ENCRYPTION_KEY");
  const { data: g } = await admin.from("gmail_connections").select("refresh_token_encrypted").eq("user_id", user.id).maybeSingle();
  if (g && key) {
    try {
      const token = await decryptToken(g.refresh_token_encrypted, key);
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10000),
      });
    } catch (_) { /* ləğv alınmasa da silməyə davam edirik */ }
  }

  // 3) İstifadəçi (qalan cədvəllər cascade ilə silinir)
  const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
  if (delErr) return json({ error: "delete_failed", detail: delErr.message }, 500);
  return json({ ok: true });
});
