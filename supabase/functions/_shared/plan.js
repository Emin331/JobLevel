// Hansı vakansiyalara bu dəfə müraciət ediləcək? Təmiz funksiya (test edilir).
//
// Qaydalar:
//  - uyğunluq faizi >= istifadəçinin minimumu
//  - vakansiya statusu "new" və ya "ready" (istifadəçi "skipped/rejected" etməyibsə)
//  - bu vakansiyaya (və ya eyni vəzifə+şirkətə, başqa mənbədən) əvvəl müraciət olunmayıb
//  - sınaq rejimində (dry run) yazılmış qeydlər yenidən işlənə bilər
export const FINAL = new Set(["applied", "pending", "interview", "rejected", "captcha_skipped", "needs_review"]);

export function isDryRunAttempt(a) {
  return a.external_reference === "dry_run";
}

// Uğursuz cəhd: qəti rədd (final) təkrarlanmır; müvəqqəti xəta ən çox 3 dəfə, aralarında 1 saat.
export const MAX_TRIES = 3;
const RETRY_MS = 3_600_000;
export function retryLater(a, now = Date.now()) {
  if (a.status !== "failed") return false;
  if (a.detail_args?.final || (a.detail_args?.tries ?? 0) >= MAX_TRIES) return true;
  return !!a.detail_args?.tries && now - Date.parse(a.attempted_at) < RETRY_MS;
}

// remoteOnly: yalnız remote vakansiyalar (istifadəçi "Yalnız remote" qutusunu işarələyibsə)
export const isRemoteJob = (j) => j.work_mode ? j.work_mode === "remote" : j.remote === true;

export function selectJobs(jobs, attempts, { minScore, limit, remoteOnly = false, dryRun = false, now = Date.now() }) {
  const doneJobs = new Set();
  const doneKeys = new Set();
  for (const a of attempts) {
    // Sınaq qeydləri sınaq rejimində bir dəfə kifayətdir; real rejimdə həmin vakansiyalar yenidən götürülür
    if (isDryRunAttempt(a)) { if (dryRun) doneJobs.add(a.job_id); continue; }
    if (retryLater(a, now)) { doneJobs.add(a.job_id); continue; }
    // failed -> növbəti dövrdə yenidən cəhd olunur; qalanları son nəticədir
    if (FINAL.has(a.status)) {
      doneJobs.add(a.job_id);
      if (["applied", "pending", "interview", "rejected"].includes(a.status) && a.dedupe_key) doneKeys.add(a.dedupe_key);
    }
  }
  const out = [];
  const keysThisRun = new Set();
  for (const j of [...jobs].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    if ((j.score ?? 0) < minScore) continue;
    if (!["new", "ready"].includes(j.status)) continue;
    if (remoteOnly && j.source !== "manual" && !isRemoteJob(j)) continue;   // əl ilə əlavə edilən: istifadəçi özü seçib
    if (!j.url && !j.apply_email) continue;
    if (doneJobs.has(j.id)) continue;
    const key = j.dedupe_key || `${String(j.title).toLowerCase()}|${String(j.company ?? "").toLowerCase()}`;
    if (doneKeys.has(key) || keysThisRun.has(key)) continue;
    keysThisRun.add(key);
    out.push({ ...j, dedupe_key: key });
    if (out.length >= limit) break;
  }
  return out;
}

// Gündəlik e-poçt limiti: son 24 saatda göndərilən/gözləyən e-poçt müraciətləri
export function emailsSentToday(attempts, now = Date.now()) {
  return attempts.filter((a) => a.channel === "email" && ["applied", "pending"].includes(a.status)
    && !isDryRunAttempt(a) && now - new Date(a.attempted_at).getTime() < 24 * 3600 * 1000).length;
}

// Bulud rejimi: hansı mənbə bu 10 dəqiqəlik çağırışda axtarılsın? (indeks və ya null = bu dəfə axtarış yoxdur)
// Hər "hours" saatlıq dövrün ilk N çağırışında mənbələr növbə ilə (N = mənbə sayı). Baza vəziyyəti lazım deyil.
export function currentSlot(now, hours, slotCount, slotMinutes = 10) {
  if (!hours || hours <= 0 || !slotCount) return null;
  const perPeriod = Math.max(slotCount, Math.round((hours * 60) / slotMinutes));
  const i = Math.floor(now / (slotMinutes * 60_000)) % perPeriod;
  return i < slotCount ? i : null;
}

// Avtomatik axtarışın vaxtı çatıbmı? lastIso: son axtarış (worker_status.last_search_at); hours=0 -> heç vaxt
export function searchDue(lastIso, hours, now = Date.now()) {
  if (!hours || hours <= 0) return false;
  const last = lastIso ? Date.parse(lastIso) : NaN;
  return !Number.isFinite(last) || now - last >= hours * 3_600_000;
}
