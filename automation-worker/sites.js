/*
 JobLevel: "Apply" düyməsi olan saytlar (e-poçtu olmayan vakansiyalar). SAYTLAR.cmd bunu işə salır.
  - Şirkətin müraciət forması (Greenhouse, Lever, Ashby...): forma doldurulur, orijinal PDF qoşulur.
      Hər şey doludursa və CAPTCHA yoxdursa -> göndərilir. Əks halda pəncərə açıq qalır, siz tamamlayırsınız.
  - LinkedIn, Indeed, Pracuj.pl... : botu qadağan edir. Vakansiya adi brauzerinizdə açılır, siz "Apply" basırsınız.
 E-poçtlu vakansiyalara toxunmur: onları bulud göndərir.
*/
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { fetchAll, loadOriginalPdf, record } from "../supabase/functions/_shared/autorun.js";
import { platformFor } from "../supabase/functions/_shared/adapters.js";
import { atsName, findAtsUrl } from "../supabase/functions/_shared/ats.js";
import { forbidsAutomation } from "../supabase/functions/_shared/matching.js";
import { selectJobs } from "../supabase/functions/_shared/plan.js";
import { detectCaptcha } from "./lib/captcha.js";
import { applyLink, confirmed, fillForm, formFrame, submitButton } from "./lib/formfill.js";

export const NO_BOTS = new Set(["linkedin", "indeed", "pracuj", "justjoinit", "nofluffjobs", "rocketjobs"]);
const isAts = (u) => !!atsName(u);

/** Növbə: e-poçtsuz, uyğun, hələ müraciət olunmamış; bir dəfə açılmış olanlar təkrar açılmır (again=true olmasa) */
export function siteQueue(jobs, attempts, { minScore, remoteOnly, again = false }) {
  const seen = new Set(["site_opened", "captcha"]);
  // Buludun "özünüz müraciət edin" qeydləri məhz bu növbənin işidir
  const relevant = attempts.filter((a) => a.status !== "needs_review" && a.status !== "captcha_skipped" || (!again && seen.has(a.detail_code)));
  return selectJobs(jobs.filter((j) => !j.apply_email && /^https?:\/\//.test(j.url ?? "")), relevant, { minScore, limit: Infinity, remoteOnly });
}

/**
 * Bir formanı doldurur, mümkündürsə göndərir.
 * claim(): göndərmədən əvvəl bazada yer tutur; false = bu vakansiyaya artıq müraciət olunub.
 * @returns {Promise<{state: "sent"|"unconfirmed"|"duplicate"|"open", why?: string, missing?: string[]}>}
 */
export async function handleForm(page, answers, pdf, { auto, claim, isForm = isAts, waitMs = 20000 }) {
  let frame = await formFrame(page, isForm);
  if (!frame && isForm(page.url())) {
    const link = applyLink(page.mainFrame());
    if (await link.count()) { await link.click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(2500); frame = await formFrame(page, isForm); }
  }
  if (!frame) return { state: "open", why: "no_form" };
  const { cv, missing } = await fillForm(frame, answers, pdf);
  if (!cv) return { state: "open", why: "no_cv_field", missing };
  if (missing.length) return { state: "open", why: "questions", missing };
  if (await detectCaptcha(page)) return { state: "open", why: "captcha" };
  if (!auto) return { state: "open", why: "ready" };
  const btn = submitButton(frame);
  if (!(await btn.count()) || !(await btn.isEnabled())) return { state: "open", why: "ready" };
  if (!(await claim())) return { state: "duplicate" };
  await btn.click({ timeout: 5000 }).catch(() => {});
  for (const end = Date.now() + waitMs; Date.now() < end;) {
    await page.waitForTimeout(700);
    if (await confirmed(frame).catch(() => false) || await confirmed(page.mainFrame()).catch(() => false)) return { state: "sent" };
  }
  return { state: "unconfirmed" };
}

// ------------------------------------------------------------------ İşə salma
const WHY = {
  questions: "cavab lazımdır", captcha: "CAPTCHA var: özünüz keçib göndərin", ready: "doldurulub: yoxlayıb göndərin",
  no_form: "forma tapılmadı: \"Apply\" basın", no_cv_field: "CV sahəsi tapılmadı",
};

async function loadAnswers(rl, profile, email) {
  const path = fileURLToPath(new URL("./cavablar.json", import.meta.url));
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  console.log("\nFormalar üçün məlumatlarınız (bir dəfə; yalnız bu kompüterdə, cavablar.json faylında qalır). Boş = Enter.");
  const ask = async (q, d = "") => (await rl.question(`  ${q}${d ? ` (Enter = ${d})` : ""}: `)).trim() || d;
  const [first = "", ...rest] = String(profile.applicant_name ?? "").trim().split(/\s+/);
  const a = {
    ad: await ask("Ad", first), soyad: await ask("Soyad", rest.join(" ")), email: await ask("E-poçt", email),
    telefon: await ask("Telefon (+48...)"), seher: await ask("Şəhər"), olke: await ask("Ölkə ingiliscə, məs. Poland"),
    linkedin: await ask("LinkedIn linki"), github: await ask("GitHub linki"), sayt: await ask("Portfolio linki"),
  };
  const yes = (s) => /^(b|y)/i.test(s);
  a.mexfilikRazi = yes(await ask("Müraciət üçün məcburi olan \"şəxsi məlumatların emalına razıyam\" qutusu sizin adınızdan işarələnsin? (b/x)", "x"));
  a.avtomatikGonder = yes(await ask("Tam dolmuş və CAPTCHA-sız formalar özü göndərilsin? (b/x)", "b"));
  a.suallar = [
    { sual: "authorized to work", cavab: "" }, { sual: "sponsorship", cavab: "" },
    { sual: "salary", cavab: "" }, { sual: "notice period", cavab: "" }, { sual: "how did you hear", cavab: "" },
  ];
  writeFileSync(path, JSON.stringify(a, null, 2));
  console.log("  Yazıldı. Tez-tez verilən sualların cavabını cavablar.json faylında \"suallar\" bölməsinə əlavə edə bilərsiniz.\n");
  return a;
}

function openInOwnBrowser(url) {
  const u = new URL(url).href;   // normallaşdırılmış ünvan, shell işlədilmir
  const [cmd, args] = process.platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", u]] : process.platform === "darwin" ? ["open", [u]] : ["xdg-open", [u]];
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => console.log("   Açılmadı, linki özünüz açın: " + u)).unref();
}

async function launch() {
  const { chromium } = await import("playwright");
  const dir = fileURLToPath(new URL("./.browser", import.meta.url));
  for (const channel of ["chrome", "msedge"]) {
    try { return await chromium.launchPersistentContext(dir, { channel, headless: false, viewport: null }); } catch (e) { if (channel === "msedge") throw e; }
  }
}

async function main() {
  const again = process.argv.includes("--again"), BATCH = 5;
  const { createAdmin } = await import("./lib/supabase.js");
  const sb = await createAdmin(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const email = String(process.env.ALLOWED_USER_EMAIL || "").trim().toLowerCase();
  const { data: users, error: ue } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (ue) throw new Error("Supabase: " + ue.message);
  const uid = users.users.find((u) => (u.email ?? "").toLowerCase() === email)?.id;
  if (!uid) throw new Error(`${email} ilə JobLevel hesabı tapılmadı (.env.sites: ALLOWED_USER_EMAIL)`);
  const { data: profile, error: pe } = await sb.from("job_profiles").select("*").eq("user_id", uid).maybeSingle();
  if (pe || !profile) throw new Error("Profil tapılmadı: paneldə CV və axtarış ayarlarını yadda saxlayın.");
  const bytes = await loadOriginalPdf(sb, profile.cv_storage_path);
  if (!bytes) throw new Error("CV (PDF) tapılmadı: paneldə yükləyin.");
  const pdf = { name: profile.cv_file_name || "CV.pdf", buffer: Buffer.from(bytes) };
  const answers = await loadAnswers(rl, profile, email);

  const minScore = profile.min_match_score ?? 70;
  const jobsQ = await fetchAll(() => sb.from("jobs").select("id,url,title,company,score,status,source,apply_email,dedupe_key,work_mode,remote,description")
    .eq("user_id", uid).in("status", ["new", "ready"]).is("expired_at", null).is("apply_email", null).gte("score", minScore).order("score", { ascending: false }).order("id"));
  const attQ = await fetchAll(() => sb.from("application_attempts").select("job_id,channel,status,dedupe_key,external_reference,attempted_at,detail_code,detail_args").eq("user_id", uid).order("id"));
  if (jobsQ.error || attQ.error) throw new Error("Baza: " + (jobsQ.error || attQ.error).message);
  const queue = siteQueue(jobsQ.data, attQ.data, { minScore, remoteOnly: !!profile.remote_only, again });
  console.log(`${queue.length} vakansiya müraciət gözləyir (uyğunluq ${minScore}%+).`);
  if (!queue.length) { rl.close(); return; }

  /** Yalnız biz yazırıq: göndərilib */
  const applied = async (job, code, args = null) => {
    const err = await record(sb, uid, job, "platform", "applied", { code, args, detail: "Applied on the site." });
    if (err && err.code !== "23505") { console.log("   ! Bazaya yazılmadı: " + err.message); return; }
    await sb.from("jobs").update({ status: "applied", applied_at: new Date().toISOString() }).eq("id", job.id).eq("user_id", uid);
  };
  const ctx = await launch();
  let closed = false; ctx.on("close", () => { closed = true; });
  let sent = 0;

  for (let i = 0; i < queue.length && !closed; i += BATCH) {
    const batch = queue.slice(i, i + BATCH), open = new Map(), done = new Set();
    // Sonradan açılan formalar (elan səhifəsində siz "Apply" basanda): doldurulur, göndərməni siz edirsiniz
    const watch = (page, job, k) => {
      let filled = false;
      const seen = async () => {
        if (page.isClosed() || done.has(k)) return;
        const f = await formFrame(page, isAts).catch(() => null);
        if (f && !filled) { filled = true; await fillForm(f, answers, pdf).catch(() => {}); }
        if (f) filled = true;
        else if (filled && (await Promise.all(page.frames().map((x) => confirmed(x).catch(() => false)))).some(Boolean)) {
          done.add(k); sent++; await applied(job, "form_sent", { platform: atsName(page.url()) ?? "" }); console.log(`\n   ✓ [${k}] müraciət təsdiqləndi`);
        }
      };
      let busy = false;
      const t = setInterval(() => { if (busy) return; busy = true; seen().catch(() => {}).finally(() => { busy = false; }); }, 1500);
      page.on("close", () => clearInterval(t));
      page.on("popup", (p) => watch(p, job, k));
      return { mark: () => { filled = true; } };
    };
    console.log(`\n--- ${i + 1}-${i + batch.length} / ${queue.length} ---`);
    for (const [x, job] of batch.entries()) {
      const k = x + 1, plat = platformFor(job.url).id, form = findAtsUrl(job);
      console.log(`[${k}] ${job.title} · ${job.company ?? ""} · ${job.score}%`);
      open.set(k, job);
      try {
        if (!form && NO_BOTS.has(plat) || forbidsAutomation(job.description)) { openInOwnBrowser(job.url); console.log("   → adi brauzerinizdə açıldı: \"Apply\" basın"); }
        else {
          const page = await ctx.newPage();
          await page.goto(form ?? job.url, { waitUntil: "domcontentloaded", timeout: 45000 });
          await page.waitForTimeout(2500);
          if (!isAts(page.url())) { watch(page, job, k); console.log("   → açıldı: \"Apply\" basın, forma özü dolacaq"); }
          else {
            const platform = atsName(page.url());
            const claim = async () => {
              const err = await record(sb, uid, job, "platform", "pending", { code: "sending", detail: "Sending…" });
              if (err?.code === "23505") await sb.from("jobs").update({ status: "skipped" }).eq("id", job.id).eq("user_id", uid);
              return !err;
            };
            const r = await handleForm(page, answers, pdf, { auto: !!answers.avtomatikGonder, claim });
            if (r.state === "sent") { done.add(k); sent++; await applied(job, "form_sent", { platform }); console.log("   ✓ göndərildi"); await page.close(); continue; }
            if (r.state === "duplicate") { done.add(k); console.log("   = bu vakansiyaya artıq müraciət olunub"); await page.close(); continue; }
            if (r.state === "unconfirmed") {
              done.add(k); await record(sb, uid, job, "platform", "pending", { code: "unconfirmed", detail: "Submitted, no confirmation seen." });
              console.log("   ? göndərildi, amma təsdiq görünmədi: pəncərəyə baxın"); continue;
            }
            const w = watch(page, job, k); if (r.why !== "no_form") w.mark();
            console.log(`   → ${WHY[r.why]}${r.missing?.length ? ": " + r.missing.slice(0, 6).join(" | ") : ""}`);
          }
        }
      } catch (e) { console.log("   ! " + String(e?.message || e).split("\n")[0]); if (closed) break; }
    }
    const left = () => [...open.keys()].filter((k) => !done.has(k));
    let stop = closed;
    if (left().length && !closed) {
      const ans = await rl.question("\nPəncərələrdə müraciətləri tamamlayın. Özünüz göndərdiklərinizin nömrəsini yazın (məs. 1,3), yoxdursa Enter; bitirmək üçün q: ");
      stop = /q/i.test(ans);
      for (const k of new Set((ans.match(/\d+/g) ?? []).map(Number))) if (left().includes(k)) { done.add(k); sent++; await applied(open.get(k), "sent_by_user"); }
      for (const k of left()) await record(sb, uid, open.get(k), "platform", "needs_review", { code: "site_opened", detail: "Opened, not confirmed." });
    }
    if (!closed) for (const p of ctx.pages().slice(1)) await p.close().catch(() => {});
    if (stop) break;
  }
  console.log(`\nBitdi. Göndərilən müraciət: ${sent}`);
  rl.close(); if (!closed) await ctx.close();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().then(() => process.exit(0), (e) => { console.error("Xəta: " + (e?.message || e)); process.exit(1); });
