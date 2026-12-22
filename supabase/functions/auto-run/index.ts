// JobLevel BULUD dövrü: Supabase cron hər 10 dəqiqədən bir çağırır (supabase/cloud-cron.sql).
// Kompüteriniz sönülü olsa belə: axtarış (hər SEARCH_EVERY_HOURS saat) + uyğun vakansiyalara Gmail ilə müraciət.
//
// Deploy:  supabase functions deploy auto-run --no-verify-jwt
// Sirlər (supabase secrets set ...):
//   CRON_SECRET         uzun təsadüfi mətn; cron sorğusu bunu "x-cron-secret" başlığında göndərir
//   GMAIL_USER          sizin Gmail ünvanınız
//   GMAIL_APP_PASSWORD  Gmail App Password (16 hərf)
//   DRY_RUN             "true" (sınaq, default) | "false" (real göndəriş)
//   ALLOWED_USER_EMAIL  (istəyə görə) yalnız bu JobLevel hesabının CV-si göndərilir; default = GMAIL_USER
//   HOME_COUNTRY        yaşadığınız ölkənin kodu (məs. PL): remote iş onu qəbul etmirsə məktub getmir
//   DAILY_EMAIL_LIMIT, SEARCH_EVERY_HOURS, ADZUNA_APP_ID, ADZUNA_APP_KEY  (istəyə görə)
import { createClient } from "npm:@supabase/supabase-js@2";
import { runAll, selfTest, SenderAuthError } from "../_shared/autorun.js";
import { smtpSend, smtpVerify, SmtpAuthError } from "../_shared/smtp-deno.js";

const env = (k: string, d = "") => Deno.env.get(k) ?? d;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// Sabit vaxtlı müqayisə (sirri hərf-hərf təxmin etmək olmasın)
function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

let running = false;   // eyni anda iki dövr olmasın (eyni instansiyada)

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!safeEqual(req.headers.get("x-cron-secret") ?? "", env("CRON_SECRET"))) return json({ error: "unauthorized" }, 401);
  if (running) return json({ skipped: "already_running" });
  running = true;
  const started = Date.now();
  const logs: string[] = [];
  const log = (...a: unknown[]) => { const l = a.map(String).join(" "); logs.push(l); console.log(l); };

  try {
    const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
    const user = env("GMAIL_USER").trim().toLowerCase();
    const pass = env("GMAIL_APP_PASSWORD");
    const smtpReady = Boolean(user && pass);
    const smtpTest = env("SMTP_TEST_HOSTPORT");   // yalnız yerli sınaq: "127.0.0.1:2525" (TLS-siz)
    const cfg = smtpTest
      ? { user, pass, host: smtpTest.split(":")[0], port: Number(smtpTest.split(":")[1]), plain: true }
      : { user, pass };

    // Yalnız sizin hesabınız: Gmail-inizdən başqasının CV-si heç vaxt göndərilməsin
    const allowedEmail = env("ALLOWED_USER_EMAIL", user).trim().toLowerCase();
    let allowedUserIds: string[] = [];
    if (allowedEmail) {
      const { data, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (error) throw new Error("listUsers: " + error.message);
      allowedUserIds = data.users.filter((u) => (u.email ?? "").toLowerCase() === allowedEmail).map((u) => u.id);
      if (allowedUserIds.length === 0) log(`no JobLevel account with e-mail ${allowedEmail}: set ALLOWED_USER_EMAIL to your login e-mail`);
    }

    let verified: Promise<void> | null = null;
    const opts = {
      supabase,
      dryRun: env("DRY_RUN", "true").toLowerCase() !== "false",
      dailyLimit: Number(env("DAILY_EMAIL_LIMIT", "10")),
      perRunLimit: 20,
      maxEmailsPerRun: 3,            // buludda bir çağırışda ən çox 3 məktub (vaxt limiti), 10 dəq sonra davam
      sendDelayMs: Number(env("SEND_DELAY_MS", "4000")),
      searchEveryHours: Number(env("SEARCH_EVERY_HOURS", "3")),
      hasAdzuna: Boolean(env("ADZUNA_APP_ID") && env("ADZUNA_APP_KEY")),
      searchSlots: true,             // hər 10 dəqiqədə bir mənbə (bütün mənbələr hər dövrün ilk ~70 dəqiqəsində)
      searchCpuBudgetMs: 900,        // Edge CPU limiti ~2 san: analiz ən çox ~0.9 san (ən yeni elanlar əvvəl)
      sendMode: (smtpReady ? "smtp" : "none") as "smtp" | "none",
      deadline: started + 110_000,   // Edge Function vaxt limitindən əvvəl dayan
      log,
      prepareSender: async () => {
        if (!smtpReady) return { problem: "no_sender" };
        try {
          await (verified ??= smtpVerify(cfg));
        } catch (e) {
          verified = null;
          return { problem: e instanceof SmtpAuthError ? "smtp_auth" : "smtp_unreachable" };
        }
        return {
          sender: {
            from: user,
            send: async (rawB64url: string, to: string) => {
              const raw = new TextDecoder().decode(Uint8Array.from(atob(rawB64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
              try {
                return "smtp:" + await smtpSend(cfg, { from: user, to, raw });
              } catch (e) {
                if (e instanceof SmtpAuthError) throw new SenderAuthError(String(e.message));
                throw e;
              }
            },
          },
        };
      },
    };

    // {"self_test": true}: bir sınaq məktubu yalnız öz Gmail-inizə (cron sirri tələb olunur)
    const body = await req.json().catch(() => ({}));
    if (body?.self_test === true) {
      const { data: prof } = await supabase.from("job_profiles").select("*").in("user_id", allowedUserIds).limit(1).maybeSingle();
      return json(prof ? await selfTest(prof, opts) : { sent: false, problem: "no_profile" });
    }

    const result = await runAll({ ...opts, forceSlot: typeof body?.slot === "string" ? body.slot : null }, { allowedUserIds, senderEmail: smtpReady ? user : null });
    return json({ ok: true, ms: Date.now() - started, users: result, log: logs.slice(-40) });
  } catch (e) {
    log("run error", (e as Error)?.message ?? e);
    return json({ ok: false, error: String((e as Error)?.message ?? e), log: logs.slice(-40) }, 500);
  } finally {
    running = false;
  }
});
