// JobLevel: istifadəçinin CV-sinə və filtrlərinə uyğun vakansiyaları bütün dünya üzrə tapır.
// Supabase Edge Function (Deno). Paneldəki "Yeni vakansiya tap" düyməsi bunu çağırır.
//
// Mənbələr (hamısı rəsmi, açıq API; mənbə adı paneldə göstərilir, "müraciət" orijinal elana aparır):
//   - Adzuna     (19 ölkə, o cümlədən PL, DE, GB, US)  https://developer.adzuna.com
//                 Sirrlər: ADZUNA_APP_ID, ADZUNA_APP_KEY (olmasa bu mənbə sadəcə ötürülür)
//   - Arbeitnow  (əsasən Almaniya / Avropa)            https://www.arbeitnow.com
//   - Himalayas  (remote, ölkəyə görə filtr)            https://himalayas.app
//   - RemoteOK   (remote)                               https://remoteok.com
//   - Jobicy     (remote)                               https://jobicy.com
// LinkedIn, Indeed, Pracuj.pl, Just Join IT, RocketJobs-un açıq vakansiya API-si yoxdur
// və onların qaydaları skreypinqi qadağan edir: həmin elanları istifadəçi "+ Vakansiya əlavə et" ilə əlavə edir.
//
// Ölkələr üzrə RSS/API mənbələri ayrıca yığılır: sync-sources funksiyası və supabase/sources.sql.
//
// Yerləşdirmə: `supabase functions deploy find-jobs` (CLI, _shared qovluğu ilə birlikdə).
//
// Axtarışın özü _shared/search.js-dədir: worker də onu işlədir (avtomatik, dayanmadan axtarış).

import { createClient } from "npm:@supabase/supabase-js@2";
import { searchForUser } from "../_shared/search.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

const STATUS: Record<string, number> = { no_preferences: 400, source_unavailable: 502, db_error: 500 };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // İstifadəçini yoxla
  const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: { user }, error: authError } = await admin.auth.getUser(jwt);
  if (authError || !user) return json({ error: "unauthorized" }, 401);

  const result = await searchForUser(admin, user.id, { cpuBudgetMs: 900 });   // Edge CPU limiti
  return json(result, result.error ? (STATUS[result.error] ?? 500) : 200);
});
