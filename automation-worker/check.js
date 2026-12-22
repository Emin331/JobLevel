// Quraşdırma yoxlaması: node --env-file=.env check.js   (QURASDIR.cmd özü işlədir)
// Heç nə göndərmir və dəyişmir: yalnız qoşulmaları və hazırlığı yoxlayır.
import { createAdmin } from "./lib/supabase.js";
import { smtpConfigured, SmtpAuthError, verifySmtp } from "./lib/smtp.js";

const ok = (m) => console.log("  ✓ " + m);
const warn = (m) => console.log("  ! " + m);
const fail = (m) => { console.log("  ✗ " + m); process.exitCode = 1; };

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { fail(".env: SUPABASE_URL və SUPABASE_SERVICE_ROLE_KEY lazımdır"); process.exit(1); }
const sb = await createAdmin(url, key);

// 1) Supabase + cədvəllər
const { data: profiles, error } = await sb.from("job_profiles")
  .select("user_id,cv_storage_path,auto_apply_enabled,target_role,keywords");
if (error) {
  if (/invalid api key|jwt|401/i.test(error.message)) fail("Supabase açarı səhvdir (service_role açarını yoxlayın).");
  else if (error.code === "42P01") fail("job_profiles cədvəli yoxdur: Supabase SQL Editor-da schema.sql, jobs.sql, automatic-apply.sql, worldwide.sql işlədin.");
  else fail("Supabase: " + error.message);
  process.exit(1);
}
ok("Supabase qoşuldu");

const { error: wsErr } = await sb.from("worker_status").select("user_id").limit(1);
const { error: colErr } = await sb.from("jobs").select("dedupe_key,work_mode").limit(1);
if (wsErr || colErr) fail("Baza yenilənməyib: Supabase SQL Editor-da supabase/worldwide.sql faylını işlədin, sonra yenidən yoxlayın.");
else ok("Baza yenidir (worldwide.sql işlədilib)");

// 2) Profil: CV, vəzifə, avtomatik müraciət
if (!profiles?.length) warn("Hələ profil yoxdur: panelə daxil olun, CV yükləyin və axtarış ayarlarını yadda saxlayın.");
for (const p of profiles || []) {
  const id = p.user_id.slice(0, 8);
  if (!p.cv_storage_path) warn(`[${id}] CV yüklənməyib (paneldə "CV-niz" bölməsi)`);
  else ok(`[${id}] CV yüklənib`);
  if (!p.target_role && !p.keywords) warn(`[${id}] Vəzifə/bacarıq yazılmayıb: worker axtara bilməz`);
  if (!p.auto_apply_enabled) warn(`[${id}] Paneldə "Avtomatik müraciət" bağlıdır: açın, yoxsa worker heç nə etmir`);
  else ok(`[${id}] Avtomatik müraciət açıqdır`);
}

// 3) Gmail
if (smtpConfigured()) {
  try { await verifySmtp(); ok(`Gmail qoşuldu (${process.env.GMAIL_USER})`); }
  catch (e) {
    if (e instanceof SmtpAuthError) fail("Gmail App Password-u qəbul etmədi. 2 addımlı yoxlama açıqdır? Yeni App Password yaradın.");
    else fail("Gmail-ə qoşulmaq olmadı: " + (e?.message || e));
  }
} else warn("Gmail App Password yazılmayıb: e-poçtla müraciətlər göndərilməyəcək.");

if (!process.env.ADZUNA_APP_ID) warn("Adzuna açarı yoxdur (istəyə görə): Polşa vakansiyaları az olacaq. developer.adzuna.com -> .env");
console.log((process.env.DRY_RUN ?? "true").toLowerCase() === "false"
  ? "  → REAL rejim: uyğun vakansiyalara məktub göndəriləcək."
  : "  → SINAQ rejimi: heç nə göndərilmir. Yoxlayandan sonra .env-də DRY_RUN=false yazın.");
process.exit(process.exitCode || 0);
