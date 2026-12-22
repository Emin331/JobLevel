/*
 JobLevel worker: ÖZ KOMPÜTERİNİZDƏ işləyən variant (istəyə görə).
 Kompüter sönülü olanda da işləməsi üçün bulud variantından istifadə edin: supabase/functions/auto-run
 (BASLA.md). İkisini eyni anda işlətməyin, lazım deyil.

 Bütün məntiq supabase/functions/_shared/autorun.js-dədir (bulud ilə eyni kod):
   axtarış (hər SEARCH_EVERY_HOURS saat) -> uyğun vakansiyalara müraciət -> vəziyyət.

 Göndərmə (.env):
   - GMAIL_USER + GMAIL_APP_PASSWORD  -> Gmail SMTP (ən sadə)
   - GOOGLE_CLIENT_ID/SECRET + TOKEN_ENCRYPTION_KEY -> paneldə "Gmail-i qoş" (OAuth)
 Service Role Key və App Password yalnız bu kompüterin .env faylındadır.
*/
import { runAll, SenderAuthError } from "../supabase/functions/_shared/autorun.js";
import { EMAIL_RE } from "../supabase/functions/_shared/mime.js";
import { accessToken, GmailAuthError, sendRaw } from "./lib/gmail.js";
import { sendRawSmtp, SmtpAuthError, smtpConfigured, verifySmtp } from "./lib/smtp.js";
import { createAdmin } from "./lib/supabase.js";

for (const k of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) if (!process.env[k]) throw new Error(`Missing ${k} in .env`);

const DRY_RUN = (process.env.DRY_RUN ?? "true").toLowerCase() !== "false";   // default: sınaq rejimi
const LOOP_MINUTES = Number(process.env.LOOP_MINUTES || 30);
const SMTP = smtpConfigured();
const SMTP_FROM = String(process.env.GMAIL_USER || "").trim().toLowerCase();
const OAUTH_READY = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.TOKEN_ENCRYPTION_KEY);
const SEND_MODE = SMTP ? "smtp" : OAUTH_READY ? "oauth" : "none";
if (SMTP && !EMAIL_RE.test(SMTP_FROM)) throw new Error("GMAIL_USER in .env is not a valid e-mail address");

const supabase = await createAdmin(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

// Göndərmə kanalı. Qaytarır: { sender } | { problem }
async function prepareSender(profile) {
  if (SEND_MODE === "smtp") {
    try { await verifySmtp(); }
    catch (e) { log(profile.user_id, e?.message || e); return { problem: e instanceof SmtpAuthError ? "smtp_auth" : "smtp_unreachable" }; }
    return {
      sender: {
        from: SMTP_FROM,
        send: async (raw, to) => {
          try { return `smtp:${await sendRawSmtp(Buffer.from(raw, "base64url").toString("utf8"), { from: SMTP_FROM, to })}`; }
          catch (e) { if (e instanceof SmtpAuthError) throw new SenderAuthError(e.message); throw e; }
        },
      },
    };
  }
  if (SEND_MODE === "oauth") {
    const { data: gmail } = await supabase.from("gmail_connections").select("*").eq("user_id", profile.user_id).maybeSingle();
    if (!gmail) return { problem: "gmail_not_connected" };
    if (gmail.last_error) return { problem: "gmail_revoked" };
    let token = null;
    return {
      sender: {
        from: gmail.google_email,
        send: async (raw) => {
          try { token ??= await accessToken(gmail); return `gmail:${(await sendRaw(token, raw)).id}`; }
          catch (e) { if (e instanceof GmailAuthError) throw new SenderAuthError(e.message); throw e; }
        },
      },
    };
  }
  return { problem: "no_sender" };
}

const opts = {
  supabase, dryRun: DRY_RUN, log, sleep, prepareSender, sendMode: SEND_MODE,
  dailyLimit: Number(process.env.DAILY_EMAIL_LIMIT || 15),
  perRunLimit: Number(process.env.PER_RUN_LIMIT || 20),
  sendDelayMs: Number(process.env.SEND_DELAY_MS || 20000),
  searchEveryHours: Number(process.env.SEARCH_EVERY_HOURS || 3),
};
// Yalnız sizin hesabınız: Gmail-inizdən başqasının CV-si heç vaxt göndərilməsin.
// ALLOWED_USER_EMAIL = JobLevel-ə daxil olduğunuz e-poçt (default: GMAIL_USER). OAuth rejimində hər kəs öz Gmail-i ilə.
const ALLOWED_EMAIL = String(process.env.ALLOWED_USER_EMAIL || (SEND_MODE === "smtp" ? SMTP_FROM : "")).trim().toLowerCase();
async function allowedUserIds() {
  if (!ALLOWED_EMAIL) return null;
  const { data, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw new Error("listUsers: " + error.message);
  const ids = data.users.filter((u) => (u.email || "").toLowerCase() === ALLOWED_EMAIL).map((u) => u.id);
  if (!ids.length) log(`No JobLevel account with e-mail ${ALLOWED_EMAIL}. Set ALLOWED_USER_EMAIL in .env to your login e-mail.`);
  return ids;
}
const run = async () => runAll(opts, { allowedUserIds: await allowedUserIds(), senderEmail: SEND_MODE === "smtp" ? SMTP_FROM : null });

if (process.argv.includes("--loop")) {
  // Daimi rejim: hər LOOP_MINUTES dəqiqədən bir. Xəta olsa belə dayanmır.
  for (;;) {
    await run().catch((e) => log("run error", e?.message || e));
    await sleep(LOOP_MINUTES * 60_000);
  }
} else {
  await run().catch((err) => { console.error(err); process.exit(1); });
}
