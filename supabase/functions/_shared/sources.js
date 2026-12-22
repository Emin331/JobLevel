// JobLevel: vakansiya mənbələri (rəsmi açıq API-lər) və köməkçi funksiyalar.
// Həm Edge Function (Deno: find-jobs), həm də worker (Node) işlədir, ona görə adi JS-dir.
import { atsName } from "./ats.js";
import { scoreJob, STATIC_RATES } from "./matching.js";

// Deno-da Deno.env, Node-da process.env
// deno-lint-ignore no-explicit-any
const g = /** @type {any} */ (globalThis);
export const env = (k) => g.Deno?.env?.get(k) ?? g.process?.env?.[k];

export const UA = { "User-Agent": "JobLevel/2.0 (job search aggregator)" };
export const ADZUNA_COUNTRIES = ["at", "au", "be", "br", "ca", "ch", "de", "es", "fr", "gb", "in", "it", "mx", "nl", "nz", "pl", "sg", "us", "za"];
export const ADZUNA_WORLDWIDE = ["us", "gb", "de", "pl", "nl", "ca"];
// Adzuna maaşı ölkənin öz valyutasında verir
/** @type {Record<string, string>} */
export const ADZUNA_CURRENCY = {
  at: "EUR", be: "EUR", de: "EUR", es: "EUR", fr: "EUR", it: "EUR", nl: "EUR", au: "AUD", br: "BRL",
  ca: "CAD", ch: "CHF", gb: "GBP", in: "INR", mx: "MXN", nz: "NZD", pl: "PLN", sg: "SGD", us: "USD", za: "ZAR",
};

/**
 * @typedef {{source: string, id: string, title: string, company: string, url: string, description: string,
 *   tags: string[], remote: boolean, location: string, geo: string[], created: number, country?: string|null,
 *   employment?: string|null, seniority?: string|null, salaryMin?: number|null, salaryMax?: number|null,
 *   currency?: string|null}} Raw
 * geo: remote iş üçün icazə verilən ölkə/bölgələr (boş = məhdudiyyət yoxdur); created: saniyə
 */

/** @param {string} html */
export function toText(html) {
  const decode = (/** @type {string} */ s) => s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  return decode(decode(html ?? ""))
    // Müraciət formasının linki mətndə qalsın (href silinəndə itirdi)
    .replace(/<a\b[^>]*?href=["'](https:\/\/[^"']+)["'][^>]*>/gi, (m, u) => (atsName(u) ? ` ${u} ` : m))
    .replace(/<\s*(br|\/p|\/li|\/h\d|\/div)\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
}

export const words = (/** @type {string|null|undefined} */ s) =>
  (s ?? "").toLowerCase().split(/[,;\n]+/).map((w) => w.trim()).filter((w) => w.length > 1);
export const num = (/** @type {any} */ v) => (v == null || v === "" || isNaN(Number(v)) || Number(v) <= 0 ? null : Math.round(Number(v)));

export async function getJson(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

// Canlı valyuta kursu (Avropa Mərkəzi Bankı, frankfurter.dev, açar tələb etmir). Alınmasa təxmini cədvəl.
/** @returns {Promise<Record<string, number>>} */
export async function getRates() {
  try {
    const body = await getJson("https://api.frankfurter.dev/v1/latest?base=EUR");
    if (body?.rates) return { ...STATIC_RATES, ...body.rates, EUR: 1 };
  } catch { /* ehtiyat cədvəl */ }
  return STATIC_RATES;
}

// ---------- Mənbələr ----------
/** @returns {Promise<Raw[]>} */
export async function fromAdzuna(query, codes, city) {
  const id = env("ADZUNA_APP_ID"), key = env("ADZUNA_APP_KEY");
  if (!id || !key || !query) return [];
  /** @type {Raw[]} */ const out = [];
  await Promise.all(codes.map(async (cc) => {
    const qs = new URLSearchParams({ app_id: id, app_key: key, what: query, results_per_page: "50", "content-type": "application/json" });
    if (city) qs.set("where", city);
    const body = await getJson(`https://api.adzuna.com/v1/api/jobs/${cc}/search/1?${qs}`).catch(() => null);
    for (const j of body?.results ?? []) out.push({
      source: "adzuna", id: String(j.id), title: j.title, company: j.company?.display_name ?? "",
      url: j.redirect_url, description: j.description ?? "", tags: [j.category?.label].filter(Boolean),
      remote: false, location: j.location?.display_name ?? "", geo: [],
      created: Math.floor(new Date(j.created).getTime() / 1000) || 0,
      country: cc === "gb" ? "GB" : cc.toUpperCase(),
      employment: j.contract_time ?? null,
      salaryMin: num(j.salary_min), salaryMax: num(j.salary_max), currency: ADZUNA_CURRENCY[cc] ?? null,
    });
  }));
  return out;
}

/** @param {number[]} [pages] buludda hər çağırış bir səhifə; default: 1-3  @returns {Promise<Raw[]>} */
export async function fromArbeitnow(pages = [1, 2, 3]) {
  /** @type {Raw[]} */ const out = [];
  for (const page of pages) {
    const body = await getJson(`https://www.arbeitnow.com/api/job-board-api?page=${page}`);
    for (const j of body.data ?? []) out.push({
      source: "arbeitnow", id: j.slug, title: j.title, company: j.company_name, url: j.url,
      description: j.description, tags: j.tags ?? [], remote: !!j.remote,
      location: j.location ?? "", geo: [], created: j.created_at,
      employment: (j.job_types ?? []).join(" "),
    });
    if (!body.links?.next) break;
  }
  return out;
}

/** @returns {Promise<Raw[]>} */
export async function fromHimalayas(query, countryNames) {
  if (!query) return [];
  /** @type {Raw[]} */ const out = [];
  const targets = countryNames.length ? countryNames.slice(0, 3) : [""];
  for (const c of targets) {
    for (let page = 1; page <= 3; page++) {
      const qs = new URLSearchParams({ q: query, page: String(page) });
      if (c) qs.set("country", c);
      const body = await getJson(`https://himalayas.app/jobs/api/search?${qs}`);
      const jobs = body.jobs ?? [];
      for (const j of jobs) {
        const geo = j.locationRestrictions ?? [];
        out.push({
          source: "himalayas", id: j.guid || j.applicationLink, title: j.title, company: j.companyName,
          url: j.applicationLink, description: j.description || j.excerpt || "",
          tags: [...(j.categories ?? [])], remote: true,
          location: geo.length === 0 ? "Worldwide" : geo.length > 3 ? `${geo.slice(0, 3).join(", ")}…` : geo.join(", "),
          geo, created: Number(j.pubDate) || 0,
          employment: j.employmentType ?? null,
          seniority: (j.seniority ?? []).join(" "),
          salaryMin: num(j.minSalary), salaryMax: num(j.maxSalary), currency: j.currency ?? null,
        });
      }
      if (jobs.length < 20) break;
    }
  }
  return out;
}

/** @returns {Promise<Raw[]>} */
export async function fromRemoteOK() {
  const body = await getJson("https://remoteok.com/api");
  return (Array.isArray(body) ? body.slice(1) : []).filter((j) => j && j.id).map((j) => ({
    source: "remoteok", id: String(j.id), title: j.position, company: j.company, url: j.url,
    description: j.description ?? "", tags: j.tags ?? [], remote: true,
    location: j.location || "Remote", geo: j.location ? [j.location] : [], created: Number(j.epoch) || 0,
    salaryMin: num(j.salary_min), salaryMax: num(j.salary_max), currency: j.salary_min ? "USD" : null,
  }));
}

/** @returns {Promise<Raw[]>} */
export async function fromJobicy(tag) {
  const qs = new URLSearchParams({ count: "50" });
  if (tag) qs.set("tag", tag);
  const body = await getJson(`https://jobicy.com/api/v2/remote-jobs?${qs}`);
  return (body.jobs ?? []).map((j) => ({
    source: "jobicy", id: String(j.id), title: j.jobTitle, company: j.companyName, url: j.url,
    description: j.jobDescription || j.jobExcerpt || "", tags: [...(j.jobIndustry ?? [])],
    remote: true, location: j.jobGeo || "Remote", geo: j.jobGeo ? [j.jobGeo] : [],
    created: Math.floor(new Date(j.pubDate).getTime() / 1000) || 0,
    employment: (j.jobType ?? []).join(" "), seniority: j.jobLevel ?? null,
    salaryMin: num(j.annualSalaryMin), salaryMax: num(j.annualSalaryMax), currency: j.salaryCurrency ?? null,
  }));
}

// ---------- Hacker News "Ask HN: Who is hiring?" (rəsmi açıq API: hn.algolia.com) ----------
// Hər ay şirkətlər özləri yazır, çoxu müraciət e-poçtunu göstərir. Birinci sətir: Şirkət | Vəzifə | REMOTE (EU) | ...
/** @param {any} hit @param {string} role @returns {Raw|null} */
export function parseHnJob(hit, role) {
  const text = toText(String(hit?.comment_text ?? "").replace(/<p>/g, "\n\n").replace(/&#x2F;/gi, "/").replace(/&#x27;/gi, "'"));
  const head = text.split("\n")[0].trim();
  const parts = head.split(/\s*\|\s*|\s+--\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3 || /seeking (work|freelanc)|who wants to be hired/i.test(head)) return null;
  const clean = (/** @type {string} */ s) => s.replace(/\(?https?:\/\/\S+/g, "").replace(/\(\s*\)/g, "").replace(/^[\s*•-]+|[\s*(]+$/g, "").trim();
  const company = clean(parts[0]);
  if (!company || company.length > 80) return null;
  const isMeta = (/** @type {string} */ s) => !clean(s) || /^(fully |100% )?(remote|on-?site|hybrid|full[- ]?time|part[- ]?time|contract|intern|visa|equity|seed|series)\b|^[\W\d]*[$€£]|https?:/i.test(s);
  const titles = parts.slice(1).filter((p) => !isMeta(p)).flatMap((p) => p.replace(/\([^)]*\)/g, "").split(/\s*,\s*|\s+(?:and|&|\+)\s+/)).map(clean)
    .filter((p) => p.length > 2 && p.length <= 90 && /engineer|developer|front|full[- ]?stack|designer|programmer|manager|analyst|\bqa\b|devops|software/i.test(p));
  if (!titles.length) return null;
  const best = titles.map((title) => ({ title, s: scoreJob({ title }, { role }).score })).sort((a, b) => b.s - a.s)[0].title;
  const remote = /\bremote\b/i.test(head) && !/\b(no|not) remote\b|remote most of/i.test(head);
  // Remote-un ölkə şərti: "REMOTE (US/EU)", "Remote, US only", "US Remote"
  /** @type {string[]} */ const geo = [];
  if (remote) {
    const m = head.match(/remote\s*\(([^)]{2,60})\)/i);
    if (m) geo.push(...m[1].split(/\s*(?:\/|,|\bor\b|\band\b|&)\s*/).filter(Boolean));
    else for (const p of parts.slice(1)) if (/remote/i.test(p) && p.length < 50) {
      // "San Francisco / Singapore / REMOTE": remote ayrıca variantdır, şəhər şərt deyil
      if (/(?:\/|,|\bor\b)\s*(?:fully )?remote\s*$|^\s*remote\s*(?:\/|,?\s*\bor\b)/i.test(p)) continue;
      const rest = p.replace(/remote|only|fully|100%|within|based|[(),:-]/gi, " ").trim();
      if (rest) geo.push(rest);
    }
    if (geo.some((g) => /anywhere|worldwide|global/i.test(g))) geo.splice(0, geo.length, "Worldwide");
    const only = text.match(/\b(US|U\.S\.|USA|Canada|UK|India)[- ](?:only|citizens?|persons?|work authorization)\b/i);
    if (only && !/anywhere|worldwide|global/i.test(geo.join(" "))) { geo.length = 0; geo.push(only[1]); }
  }
  const place = parts.slice(1).find((p) => /remote|on-?site|hybrid/i.test(p)) ?? "";
  return {
    source: "hn", id: String(hit.objectID), title: best, company, url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
    description: text, tags: [], remote, location: remote ? (geo.length ? `Remote (${geo.join(", ")})` : "Remote") : clean(place),
    geo, created: Number(hit.created_at_i) || 0,
  };
}

/** @param {string} role @param {number} [month] 1 = bu ay, 2 = əvvəlki ay  @returns {Promise<Raw[]>} */
export async function fromHN(role, month = 1) {
  const api = "https://hn.algolia.com/api/v1/search_by_date";
  const st = await getJson(`${api}?tags=story,author_whoishiring&hitsPerPage=6`);
  const story = (st.hits ?? []).filter((/** @type {any} */ h) => /who is hiring/i.test(h.title ?? ""))[month - 1];
  if (!story) return [];
  const body = await getJson(`${api}?tags=comment,story_${story.objectID}&hitsPerPage=1000&attributesToRetrieve=comment_text,parent_id,created_at_i,objectID&attributesToHighlight=`);
  return (body.hits ?? []).filter((/** @type {any} */ h) => String(h.parent_id) === String(story.objectID))
    .map((/** @type {any} */ h) => parseHnJob(h, role)).filter((/** @type {Raw|null} */ j) => j !== null);
}
