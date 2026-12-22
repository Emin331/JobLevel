// JobLevel avtomatik dövr: axtarış (vaxtı çatıbsa) -> uyğun vakansiyalara müraciət -> vəziyyəti yaz.
// Eyni kod iki yerdə işləyir:
//   - supabase/functions/auto-run  (BULUD: Supabase cron hər 10 dəqiqədən bir çağırır, kompüter lazım deyil)
//   - automation-worker/worker.js  (istəyə görə: öz kompüterinizdə)
// Göndərmə üsulu kənardan verilir (opts.prepareSender), ona görə bu fayl Node/Deno fərqini bilmir.
//
// Qaydalar (dəyişməyin):
// - Yalnız ORİJİNAL PDF göndərilir, baytları dəyişmir. Cover letter yoxdur.
// - CAPTCHA yan keçilmir. İş saytlarında botla form doldurulmur (adapters.js).
// - Eyni vakansiyaya (başqa mənbədən gəlsə belə) ikinci dəfə müraciət olunmur.
// - Minimum uyğunluqdan aşağı işlərə müraciət olunmur. "applied" yalnız Gmail qəbul edəndən sonra.
import { pickAdapter, platformFor } from "./adapters.js";
import { buildMime, composeApplication, EMAIL_RE } from "./mime.js";
import { currentSlot, emailsSentToday, searchDue, selectJobs } from "./plan.js";
import { activeSlots, matchPool, scoreManualJobs, searchForUser } from "./search.js";

export class SenderAuthError extends Error {}

/** Supabase bir sorğuda ən çox 1000 sətir verir: hamısını səhifə-səhifə oxuyur. */
export async function fetchAll(query, { page = 1000, max = 20000 } = {}) {
  const out = [];
  for (let from = 0; from < max; from += page) {
    const { data, error } = await query().range(from, from + page - 1);
    if (error) return { data: out, error };
    out.push(...(data || []));
    if ((data || []).length < page) break;
  }
  return { data: out, error: null };
}

/**
 * @typedef {{ from: string, send: (rawB64url: string, to: string) => Promise<string> }} Sender
 * @typedef {{
 *   supabase: any, dryRun: boolean, dailyLimit: number, perRunLimit: number, maxEmailsPerRun?: number,
 *   sendDelayMs: number, searchEveryHours: number, searchCpuBudgetMs?: number, searchSlots?: boolean, forceSlot?: string|null, hasAdzuna?: boolean, sendMode: "smtp"|"oauth"|"none",
 *   prepareSender: (profile: any) => Promise<{ sender?: Sender|null, problem?: string|null }>,
 *   log?: (...a: any[]) => void, sleep?: (ms: number) => Promise<void>, deadline?: number,
 * }} RunOpts
 */

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function record(supabase, userId, job, channel, status, { detail = "", code = null, args = null, externalReference = null, recipient = null } = {}) {
  const { error } = await supabase.from("application_attempts").upsert({
    user_id: userId, job_id: job.id, channel, status, detail: String(detail ?? "").slice(0, 1000),
    detail_code: code, detail_args: args,
    external_reference: externalReference, recipient, dedupe_key: job.dedupe_key,
    attempted_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,job_id,channel" });
  return error;
}

// Orijinal PDF-i dəyişmədən yükləyir və PDF olduğunu yoxlayır
export async function loadOriginalPdf(supabase, path) {
  if (!path) return null;
  const { data, error } = await supabase.storage.from("candidate-cvs").download(path);
  if (error || !data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  const isPdf = bytes.length > 4 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-";
  return isPdf ? bytes : null;
}

function makeEmailAdapter({ profile, sender, pdf, dryRun }) {
  const from = sender.from;
  return {
    channel: "email",
    async apply(job) {
      const to = String(job.apply_email || "").trim().toLowerCase();
      if (!EMAIL_RE.test(to) || to === from) return { status: "needs_review", code: "invalid_email", detail: "The e-mail address in the listing looks invalid." };
      const { subject, text } = composeApplication({ job, applicantName: profile.applicant_name, fromEmail: from });
      const raw = buildMime({ from, to, subject, text, attachment: { filename: profile.cv_file_name || "CV.pdf", bytes: pdf } });
      if (dryRun) {
        return { status: "needs_review", code: "dry_run", args: { to, subject }, detail: `Test mode (DRY_RUN): not sent. Would e-mail ${to} with "${subject}".`, recipient: to, externalReference: "dry_run" };
      }
      const ref = await sender.send(raw, to);
      return { status: "applied", code: "email_sent", args: { from }, detail: `Sent from ${from} via Gmail.`, recipient: to, externalReference: ref };
    },
  };
}

/** Bir istifadəçi üçün müraciətlər. Qaytarır: problem kodu və ya null */
export async function applyForUser(profile, /** @type {RunOpts} */ o) {
  const { supabase } = o;
  const log = o.log || (() => {});
  const sleep = o.sleep || defaultSleep;
  const uid = profile.user_id;

  const pdf = await loadOriginalPdf(supabase, profile.cv_storage_path);
  if (!pdf) { log(uid, "original PDF missing or not a PDF"); return "no_cv"; }

  const minScore = profile.min_match_score ?? 70;
  // Bütün növbə oxunur: e-poçtsuz elanlar çoxalanda e-poçtlu olanlar siyahıdan düşməsin
  const { data: jobs, error: jobsError } = await fetchAll(() => supabase.from("jobs")
    .select("id,url,title,company,score,status,source,apply_email,dedupe_key,language,country_code,work_mode,remote")
    .eq("user_id", uid).in("status", ["new", "ready"]).is("expired_at", null).gte("score", minScore)
    .order("score", { ascending: false }).order("id"));
  if (jobsError) { log(uid, "jobs error", jobsError.message); return "db_error"; }

  // Tarixçə oxunmasa heç nə göndərilmir: yoxsa təkrar müraciət və limit yoxlaması kor qalar
  const { data: attempts, error: attemptsError } = await fetchAll(() => supabase.from("application_attempts")
    .select("job_id,channel,status,dedupe_key,external_reference,attempted_at,detail_args").eq("user_id", uid).order("id"));
  if (attemptsError) { log(uid, "attempts error", attemptsError.message); return "db_error"; }

  let emailBudget = Math.max(0, o.dailyLimit - emailsSentToday(attempts));
  if (o.maxEmailsPerRun != null) emailBudget = Math.min(emailBudget, o.maxEmailsPerRun);
  // E-poçt və sayt növbələri ayrıdır: biri dolanda o biri dayanmır
  const queue = selectJobs(jobs, attempts, { minScore, limit: Infinity, remoteOnly: !!profile.remote_only, dryRun: o.dryRun });
  const plan = [...queue.filter((j) => j.apply_email).slice(0, o.dryRun ? o.perRunLimit : emailBudget), ...queue.filter((j) => !j.apply_email).slice(0, o.perRunLimit)];
  // Forma linki tapmaq üçün elanın mətni yalnız seçilmiş saytlı elanlardan oxunur
  const siteIds = plan.filter((j) => !j.apply_email).map((j) => j.id);
  if (siteIds.length) {
    const { data: texts } = await supabase.from("jobs").select("id,description").eq("user_id", uid).in("id", siteIds);
    for (const j of plan) j.description = texts?.find((x) => x.id === j.id)?.description ?? "";
  }
  log(uid, `${plan.length} job(s) to process${o.dryRun ? " (DRY_RUN: nothing is sent)" : ""}`);
  if (plan.length === 0) return null;

  let emailAdapter = null, problem = null;
  if (plan.some((j) => j.apply_email)) {
    const r = await o.prepareSender(profile);
    problem = r.problem || null;
    if (r.sender) emailAdapter = makeEmailAdapter({ profile, sender: r.sender, pdf, dryRun: o.dryRun });
  }
  for (const job of plan) {
    if (o.deadline && Date.now() > o.deadline) { log(uid, "time budget used, continuing next run"); break; }
    // E-poçtlu vakansiya, amma göndərmə hazır deyil və ya limit dolub -> gözləsin (sonrakı dövrdə)
    if (job.apply_email && (!emailAdapter || (!o.dryRun && emailBudget <= 0))) continue;
    const adapter = pickAdapter(job, { emailAdapter });

    // 1) Əvvəlcə "pending". Unikal indeks eyni vəzifə+şirkətə ikinci müraciəti burada dayandırır.
    if (adapter.channel === "email" && !o.dryRun) {
      const err = await record(supabase, uid, job, "email", "pending", { code: "sending", detail: "Sending…", recipient: job.apply_email });
      if (err) {
        if (err.code === "23505") {
          await supabase.from("jobs").update({ status: "skipped" }).eq("id", job.id).eq("user_id", uid);
          log(uid, job.id, "duplicate, skipped");
        } else log(uid, job.id, "could not claim", err.message);
        continue;
      }
    }

    // 2) Müraciət
    let result;
    try {
      result = await adapter.apply(job);
    } catch (e) {
      if (e instanceof SenderAuthError || e?.name === "GmailAuthError" || e?.name === "SmtpAuthError") {
        const code = o.sendMode === "smtp" ? "smtp_auth" : "gmail_revoked";
        if (code === "gmail_revoked") await supabase.from("gmail_connections").update({ last_error: "reconnect_required" }).eq("user_id", uid);
        await record(supabase, uid, job, adapter.channel, "failed", { code, detail: "Gmail refused the login. Check the App Password / reconnect Gmail." });
        log(uid, code, "stopping e-mail for this run");
        return code;
      }
      const detail = String(e?.message || e).slice(0, 500);
      // Gmail-in gündəlik limiti: ünvanın günahı deyil, bu dövr dayanır, sonra davam edir
      if (/5\.4\.5|sending limit|limit exceeded/i.test(detail)) {
        await record(supabase, uid, job, adapter.channel, "failed", { code: "gmail_limit", detail });
        log(uid, "gmail_limit", "stopping e-mail for this run");
        return "gmail_limit";
      }
      if (e?.unconfirmed) {
        // Məktub ötürülüb, cavab gəlməyib: getmiş ola bilər. "pending" qalır ki, ikinci dəfə göndərilməsin
        result = { status: "pending", code: "unconfirmed", detail, recipient: job.apply_email };
      } else {
        const tries = (attempts.find((a) => a.job_id === job.id && a.channel === adapter.channel && a.status === "failed")?.detail_args?.tries ?? 0) + 1;
        result = e?.permanent
          ? { status: "failed", code: "rejected_address", args: { final: true, tries }, detail, recipient: job.apply_email }
          : { status: "failed", code: "error", args: { tries }, detail, recipient: job.apply_email };
      }
    }

    // 3) Nəticə
    await record(supabase, uid, job, adapter.channel, result.status, {
      detail: result.detail, code: result.code ?? null, args: result.args ?? null,
      externalReference: result.externalReference ?? null, recipient: result.recipient ?? null,
    });
    if (result.status === "applied") {
      await supabase.from("jobs").update({ status: "applied", applied_at: new Date().toISOString() }).eq("id", job.id).eq("user_id", uid);
    }
    log(uid, job.id, adapter.channel, adapter.platform || platformFor(job.url).id, result.status);

    if (adapter.channel === "email") {
      if (!o.dryRun) { emailBudget--; await sleep(o.sendDelayMs); }   // spam kimi görünməsin
    }
  }
  return problem;
}

/**
 * Sınaq məktubu: real müraciətlə eyni məktub və eyni orijinal PDF, amma YALNIZ öz ünvanınıza.
 * Bazaya heç nə yazmır.
 */
export async function selfTest(profile, /** @type {RunOpts} */ o) {
  const pdf = await loadOriginalPdf(o.supabase, profile.cv_storage_path);
  if (!pdf) return { sent: false, problem: "no_cv" };
  const r = await o.prepareSender(profile);
  if (!r.sender) return { sent: false, problem: r.problem || "no_sender" };
  const me = r.sender.from;
  const { subject, text } = composeApplication({ job: { title: "Frontend Developer", company: "JobLevel", language: "en" }, applicantName: profile.applicant_name, fromEmail: me });
  const raw = buildMime({ from: me, to: me, subject: `[JobLevel test] ${subject}`, text, attachment: { filename: profile.cv_file_name || "CV.pdf", bytes: pdf } });
  const ref = await r.sender.send(raw, me);
  return { sent: true, ref, pdfBytes: pdf.length };
}

/** Bir istifadəçi: axtarış (vaxtı çatıbsa) + müraciət + vəziyyət */
export async function processUser(profile, /** @type {RunOpts} */ o, senderEmail = null) {
  const { supabase } = o;
  const log = o.log || (() => {});
  const uid = profile.user_id;
  /** @type {Record<string, any>} */
  const status = { last_run_at: new Date().toISOString(), sender_email: senderEmail, last_error: null };

  // Kompüter: hər N saatda bütün mənbələr birdən. Bulud (searchSlots): hər çağırışda bir mənbə (CPU limiti).
  /** @type {{ cpuBudgetMs?: number, only?: string[] }} */
  const sOpts = o.searchCpuBudgetMs ? { cpuBudgetMs: o.searchCpuBudgetMs } : {};
  let due;
  if (o.searchSlots) {
    const slots = activeSlots({ remoteOnly: !!profile.remote_only, adzuna: !!o.hasAdzuna });
    const forced = o.forceSlot ? slots.indexOf(o.forceSlot) : -1;   // yoxlama üçün: {"slot": "hn"}
    const slot = o.forceSlot === "pool" ? null : forced >= 0 ? forced : currentSlot(Date.now(), o.searchEveryHours, slots.length);
    due = slot !== null;
    if (due) sOpts.only = [slots[slot]];
  } else {
    const { data: prev } = await supabase.from("worker_status").select("last_search_at").eq("user_id", uid).maybeSingle();
    due = searchDue(prev?.last_search_at, o.searchEveryHours);
  }
  if (due) {
    try {
      const r = await searchForUser(supabase, uid, sOpts);
      if (r.error) {
        log(uid, "search:", r.error, r.detail || "");
        status.last_error = r.error === "no_preferences" ? "no_preferences" : "search_failed";
      } else {
        log(uid, `search: ${r.found} matching, ${r.added} new (sources: ${(r.sources || []).join(", ")})`);
        Object.assign(status, { last_search_at: new Date().toISOString(), last_search_added: r.added });
      }
    } catch (e) {
      log(uid, "search error", e?.message || e);
      status.last_error = "search_failed";
    }
  }

  // Axtarış olmayan çağırışlarda: bütün ölkələrin mənbələrindən yığılmış ortaq hovuz
  if (o.searchSlots && !due) {
    try {
      const r = await matchPool(supabase, uid, sOpts);
      if (r.error) log(uid, "pool:", r.error, r.detail || "");
      else if (r.checked) {
        log(uid, `pool: ${r.checked} checked, ${r.found} matching, ${r.added} new`);
        Object.assign(status, { last_search_at: new Date().toISOString(), last_search_added: r.added });
      }
    } catch (e) { log(uid, "pool error", e?.message || e); }
  }

  try {
    const n = await scoreManualJobs(supabase, uid);
    if (n) log(uid, `${n} manually added job(s) scored`);
  } catch (e) { log(uid, "manual scoring error", e?.message || e); }

  const problem = await applyForUser(profile, o);

  // Lazımsız vakansiyalar silinir; müraciət edilənlər qalır (supabase/cleanup.sql)
  const { data: removed, error: cleanError } = await supabase.rpc("cleanup_jobs", { p_user: uid });
  if (cleanError) log(uid, "cleanup:", cleanError.message);
  else if (removed) log(uid, `cleanup: ${removed} job(s) removed`);
  if (!status.last_error) status.last_error = problem;

  const { error } = await supabase.from("worker_status").upsert({
    user_id: uid, send_mode: o.sendMode, dry_run: o.dryRun, updated_at: new Date().toISOString(), ...status,
  }, { onConflict: "user_id" });
  if (error && error.code !== "42P01") log(uid, "status not saved", error.message);
  return status;
}

/**
 * Bütün "Avtomatik müraciət" açıq olan profillər. allowedUserIds verilibsə, yalnız onlar.
 * @param {RunOpts} o
 * @param {{ allowedUserIds?: string[]|null, senderEmail?: string|null }} [scope]
 */
export async function runAll(o, { allowedUserIds = null, senderEmail = null } = {}) {
  const log = o.log || (() => {});
  const { data: profiles, error } = await o.supabase.from("job_profiles")
    .select("user_id,cv_storage_path,cv_file_name,applicant_name,auto_apply_enabled,min_match_score,remote_only")
    .eq("auto_apply_enabled", true);
  if (error) throw new Error(error.message);
  const list = (profiles || []).filter((p) => !allowedUserIds || allowedUserIds.includes(p.user_id));
  log(`${list.length} user(s) with auto-apply on. DRY_RUN=${o.dryRun}, sending=${o.sendMode}, search every ${o.searchEveryHours}h`);
  const out = [];
  for (const p of list) {
    try { out.push({ user_id: p.user_id, ...(await processUser(p, o, senderEmail)) }); }
    catch (e) { log(p.user_id, "error", e?.message || e); out.push({ user_id: p.user_id, last_error: "error" }); }
  }
  return out;
}
