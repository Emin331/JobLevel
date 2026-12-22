// JobLevel: vakansiya analizi və CV uyğunluğu. Təmiz funksiyalar (şəbəkə və baza yoxdur),
// ona görə həm Edge Function (Deno), həm də Node testləri bu faylı işlədir.
import { COUNTRIES } from "./countries.js";
import { localize } from "./langs.js";

// norm() eyni mətnlə dəfələrlə çağırılır (təsvir bir neçə analizdən keçir): son nəticələr yadda saxlanır.
// Supabase Edge-də CPU limiti var (~2 san), ona görə bu vacibdir.
const NORM_CACHE = new Map();
export const norm = (s) => {
  const k = String(s ?? "");
  const hit = NORM_CACHE.get(k);
  if (hit !== undefined) return hit;
  const v = normRaw(k);
  if (NORM_CACHE.size >= 512) NORM_CACHE.delete(NORM_CACHE.keys().next().value);
  NORM_CACHE.set(k, v);
  return v;
};
const normRaw = (s) => {
  let t = s.toLowerCase().replace(/ı/g, "i");
  // Yalnız ASCII deyilsə: ó -> o, ł -> l (ASCII mətndə bu addım heç nəyi dəyişmir, amma bahalıdır)
  if (/[^\x00-\x7f]/.test(t)) t = t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");
  return t
  .replace(/\bfront[\s-]+end\b/g, "frontend")
  .replace(/\bback[\s-]+end\b/g, "backend")
  .replace(/\bfull[\s-]+stack\b/g, "fullstack")
  .replace(/\s+/g, " ")
  .trim();
};

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Söz sərhədi ilə axtarış ("us" sözü "business" içində tapılmasın). Hərfdən başqa sərhədlər.
// Regex bir dəfə qurulur; söz mətndə ümumiyyətlə yoxdursa regex-ə heç baxılmır (sürət).
const WORD_RE = new Map();
const PLAIN_WORD = /^[\p{L}\p{N}]+$/u;
function hasWord(text, word) {
  if (word && !text.includes(word)) return false;
  let re = WORD_RE.get(word);
  if (!re) {
    re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(word)}($|[^\\p{L}\\p{N}])`, "u");
    if (WORD_RE.size > 5000) WORD_RE.clear();
    WORD_RE.set(word, re);
  }
  return re.test(text);
}

// ---------------------------------------------------------------- Ölkələr
const COUNTRY_INDEX = (() => {
  const terms = [];   // [term, code], uzun terminlər əvvəl
  const byCode = new Map();
  for (const [code, name, continent, aliases] of COUNTRIES) {
    byCode.set(code, { code, name, continent });
    terms.push([norm(name), code]);
    for (const a of (aliases ? aliases.split(",") : [])) if (a) terms.push([norm(a), code]);
  }
  terms.sort((a, b) => b[0].length - a[0].length);
  return { terms, byCode };
})();

export const countryInfo = (code) => COUNTRY_INDEX.byCode.get(String(code || "").toUpperCase()) || null;
export const continentOf = (code) => countryInfo(code)?.continent ?? null;

// Mətndə (məs. "Kraków, Poland" və ya "Berlin") ölkəni tapır. Tapılmasa null.
export function detectCountry(text) {
  const t = norm(text);
  if (!t) return null;
  for (const [term, code] of COUNTRY_INDEX.terms) if (hasWord(t, term)) return code;
  return null;
}

// Remote vakansiyanın icazə verdiyi bölgələr -> qitə kodları
const REGION_WORDS = [
  [["europe", "european union", "eu", "emea", "cet", "cest", "eea", "schengen"], ["EU"]],
  [["north america", "americas", "us time zones", "est", "pst"], ["NA"]],
  [["latin america", "latam", "south america"], ["SA", "NA"]],
  [["asia", "apac", "asia pacific"], ["AS", "OC"]],
  [["africa"], ["AF"]],
  [["oceania", "anz"], ["OC"]],
];
const ANYWHERE = ["anywhere", "worldwide", "global", "world", "remote", "international"];

// Remote vakansiyanın coğrafi şərtləri istifadəçinin seçdiyi ölkə/qitələrə uyğundurmu?
export function remoteGeoAllows(geo, allowedCountries, allowedContinents) {
  const list = (geo || []).map(norm).filter(Boolean);
  if (list.length === 0) return true;
  let anySpecific = false;
  for (const g of list) {
    const c = detectCountry(g);
    if (c) { anySpecific = true; if (allowedCountries.has(c)) return true; }
    for (const [words, conts] of REGION_WORDS) {
      if (words.some((w) => hasWord(g, w))) {
        anySpecific = true;
        if (conts.some((x) => allowedContinents.has(x))) return true;
      }
    }
  }
  // "Remote, US" -> konkret ölkə var, uyğun gəlmədi. Yalnız "Worldwide / Anywhere" kimi ümumi yazı keçir.
  return !anySpecific && list.some((g) => ANYWHERE.some((a) => hasWord(g, a)));
}

// ---------------------------------------------------------------- Vakansiya xüsusiyyətləri
/** @param {{title?: string, location?: string, description?: string, remote?: boolean, sourceMode?: string}} p */
export function detectWorkMode({ title, location, description, remote, sourceMode }) {
  if (sourceMode && ["remote", "hybrid", "onsite"].includes(sourceMode)) return sourceMode;
  const head = norm(`${title} ${location}`).replace(/\b(not|no|non)[ -]remote\b/g, " ");   // "ONSITE (not remote)"
  const desc = norm(String(description || "").slice(0, 4000));
  if (/\bhybrid\b|\bhybrydow|\bhybride?\b|\bteilweise remote\b/.test(head) || /\bhybrid(:| \(| (work|working|model|role|position|setup|schedule|arrangement|basis|mode)\b)|\b(is|fully|position is|role is) hybrid\b|\b[1-4] days? (a|per) week (in|at) (the|our) office\b|\bpraca hybrydowa\b|\bhybride arbeit\b/.test(desc)) return "hybrid";
  if (remote || /\bremote\b|\bzdaln|\bhome office\b|\bfully remote\b|\bwork from home\b/.test(head)) return "remote";
  return "onsite";
}

export function detectSeniority(title, description) {
  const t = norm(title);
  if (/\b(intern|internship|trainee|junior|jr\.?|entry[\s-]level|graduate|staz|stazysta|praktykant|mlodszy)\b/.test(t)) return "junior";
  if (/\b(senior|sr\.?|lead|principal|staff|head of|architect|starszy|expert)\b/.test(t)) return "senior";
  if (/\b(mid|middle|regular|intermediate|mid[\s-]level)\b/.test(t)) return "middle";
  const d = norm(String(description || "").slice(0, 3000));
  const years = d.match(/(\d{1,2})\+?\s*(?:-\s*\d+\s*)?(?:years|yrs|lat|jahre)/);
  if (years) {
    const n = Number(years[1]);
    if (n <= 1) return "junior";
    if (n >= 5) return "senior";
    return "middle";
  }
  return null;
}

export function detectEmploymentType(text, sourceValue) {
  const s = norm(sourceValue);
  if (/part[\s_-]?time|teilzeit/.test(s)) return "part_time";
  if (/full[\s_-]?time|vollzeit|permanent/.test(s)) return "full_time";
  const t = norm(String(text || "").slice(0, 3000));
  if (/\bpart[\s-]time\b|\bteilzeit\b|\bniepelny etat\b|\bczesc etatu\b/.test(t)) return "part_time";
  if (/\bfull[\s-]time\b|\bvollzeit\b|\bpelny etat\b/.test(t)) return "full_time";
  return null;
}

// Vakansiya mətninin dili: ən çox rast gəlinən köməkçi sözlərə görə.
const STOPWORDS = {
  en: ["the", "and", "you", "with", "for", "our", "will", "are", "experience", "team"],
  pl: ["i", "w", "na", "oraz", "z", "dla", "jest", "do", "doswiadczenie", "pracy"],
  de: ["und", "der", "die", "das", "mit", "fur", "wir", "sie", "ist", "erfahrung"],
  fr: ["et", "le", "la", "les", "des", "pour", "vous", "nous", "avec", "une"],
  es: ["y", "el", "los", "las", "para", "con", "una", "experiencia", "del", "por"],
  pt: ["e", "o", "os", "para", "com", "uma", "voce", "experiencia", "do", "nao"],
  it: ["e", "il", "di", "per", "con", "una", "che", "esperienza", "del", "della"],
  nl: ["en", "de", "het", "van", "een", "voor", "met", "je", "wij", "ervaring"],
};
export function detectLanguage(text) {
  const raw = String(text || "").slice(0, 5000);
  if (!raw.trim()) return null;
  const cyr = (raw.match(/[\u0400-\u04FF]/g) || []).length;
  if (cyr > raw.length * 0.2) return /[іїєґ]/i.test(raw) ? "uk" : "ru";
  if (/[ąęśźżćń]/i.test(raw) && (raw.match(/[ąęśźżćńł]/gi) || []).length > 5) return "pl";
  if ((raw.match(/ə/gi) || []).length > 5) return "az";   // bu hərf yalnız Azərbaycan dilindədir
  const words = norm(raw).split(/[^a-z]+/).filter(Boolean);
  if (words.length < 15) return null;
  const counts = {};
  const set = new Map();
  for (const [lang, list] of Object.entries(STOPWORDS)) for (const w of list) {
    if (!set.has(w)) set.set(w, []);
    set.get(w).push(lang);
  }
  for (const w of words) for (const lang of set.get(w) || []) counts[lang] = (counts[lang] || 0) + 1;
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 3 ? best[0] : null;
}

// Elanda müraciət e-poçtu. Saxta/servis ünvanları və müraciət üçün OLMAYAN ünvanlar (əlilliyi olan
// namizədlərə yardım, dələduzluq xəbərdarlığı, mətbuat...) götürülmür: CV səhv yerə getməsin.
const BAD_EMAIL = /(no-?reply|donotreply|example\.(com|org)|sentry|wixpress|\.(png|jpe?g|gif|svg|webp)$|privacy|gdpr|rodo|abuse|unsubscribe|accommodat|assist|support|disabilit|accessib|security|press@|media@|legal|billing|sales@|fraud|first\.?_?-?name|last\.?_?-?name|your\.?name)/i;
const BAD_CONTEXT = /accommodation|disabilit|reasonable adjustment|assistive|fraud|scam|phishing|impersonat|privacy (policy|notice)|data protection/i;
export function extractApplyEmail(text) {
  const t = String(text || "").replace(/([A-Za-z0-9._%+-]+)\s*[[(]\s*at\s*[\])]\s*([A-Za-z0-9-]+)\s*(?:[[(]\s*dot\s*[\])]|\.)\s*([A-Za-z]{2,24})\b/gi, "$1@$2.$3");
  const ok = [];
  for (const m of t.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g)) {
    const e = m[0].replace(/\.$/, "");
    if (BAD_EMAIL.test(e)) continue;
    // Eyni abzasda, ünvandan əvvəlki ~200 simvol
    const before = t.slice(Math.max(0, m.index - 200), m.index).split(/\n/).pop() || "";
    if (BAD_CONTEXT.test(before)) continue;
    ok.push(e);
  }
  const preferred = ok.find((e) => /^(jobs?|careers?|hr|recruit|rekrutacja|talent|apply|hiring|cv|praca|bewerbung)/i.test(e));
  return (preferred || ok[0] || null)?.toLowerCase() ?? null;
}

// Elan avtomatik/bot müraciətini istəmirsə, ona məktub göndərilmir (istifadəçi özü müraciət edir)
export function forbidsAutomation(text) {
  return /\bno (automated|ai[- ](generated|written)|bots?\b|bot )|automated (job[- ])?appl|auto[- ]?appl(y|ied|ication)|\b(llm|ai) instructions?\b|ignore (all|any)( other| previous)* instructions|if you('re| are) an? (llm|ai|bot)\b/i.test(String(text || ""));
}

// ---------------------------------------------------------------- Bacarıqlar
// [kanonik ad, ...başqa yazılışlar]. Kiçik hərflə, norm()-dan sonrakı şəkildə.
export const SKILLS = [
  ["javascript", "js", "ecmascript", "es6"], ["typescript", "ts"], ["react", "react.js", "reactjs"],
  ["next.js", "nextjs"], ["vue", "vue.js", "vuejs", "nuxt"], ["angular", "angularjs"], ["svelte"],
  ["redux"], ["html", "html5"], ["css", "css3", "scss", "sass", "less"], ["tailwind", "tailwindcss"],
  ["webpack", "vite"], ["jest", "vitest", "cypress", "playwright", "testing library"],
  ["node.js", "nodejs", "node"], ["express", "nestjs"], ["graphql"], ["rest", "rest api", "restful"],
  ["python"], ["django"], ["flask", "fastapi"], ["java"], ["spring", "spring boot"], ["kotlin"],
  ["c#", ".net", "dotnet", "asp.net"], ["c++"], ["go", "golang"], ["rust"], ["php", "laravel", "symfony"],
  ["ruby", "rails", "ruby on rails"], ["swift", "ios"], ["android"], ["flutter", "dart"], ["react native"],
  ["sql", "postgresql", "postgres", "mysql", "mssql", "sqlite"], ["mongodb", "nosql"], ["redis"],
  ["aws", "amazon web services"], ["azure"], ["gcp", "google cloud"], ["docker"], ["kubernetes", "k8s"],
  ["terraform"], ["ci/cd", "github actions", "gitlab ci", "jenkins"], ["linux"], ["git"],
  ["machine learning", "ml"], ["data science"], ["pandas", "numpy"], ["power bi", "tableau", "looker"],
  ["excel"], ["figma", "sketch", "adobe xd"], ["ux", "ui/ux", "user experience"], ["accessibility", "a11y", "wcag"],
  ["seo"], ["sem", "google ads", "ppc"], ["content marketing", "copywriting"], ["social media"],
  ["salesforce"], ["crm", "hubspot"], ["sap"], ["jira", "agile", "scrum"], ["project management", "pmp"],
  ["product management"], ["accounting", "bookkeeping"], ["customer support", "customer service"],
  ["sales", "b2b sales"], ["recruitment", "recruiting"], ["english"], ["polish", "polski"], ["german", "deutsch"],
];
// [termin, kanonik ad, tək sözdürmü] (sonuncu bir dəfə hesablanır)
const SKILL_TERMS = SKILLS.flatMap(([canon, ...alts]) => [canon, ...alts].map((t) => [norm(t), canon]))
  .sort((a, b) => b[0].length - a[0].length)
  .map(([term, canon]) => [term, canon, PLAIN_WORD.test(term)]);
// Bu qısa/çoxmənalı sözlər yalnız texniki kontekstdə sayılır ("go to", "node" və s. yanlış tapılmasın)
const AMBIGUOUS = new Set(["go", "node", "rest", "ts", "js", "ml", "less", "ux", "git", "sem"]);

export function extractSkills(text) {
  const t = norm(text);
  const out = new Set();
  // Mətn bir dəfə sözlərə bölünür: tək sözlük terminlər Set-də yoxlanır (sərhəd qaydası hasWord ilə eyni)
  const tokens = new Set(t.split(/[^\p{L}\p{N}]+/u));
  for (const [term, canon, plain] of SKILL_TERMS) {
    const has = () => (plain ? tokens.has(term) : hasWord(t, term));
    if (out.has(canon)) continue;
    if (AMBIGUOUS.has(term)) {
      // "Go" yalnız "Go developer", "Go/", "Golang" kimi; "node" yalnız "node.js" yanında və s.
      if (term === "go" && !/\bgo (developer|engineer|programming)\b|\bgo\/|\(go\)/.test(t)) continue;
      if (term === "node" && !/\bnode (developer|backend)\b/.test(t)) continue;
      if (["rest", "less", "sem", "git"].includes(term) && !has()) continue;
      if (["ts", "js", "ml", "ux"].includes(term) && !new RegExp(`(^|[\\s,(/])${term}([\\s,)/]|$)`).test(t)) continue;
    }
    if (has()) out.add(canon);
  }
  return [...out];
}

// ---------------------------------------------------------------- Uyğunluq faizi
const GENERIC = new Set(["developer", "engineer", "manager", "senior", "junior", "lead", "specialist", "intern",
  "mid", "middle", "head", "assistant", "consultant", "expert", "the", "and", "for", "regular", "programmer"]);
// Yaxın sahələr: "Frontend" axtaran "React Developer" vakansiyasını da görsün.
const FAMILIES = [
  ["frontend", "react", "vue", "angular", "javascript", "typescript", "ui developer", "web developer", "next.js", "svelte"],
  ["backend", "node.js", "java", "python", "golang", "php", "c#", ".net", "ruby", "api"],
  ["fullstack", "frontend", "backend"],
  ["mobile", "ios", "android", "flutter", "react native", "swift", "kotlin"],
  ["devops", "sre", "platform", "kubernetes", "cloud", "infrastructure"],
  ["data", "analyst", "analytics", "bi", "data science", "machine learning"],
  ["designer", "ux", "ui", "product designer", "figma"],
  ["qa", "tester", "test automation", "quality assurance"],
  ["marketing", "seo", "content", "growth", "social media", "ppc"],
];

// "Front-end" / "front end" = "frontend", "full stack" = "fullstack"
const joinStack = (s) => s.replace(/\b(front|back)[ -]end\b/g, "$1end").replace(/\bfull[ -]stack\b/g, "fullstack");

export function roleTerms(role) {
  const r = localize(joinStack(norm(role)));
  const words = r.split(/[\s/,]+/).filter((w) => w.length > 1);
  const specific = words.filter((w) => !GENERIC.has(w));
  const generic = words.filter((w) => GENERIC.has(w));
  const related = new Set();
  for (const fam of FAMILIES) if (specific.some((w) => fam.includes(w))) fam.forEach((f) => related.add(f));
  specific.forEach((w) => related.delete(w));
  return { role: r, specific, generic, related: [...related] };
}

/**
 * 0-100 uyğunluq faizi.
 *  - vəzifə adı (40), CV bacarıqları ilə üst-üstə düşmə (40), açar sözlər (20)
 * @param {{title: string, tags?: string[], description?: string}} job
 * @param {{role?: string, keywords?: string[], cvSkills?: string[]}} who
 * @returns {{score:number, matched:string[]}}
 */
export function scoreJob({ title, tags = [], description = "" }, { role = "", keywords = [], cvSkills = [] }) {
  const t = localize(joinStack(norm(title)));   // "Programista Frontend" = "developer frontend"
  const tagText = norm(tags.join(" "));
  const desc = norm(description);
  const rt = roleTerms(role);
  let score = 0;

  // 1) Vəzifə adı
  let roleScore = 0;
  if (rt.role && hasWord(t, rt.role)) roleScore = 40;
  else {
    if (rt.specific.length) roleScore += Math.round((rt.specific.filter((w) => hasWord(t, w)).length / rt.specific.length) * 30);
    if (roleScore === 0 && rt.related.some((w) => hasWord(t, norm(w)))) roleScore = 20;
    if (roleScore > 0) roleScore += Math.min(10, rt.generic.filter((w) => hasWord(t, w)).length * 5);
  }
  score += Math.min(40, roleScore);

  // 2) CV bacarıqları: vakansiyanın istədiyi bacarıqların neçəsi CV-də var
  const jobSkills = extractSkills(`${title} ${tags.join(" ")} ${description}`);
  const cvSet = new Set(cvSkills);
  const matched = jobSkills.filter((s) => cvSet.has(s));
  if (cvSkills.length) {
    if (jobSkills.length) score += Math.round((matched.length / Math.min(jobSkills.length, 8)) * 40);
  }
  score = Math.min(score, 80);

  // 3) İstifadəçinin açar sözləri
  let kw = 0;
  for (const k of keywords.map(norm).filter(Boolean)) {
    if (hasWord(t, k)) kw += 8;
    else if (hasWord(tagText, k)) kw += 5;
    else if (hasWord(desc, k)) kw += 3;
  }
  score += Math.min(20, kw);

  // CV yoxdursa, yalnız vəzifə və açar sözlər var: miqyası 100-ə uyğunlaşdırırıq
  if (!cvSkills.length) score = Math.round(score * (100 / 60));
  return { score: Math.max(0, Math.min(100, score)), matched: matched.slice(0, 12) };
}

// ---------------------------------------------------------------- Təkrarlar
// Eyni vakansiya müxtəlif saytlarda: vəzifə + şirkət (səviyyə sözləri və simvollar atılır).
export function dedupeKey(title, company) {
  const clean = (s) => norm(s).replace(/\(.*?\)/g, " ").replace(/\b(m\/w\/d|m\/f\/d|f\/m\/d|k\/m|w\/m\/d)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\b(gmbh|ltd|inc|llc|sp z o o|s a|sa|ag|bv|plc)\b/g, " ")
    .replace(/\s+/g, " ").trim();
  return `${clean(title)}|${clean(company)}`;
}

// ---------------------------------------------------------------- Valyuta
// 1 EUR = X valyuta. Ehtiyat (təxmini) kurslar: canlı kurs (ECB) alınmasa işlədilir.
/** @type {Record<string, number>} */
export const STATIC_RATES = {
  EUR: 1, USD: 1.08, GBP: 0.85, PLN: 4.3, CHF: 0.95, CAD: 1.5, AUD: 1.65, NZD: 1.8, SEK: 11.3, NOK: 11.6,
  DKK: 7.46, CZK: 25, HUF: 395, RON: 4.97, BGN: 1.96, AZN: 1.85, UAH: 45, TRY: 37, INR: 90, BRL: 6,
  MXN: 20, SGD: 1.45, ZAR: 20, JPY: 160, ILS: 4, AED: 3.97,
};

/** @param {number|null|undefined} amount @param {string|null|undefined} from @param {string|null|undefined} to @param {Record<string, number>} [rates] */
export function convertCurrency(amount, from, to, rates = STATIC_RATES) {
  if (amount == null) return null;
  const a = String(from || "").toUpperCase(), b = String(to || "").toUpperCase();
  if (!a || !b || a === b) return amount;
  if (!rates[a] || !rates[b]) return null;     // bilinməyən valyuta: müqayisə etmirik
  return Math.round((amount / rates[a]) * rates[b]);
}

// ---------------------------------------------------------------- Filtrlər
/**
 * İstifadəçinin filtrlərini bir obyektə yığır (job_profiles sətrindən).
 */
export function buildFilters(prof) {
  const countries = new Set((prof?.countries || []).map((c) => String(c).toUpperCase()));
  const continents = new Set((prof?.continents || []).map((c) => String(c).toUpperCase()));
  // Qitə seçilibsə, onun bütün ölkələri də keçərlidir
  for (const [code, , cont] of COUNTRIES) if (continents.has(cont)) countries.add(code);
  // Köhnə "locations" sahəsi: ölkə adları varsa onları da götür
  for (const l of String(prof?.locations || "").split(/[,;\n]+/)) {
    const c = detectCountry(l);
    if (c) countries.add(c);
  }
  for (const c of countries) { const k = continentOf(c); if (k) continents.add(k); }
  let workModes = new Set(prof?.work_modes || []);
  if (prof?.remote_only) workModes = new Set(["remote"]);   // "Yalnız remote" qutusu üstündür
  const worldwide = prof?.worldwide !== false && countries.size === 0;
  return {
    worldwide,
    countries, continents,
    cities: String(prof?.cities || "").split(/[,;\n]+/).map(norm).filter(Boolean),
    workModes,
    languages: new Set(prof?.languages || []),
    // Mənbələrin hamısı illik maaş verir: aylıq yazılıbsa illiyə çeviririk
    salaryMin: prof?.salary_min == null ? null : prof.salary_min * (prof?.salary_period === "month" ? 12 : 1),
    salaryMax: prof?.salary_max == null ? null : prof.salary_max * (prof?.salary_period === "month" ? 12 : 1),
    salaryCurrency: prof?.salary_currency ? String(prof.salary_currency).toUpperCase() : null,
    seniority: new Set(prof?.seniority || []),
    employmentTypes: new Set(prof?.employment_types || []),
  };
}

/**
 * Vakansiya filtrlərdən keçirmi? Keçmirsə səbəbi qaytarır (test və debug üçün).
 * job: { work_mode, country_code, location, geo[], language, seniority, employment_type,
 *        salary_min, salary_max, salary_currency }
 */
/** @param {any} job @param {ReturnType<typeof buildFilters>} f @param {Record<string, number>} [rates] */
export function filterReason(job, f, rates = STATIC_RATES) {
  if (f.workModes.size && !f.workModes.has(job.work_mode)) return "work_mode";

  if (!f.worldwide) {
    if (job.work_mode === "remote") {
      if (!remoteGeoAllows(job.geo, f.countries, f.continents)) return "location";
    } else {
      const loc = norm(job.location);
      const cityHit = f.cities.some((c) => hasWord(loc, c));
      if (f.cities.length && !cityHit) return "city";
      if (!cityHit && !(job.country_code && f.countries.has(job.country_code))) return "location";
    }
  } else if (f.cities.length && job.work_mode !== "remote") {
    if (!f.cities.some((c) => hasWord(norm(job.location), c))) return "city";
  }

  if (f.languages.size && job.language && !f.languages.has(job.language)) return "language";
  if (f.seniority.size && job.seniority && !f.seniority.has(job.seniority)) return "seniority";
  if (f.employmentTypes.size && job.employment_type && !f.employmentTypes.has(job.employment_type)) return "employment_type";

  // Maaş: vakansiyanın maaşı istifadəçinin valyutasına çevrilir (valyuta seçilməyibsə, eyni sayılır)
  const target = f.salaryCurrency || job.salary_currency;
  const jMin = convertCurrency(job.salary_min, job.salary_currency || target, target, rates);
  const jMax = convertCurrency(job.salary_max, job.salary_currency || target, target, rates);
  if (f.salaryMin != null && jMax != null && jMax < f.salaryMin) return "salary";
  if (f.salaryMax != null && jMin != null && jMin > f.salaryMax) return "salary";
  return null;
}
