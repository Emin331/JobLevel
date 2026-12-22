// JobLevel: Google icazə səhifəsindən qayıdış (OAuth callback). Brauzer Google-dan bura gəlir.
// Kodu token-ə dəyişir, refresh token-i şifrələyib saxlayır və istifadəçini panelə qaytarır.
//
// Sirrlər: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, TOKEN_ENCRYPTION_KEY,
//          APP_URL (məs. https://joblevel.vercel.app/dashboard.html)
// DİQQƏT: bu funksiyada "Verify JWT" SÖNÜLÜ olmalıdır (Google sorğusunda Supabase JWT olmur).
// Təhlükəsizliyi "state" təmin edir: yalnız gmail-connect-in yaratdığı, 10 dəqiqəlik, bir dəfəlik state.

import { createClient } from "npm:@supabase/supabase-js@2";
import { encryptToken } from "../_shared/tokencrypt.js";

function back(result: string) {
  const app = Deno.env.get("APP_URL") ?? "/";
  const url = new URL(app);
  url.searchParams.set("gmail", result);
  return Response.redirect(url.toString(), 302);
}

// id_token Google-dan birbaşa TLS ilə gəlir, ona görə imzanı yoxlamadan payload-u oxumaq kifayətdir.
function idTokenEmail(idToken: string): { email?: string; verified?: boolean } {
  try {
    const p = JSON.parse(atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return { email: p.email, verified: p.email_verified === true || p.email_verified === "true" };
  } catch { return {}; }
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const state = u.searchParams.get("state") ?? "";
  const code = u.searchParams.get("code");
  if (u.searchParams.get("error")) return back("denied");
  if (!state || !code) return back("error");

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // State bir dəfəlikdir: oxu və dərhal sil
  const { data: st } = await admin.from("oauth_states").delete().eq("state", state).select("user_id, created_at").maybeSingle();
  if (!st || Date.now() - new Date(st.created_at).getTime() > 600_000) return back("expired");

  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: Deno.env.get("GOOGLE_CLIENT_ID")!,
      client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!,
      redirect_uri: `${Deno.env.get("SUPABASE_URL")}/functions/v1/gmail-callback`,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(15000),
  });
  const tok = await r.json().catch(() => ({}));
  if (!r.ok || !tok.refresh_token) return back("error");
  if (!String(tok.scope ?? "").includes("gmail.send")) return back("scope");   // istifadəçi icazəni işarələməyib

  const { email, verified } = idTokenEmail(tok.id_token ?? "");
  if (!email || !verified) return back("error");

  const { error } = await admin.from("gmail_connections").upsert({
    user_id: st.user_id,
    google_email: email,
    refresh_token_encrypted: await encryptToken(tok.refresh_token, Deno.env.get("TOKEN_ENCRYPTION_KEY")!),
    scope: tok.scope,
    connected_at: new Date().toISOString(),
    last_error: null,
  }, { onConflict: "user_id" });
  return back(error ? "error" : "connected");
});
