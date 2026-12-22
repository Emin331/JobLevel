// JobLevel: Gmail hesabını qoşmaq / ayırmaq. Paneldəki "Gmail-i qoş" düyməsi bunu çağırır.
// body: { action: "start" }      -> { url }  (Google icazə səhifəsi)
//       { action: "disconnect" } -> { ok }   (token Google-da ləğv olunur və silinir)
//
// Sirrlər: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, TOKEN_ENCRYPTION_KEY
// "Verify JWT" AÇIQ qalmalıdır.

import { createClient } from "npm:@supabase/supabase-js@2";
import { decryptToken } from "../_shared/tokencrypt.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
// gmail.send: yalnız göndərmə icazəsi. Poçt qutusunu oxumuruq.
export const SCOPES = "openid email https://www.googleapis.com/auth/gmail.send";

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

  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  if (!clientId || !Deno.env.get("GOOGLE_CLIENT_SECRET") || !Deno.env.get("TOKEN_ENCRYPTION_KEY")) {
    return json({ error: "gmail_not_configured" }, 500);
  }
  const { action } = await req.json().catch(() => ({}));

  if (action === "start") {
    // Köhnə state-ləri təmizlə, yenisini yaz (CSRF qorunması: callback yalnız bu state ilə işləyir)
    await admin.from("oauth_states").delete().lt("created_at", new Date(Date.now() - 600_000).toISOString());
    const state = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
    const { error } = await admin.from("oauth_states").insert({ state, user_id: user.id });
    if (error) return json({ error: "db_error", detail: error.message }, 500);
    const qs = new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${Deno.env.get("SUPABASE_URL")}/functions/v1/gmail-callback`,
      response_type: "code",
      scope: SCOPES,
      access_type: "offline",          // refresh token lazımdır: worker istifadəçi offline olanda göndərir
      prompt: "consent",
      include_granted_scopes: "true",
      login_hint: user.email ?? "",
      state,
    });
    return json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${qs}` });
  }

  if (action === "disconnect") {
    const { data: row } = await admin.from("gmail_connections").select("refresh_token_encrypted").eq("user_id", user.id).maybeSingle();
    if (row) {
      try {
        const token = await decryptToken(row.refresh_token_encrypted, Deno.env.get("TOKEN_ENCRYPTION_KEY")!);
        await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10000),
        });
      } catch (_) { /* Google-da ləğv alınmasa da, bizdə silirik */ }
      await admin.from("gmail_connections").delete().eq("user_id", user.id);
    }
    return json({ ok: true });
  }

  return json({ error: "bad_request" }, 400);
});
