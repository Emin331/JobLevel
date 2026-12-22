// JobLevel: bir istifadəçi üçün bütün axtarış: mənbələrdən yüklə -> analiz -> filtrlər -> uyğunluq ->
// təkrarları sil -> bazaya yaz. Həm find-jobs Edge Function-ı (düymə), həm də worker (avtomatik,
// dayanmadan) bunu çağırır. `admin` = service role ilə yaradılmış Supabase client.
import {
  buildFilters, countryInfo, dedupeKey, detectCountry, detectEmploymentType, detectLanguage,
  continentOf, detectSeniority, detectWorkMode, extractApplyEmail, extractSkills, filterReason, forbidsAutomation,
  remoteGeoAllows, scoreJob,
} from "./matching.js";
import { poolRegex } from "./terms.js";
import {
  ADZUNA_COUNTRIES, ADZUNA_WORLDWIDE, env, fromAdzuna, fromArbeitnow, fromHimalayas, fromHN, fromJobicy, fromRemoteOK,
  getRates, toText, words,
} from "./sources.js";

export const MAX_NEW = 30;          // bir axtarışda ən çox 30 yeni vakansiya
export const MIN_LIST_SCORE = 30;   // bundan aşağı uyğunluq: "uyğun deyil", siyahıya düşmür
const SOURCES = ["adzuna", "arbeitnow", "himalayas", "remoteok", "jobicy", "hn", "pool"];
// Bulud rejimi: hər çağırış bunlardan BİRİNİ emal edir (CPU limiti). Sıra: plan.js currentSlot()
export const SEARCH_SLOTS = ["hn", "hn:2", "himalayas", "himalayas:2", "himalayas:3", "remoteok", "jobicy", "adzuna", "arbeitnow:1", "arbeitnow:2", "arbeitnow:3"];
// Bu profil üçün boş keçəcək növbələr çıxarılır: "Yalnız remote" -> Arbeitnow yox; açar yoxdursa -> Adzuna yox
export function activeSlots({ remoteOnly = false, adzuna = false } = {}) {
  return SEARCH_SLOTS.filter((s) => !(remoteOnly && s.startsWith("arbeitnow")) && !(s === "adzuna" && !adzuna));
}

// Müraciət e-poçtu: elan avtomatik müraciət istəmirsə və ya remote iş yaşadığınız ölkəni (HOME_COUNTRY)
// qəbul etmirsə, null -> məktub getmir, vakansiya siyahıda qalır və özünüz baxırsınız.
export function autoApplyEmail({ desc, remote, geo, email = undefined }, home = env("HOME_COUNTRY")) {
  if (forbidsAutomation(desc)) return null;
  const h = String(home || "").toUpperCase();
  if (h && remote && geo?.length && !remoteGeoAllows(geo, new Set([h]), new Set([continentOf(h)].filter(Boolean)))) return null;
  return email === undefined ? extractApplyEmail(desc) : email;   // hovuzda e-poçt tam mətndən əvvəlcədən çıxarılıb
}

/**
 * @param {any} admin  Supabase client (service role)
 * @param {string} userId
 * @param {{ fetchers?: Record<string, Function>, cpuBudgetMs?: number, only?: string[] }} [opts]
 *   only: yalnız bu mənbələr (SEARCH_SLOTS adları); verilməsə hamısı
 *   fetchers: test üçün mənbələri əvəz etmək
 *   cpuBudgetMs: analizə ən çox bu qədər vaxt (Supabase Edge CPU limiti ~2 san). Ən yeni elanlar əvvəl
 *   emal olunur; büdcə bitəndə qalan köhnə elanlar ötürülür ("time_budget"). Verilməsə: limitsiz.
 * @returns {Promise<{error?: string, detail?: string, found?: number, added?: number, sources?: string[], filtered?: Record<string, number>}>}
 */
export async function searchForUser(admin, userId, opts = {}) {
  const src = { fromAdzuna, fromArbeitnow, fromHimalayas, fromRemoteOK, fromJobicy, fromHN, fromPool: async () => [], getRates, ...(opts.fetchers || {}) };

  // 1) Profil, CV və filtrlər
  const { data: prof } = await admin.from("job_profiles").select("*").eq("user_id", userId).maybeSingle();
  const role = String(prof?.target_role ?? "").trim();
  // "-" ilə başlayan söz istisnadır: "-angular" -> adında/teqlərində Angular olan vakansiyalar çıxmır
  const allKeywords = words(prof?.keywords);
  const keywords = allKeywords.filter((k) => !k.startsWith("-"));
  const exclude = allKeywords.filter((k) => k.startsWith("-")).map((k) => k.slice(1).trim()).filter(Boolean);
  if (!role && keywords.length === 0) return { error: "no_preferences" };

  const cvSkills = [...new Set([...extractSkills(prof?.cv_text ?? ""), ...extractSkills(keywords.join(", "))])];
  const f = buildFilters(prof);
  // Minimum faizdən aşağı olanlar siyahıya ümumiyyətlə düşmür
  const minScore = Math.max(MIN_LIST_SCORE, prof?.min_match_score ?? 0);

  // 2) Bütün mənbələrdən eyni vaxtda yüklə (biri işləməsə, digərləri davam edir)
  const query = role || keywords[0] || "";
  const selected = [...f.countries];
  const adzunaCodes = f.worldwide ? ADZUNA_WORLDWIDE
    : selected.map((c) => c.toLowerCase()).filter((c) => ADZUNA_COUNTRIES.includes(c)).slice(0, 6);
  const countryNames = f.worldwide ? [] : selected.map((c) => countryInfo(c)?.name).filter(Boolean);
  const ratesPromise = src.getRates();
  const only = opts.only ? new Set(opts.only) : null;
  const want = (k) => !only || only.has(k);
  const arbPages = [1, 2, 3].filter((p) => want(`arbeitnow:${p}`));
  // Himalayas: vəzifə + ilk iki bacarıq ("React developer"...), hər sorğu başqa elanlar gətirir
  const himQueries = [["himalayas", query], ["himalayas:2", keywords[0]], ["himalayas:3", keywords[1]]]
    .filter(([k, q], i) => q && (only ? only.has(String(k)) : i === 0)).map(([, q]) => (only && !only.has("himalayas") ? `${q} developer` : String(q)));
  const hnMonths = [["hn", 1], ["hn:2", 2]].filter(([k]) => want(k)).map(([, m]) => Number(m));   // əvvəlki ayın elanları da: e-poçtlu elan çoxdur
  const SKIP = Promise.resolve(null);   // bu dəfə yüklənməyən mənbə
  const results = await Promise.allSettled([
    want("adzuna") ? src.fromAdzuna(query, adzunaCodes, f.cities.length === 1 ? f.cities[0] : "") : SKIP,
    // "Yalnız remote": Arbeitnow əsasən ofis işləridir, yükləməyə ehtiyac yoxdur
    f.workModes.size === 1 && f.workModes.has("remote") ? SKIP : arbPages.length === 0 ? SKIP : arbPages.length === 3 ? src.fromArbeitnow() : src.fromArbeitnow(arbPages),
    himQueries.length ? Promise.all(himQueries.map((q) => src.fromHimalayas(q, countryNames))).then((l) => l.flat()) : SKIP,
    want("remoteok") ? src.fromRemoteOK() : SKIP,
    want("jobicy") ? src.fromJobicy(keywords[0] || role.split(/\s+/)[0] || "") : SKIP,
    hnMonths.length ? Promise.all(hnMonths.map((m) => src.fromHN(role || query, m))).then((l) => l.flat()) : SKIP,
    only?.has("pool") ? src.fromPool() : SKIP,
  ]);
  /** @type {any[]} */
  const all = results.flatMap((r) => (r.status === "fulfilled" && r.value ? r.value : []));
  const sources = SOURCES.filter((_, i) => results[i].status === "fulfilled" && results[i].value !== null);
  if (only) {
    // Bir mənbəli çağırış: yalnız yükləmə alınmayıbsa xəta; boş nəticə normaldır
    if (sources.length === 0 && results.some((r) => r.status === "rejected")) return { error: "source_unavailable" };
  } else if (all.length === 0) return { error: "source_unavailable" };
  const rates = await ratesPromise;

  // 3) Analiz: ölkə, iş rejimi, səviyyə, dil, maaş, e-poçt, uyğunluq
  /** @type {Record<string, number>} */
  const reasons = {};
  const seen = new Set();
  // Əvvəlcə ucuz yoxlamalar (istisna sözlər, uyğunluq faizi). Ağır analiz (ölkə, dil, səviyyə...) yalnız
  // keçənlər üçün: Supabase Edge-in CPU limitinə (~2 san) sığmaq üçün. Nəticə eynidir.
  const budgetEnd = opts.cpuBudgetMs ? Date.now() + opts.cpuBudgetMs : Infinity;
  const newestFirst = all.filter((j) => j.title && j.url && j.id)
    .sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0));   // sabit sıralama: bərabərlər yerində qalır
  const analysed = newestFirst.map((j) => {
    if (Date.now() > budgetEnd) { reasons.time_budget = (reasons.time_budget ?? 0) + 1; return null; }
    const titleL = j.title.toLowerCase();
    const tagsL = (j.tags || []).join(" ").toLowerCase();
    if (exclude.some((x) => titleL.includes(x) || tagsL.includes(x))) { reasons.excluded = (reasons.excluded ?? 0) + 1; return null; }
    const desc = toText(j.description);
    const sc = scoreJob({ title: j.title, tags: j.tags || [], description: desc }, { role, keywords, cvSkills });
    if (sc.score < minScore) { reasons.low_score = (reasons.low_score ?? 0) + 1; return null; }
    const job = {
      raw: j, desc,
      work_mode: detectWorkMode({ title: j.title, location: j.location, description: desc, remote: j.remote }),
      country_code: j.country ?? (j.remote ? null : detectCountry(j.location)),
      location: j.location, geo: j.geo,
      language: detectLanguage(desc),
      seniority: detectSeniority(`${j.title} ${j.seniority ?? ""}`, desc),
      employment_type: detectEmploymentType(desc, j.employment ?? ""),
      salary_min: j.salaryMin ?? null, salary_max: j.salaryMax ?? null, salary_currency: j.currency ?? null,
      apply_email: autoApplyEmail({ desc, remote: j.remote, geo: j.geo, email: j.applyEmail }),
      dedupe_key: dedupeKey(j.title, j.company),
      ...sc,
    };
    const why = filterReason(job, f, rates);
    if (why) { reasons[why] = (reasons[why] ?? 0) + 1; return null; }
    return job;
  }).filter((job) => job !== null)
    .sort((a, b) => b.score - a.score || b.raw.created - a.raw.created)
    .filter((job) => {
      // Eyni vakansiya bir neçə mənbədə ola bilər: ən yüksək faizli qalır
      if (seen.has(job.dedupe_key)) { reasons.duplicate = (reasons.duplicate ?? 0) + 1; return false; }
      seen.add(job.dedupe_key);
      return true;
    })
    .slice(0, 150);

  if (analysed.length === 0) return { found: 0, added: 0, sources, filtered: reasons };

  // 4) Artıq bazada olanları (eyni mənbə+id və ya eyni vəzifə+şirkət) burax
  const { data: existing } = await admin.from("jobs").select("source, external_id, dedupe_key")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(5000);
  const haveId = new Set((existing ?? []).map((e) => `${e.source}:${e.external_id}`));
  const haveKey = new Set((existing ?? []).map((e) => e.dedupe_key).filter(Boolean));
  const rows = analysed
    .filter((s) => !haveId.has(`${s.raw.source}:${s.raw.id}`) && !haveKey.has(s.dedupe_key))
    .slice(0, MAX_NEW)
    .map((s) => ({
      user_id: userId,
      source: s.raw.source,
      external_id: String(s.raw.id),
      title: String(s.raw.title).slice(0, 300),
      company: s.raw.company || null,
      location: s.raw.location || null,
      remote: s.work_mode === "remote",
      url: s.raw.url,
      description: s.desc.slice(0, 20000),
      score: s.score,
      country_code: s.country_code,
      work_mode: s.work_mode,
      seniority: s.seniority,
      employment_type: s.employment_type,
      language: s.language,
      salary_min: s.salary_min,
      salary_max: s.salary_max,
      salary_currency: s.salary_currency,
      apply_email: s.apply_email,
      dedupe_key: s.dedupe_key,
      skills_matched: s.matched,
    }));

  if (rows.length) {
    const { error } = await admin.from("jobs").upsert(rows, { onConflict: "user_id,source,external_id", ignoreDuplicates: true });
    if (error) return { error: "db_error", detail: error.message };
  }
  return { found: analysed.length, added: rows.length, sources, filtered: reasons };
}

/**
 * "+ Vakansiya əlavə et" ilə yapışdırılan elanlar: uyğunluq faizi, e-poçt və s. burada hesablanır
 * (brauzer bu sütunları yaza bilmir). Qaytarır: neçəsi hesablandı.
 * @param {any} admin @param {string} userId
 */
export async function scoreManualJobs(admin, userId) {
  const { data: rows } = await admin.from("jobs").select("id,title,company,location,description,apply_email")
    .eq("user_id", userId).eq("source", "manual").is("score", null).limit(10);
  if (!rows?.length) return 0;
  const { data: prof } = await admin.from("job_profiles").select("target_role,keywords,cv_text").eq("user_id", userId).maybeSingle();
  const role = String(prof?.target_role ?? "").trim();
  const keywords = words(prof?.keywords).filter((k) => !k.startsWith("-"));
  const cvSkills = [...new Set([...extractSkills(prof?.cv_text ?? ""), ...extractSkills(keywords.join(", "))])];
  for (const j of rows) {
    const desc = toText(j.description);
    const sc = scoreJob({ title: j.title, tags: [], description: desc }, { role, keywords, cvSkills });
    const patch = {
      score: sc.score, skills_matched: sc.matched, dedupe_key: dedupeKey(j.title, j.company),
      work_mode: detectWorkMode({ title: j.title, location: j.location ?? "", description: desc, remote: false }),
      language: detectLanguage(desc), seniority: detectSeniority(j.title, desc),
      apply_email: j.apply_email || extractApplyEmail(desc),   // istifadəçinin yazdığı ünvan üstündür
    };
    const { error } = await admin.from("jobs").update(patch).eq("id", j.id).eq("user_id", userId);
    if (error) return 0;
  }
  return rows.length;
}

// ---------------------------------------------------------------- Ortaq hovuz (bütün ölkələrin mənbələri)
const POOL_BATCH = 80;

/**
 * Hovuzdakı yeni vakansiyaları istifadəçinin CV və filtrləri ilə müqayisə edir, uyğunları onun siyahısına yazır.
 * pool_cursor: harada qaldığı. Profil dəyişəndə hovuz əvvəldən yoxlanır.
 * @param {any} admin @param {string} userId
 */
export async function matchPool(admin, userId, opts = {}) {
  const { data: prof } = await admin.from("job_profiles").select("*").eq("user_id", userId).maybeSingle();
  const role = String(prof?.target_role ?? "").trim();
  const keywords = words(prof?.keywords).filter((k) => !k.startsWith("-"));
  const regex = poolRegex(role, keywords);
  if (!regex) return { error: "no_preferences" };
  const f = buildFilters(prof);
  const key = JSON.stringify([regex, prof.keywords, f.worldwide, [...f.countries].sort(), f.cities, [...f.workModes], [...f.languages], [...f.seniority],
    [...f.employmentTypes], f.salaryMin, f.salaryMax, f.salaryCurrency, prof.cv_uploaded_at, prof.min_match_score]);
  const { data: st } = await admin.from("worker_status").select("pool_cursor,pool_key").eq("user_id", userId).maybeSingle();
  const cursor = st?.pool_key === key ? Number(st.pool_cursor) || 0 : 0;
  const { data: rows, error } = await admin.rpc("pool_candidates", {
    p_cursor: cursor, p_regex: regex, p_countries: f.worldwide ? [] : [...f.countries],
    p_remote_only: f.workModes.size === 1 && f.workModes.has("remote"), p_limit: POOL_BATCH,
  });
  if (error) return { error: "db_error", detail: error.message };
  if (!rows?.length) return { found: 0, added: 0, checked: 0 };
  const raw = rows.map((/** @type {any} */ r) => ({
    source: r.domain, id: r.external_id, title: r.title, company: r.company ?? "", url: r.url, description: r.description ?? "", tags: r.tags ?? [],
    remote: r.work_mode === "remote", location: r.location ?? "", geo: r.geo ?? [], created: Math.floor(Date.parse(r.posted_at ?? "") / 1000) || 0, country: r.country_code,
    employment: r.employment_type === "part_time" ? "part time" : r.employment_type === "full_time" ? "full time" : null,
    salaryMin: r.salary_min, salaryMax: r.salary_max, currency: r.salary_currency, applyEmail: r.apply_email,
  }));
  const res = await searchForUser(admin, userId, { ...opts, only: ["pool"], fetchers: { ...(opts.fetchers || {}), fromPool: async () => raw } });
  // Hamısı yoxlanıbsa irəli keçirik; vaxt çatmayıbsa və ya MAX_NEW dolubsa, bu hissə növbəti dəfə təkrar baxılır (təkrar yazılmır)
  if (!res.error && !res.filtered?.time_budget && (res.added ?? 0) < MAX_NEW) {
    await admin.from("worker_status").upsert({ user_id: userId, pool_cursor: rows[rows.length - 1].id, pool_key: key }, { onConflict: "user_id" });
  }
  return { ...res, checked: rows.length };
}
