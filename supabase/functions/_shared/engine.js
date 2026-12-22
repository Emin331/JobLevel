// JobLevel mənbə mühərriki: rəsmi API/RSS-dən vakansiya yığır, vahid formata çevirir, bazaya yazır.
// Yalnız bazada "automatic + enabled" olan mənbələr oxunur. CAPTCHA / giriş / bot qoruması yan keçilmir:
// belə cavab gəlsə, mənbə "xəta" sayılır. Node və Deno-da işləyir.
import { countryInfo, dedupeKey, detectCountry, detectEmploymentType, detectWorkMode, extractApplyEmail, forbidsAutomation, norm } from "./matching.js";
import { localize, roleQueries } from "./langs.js";
import { poolRegex } from "./terms.js";
import { num, toText } from "./sources.js";

export const BOT_UA = { "User-Agent": "JobLevelBot/1.0 (job aggregator; official feeds only)", "Accept": "application/json, application/rss+xml, application/xml, text/xml, */*" };
export const MAX_ITEMS = 250;            // bir sinxronizasiyada ən çox (ən yenilər)
const MAX_BYTES = 2_500_000;             // böyük feed-in yalnız əvvəli oxunur (Edge CPU/yaddaş limiti)
const DESC_MAX = 6000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SourceError extends Error {
  constructor(code, retry = false, waitMs = 0) { super(code); this.retry = retry; this.waitMs = waitMs; }
}

/** Yalnız açıq internet ünvanları (admin yeni sayt əlavə edəndə daxili şəbəkəyə sorğu getməsin) */
export function safeUrl(u) {
  let x; try { x = new URL(u); } catch { return null; }
  if (!/^https?:$/.test(x.protocol) || x.username || x.password || (x.port && !["80", "443"].includes(x.port))) return null;
  const h = x.hostname.toLowerCase();
  if (!h.includes(".") || h.startsWith("[") || /^[\d.]+$/.test(h) || /(^|\.)(localhost|local|internal|localdomain|test|home|lan|arpa)$/.test(h)) return null;
  return x;
}

/** Mətni limitlə oxuyur; yönləndirmələrin hər biri ayrıca yoxlanır. */
export async function fetchText(url, { fetchFn = fetch, headers = {}, maxBytes = MAX_BYTES, timeoutMs = 20000 } = {}) {
  let r, u = url;
  for (let hop = 0; ; hop++) {
    if (!safeUrl(u)) throw new SourceError("bad_url");
    try {
      r = await fetchFn(u, { headers: { ...BOT_UA, ...headers }, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) { throw new SourceError(e?.name === "TimeoutError" ? "timeout" : "network", true); }
    const loc = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (!loc) break;
    await r.body?.cancel();
    if (hop >= 5) throw new SourceError("too_many_redirects");
    const next = new URL(loc, u);
    if (next.origin !== new URL(u).origin) headers = {};      // token başqa sayta getməsin
    u = next.href;
  }
  if (!r.ok) {
    await r.body?.cancel();
    const wait = Math.min(20, Number(r.headers.get("retry-after")) || 0) * 1000;
    throw new SourceError(`http_${r.status}`, r.status === 429 || r.status >= 500, wait);
  }
  const chunks = []; let size = 0, cut = false;
  for await (const c of r.body) { chunks.push(c); size += c.length; if (size >= maxBytes) { cut = true; break; } }
  const buf = new Uint8Array(size); let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  const headTxt = new TextDecoder("latin1").decode(buf.subarray(0, 200));
  const cs = (r.headers.get("content-type")?.match(/charset=["']?([\w-]+)/i)?.[1] || headTxt.match(/encoding=["']([\w-]+)/i)?.[1] || "utf-8").toLowerCase();
  let dec; try { dec = new TextDecoder(cs); } catch { dec = new TextDecoder(); }
  return { text: dec.decode(buf), url: u, status: r.status, contentType: r.headers.get("content-type") || "", cut };
}

/** Məhdud retry: yalnız müvəqqəti xətalarda, ən çox 3 cəhd (1 san, 3 san fasilə). */
export async function withRetry(fn, { tries = 3, pause = sleep } = {}) {
  for (let i = 1; ; i++) {
    try { return { value: await fn(), attempts: i }; }
    catch (e) {
      if (i >= tries || !(e instanceof SourceError) || !e.retry) { e.attempts = i; throw e; }
      await pause(e.waitMs || (i === 1 ? 1000 : 3000));
    }
  }
}

// ---------------------------------------------------------------- RSS / Atom
const decodeX = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => cp(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => cp(+d))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const cp = (n) => { try { return String.fromCodePoint(n); } catch { return ""; } };
function tag(x, name) {
  const m = x.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  if (!m) return "";
  const c = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (c ? c[1] : decodeX(m[1])).trim();
}
const plainText = (h) => toText(decodeX(h).replace(/<(div|tr|h\d)[\s>]/gi, "\n$&")).replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, "").trim();

/** prefer: başlığı buna uyan elanlar əvvəl (minlərlə elanlı feed-də istifadəçiyə lazım olanlar itməsin) */
export function parseFeed(xml, max = MAX_ITEMS, prefer = null) {
  const out = [];
  let blocks = [...xml.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/g)].map((m) => m[0]);
  if (prefer && blocks.length > max) {
    const hit = [], rest = [];
    for (const b of blocks) (prefer.test(b.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") ? hit : rest).push(b);
    blocks = [...hit, ...rest];
  }
  for (const x of blocks) {
    const link = tag(x, "link") || x.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)/i)?.[1] || x.match(/<link[^>]*href=["']([^"']+)/i)?.[1] || "";
    out.push({
      title: plainText(tag(x, "title")).replace(/\s+/g, " "), link: decodeX(link).trim(), guid: tag(x, "guid") || tag(x, "id"),
      html: tag(x, "content:encoded") || tag(x, "description") || tag(x, "summary") || tag(x, "content"),
      date: tag(x, "pubDate") || tag(x, "dc:date") || tag(x, "published") || tag(x, "updated"), expires: tag(x, "expires_at"),
      company: tag(x, "company") || tag(x, "author"), creator: tag(x, "dc:creator"), region: tag(x, "region"), type: tag(x, "type"),
      cats: [...x.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi)].map((c) => plainText(c[1].replace(/<!\[CDATA\[|\]\]>/g, ""))).filter(Boolean),
    });
    if (out.length >= max) break;
  }
  return out;
}

const COMPANY = /(?:^|\n|\s{2})\s*(?:empresa|employer|poslodavac|company|entreprise|firma|arbeitgeber)\s*:\s*([^\n]{2,90})/i;
const PLACE = /(?:^|\n|\s{2})\s*(?:poblaci[oó]n|localidade|location|mjesto rada|lieu|zona|ort|city)\s*:\s*([^\n]{2,90})/i;
const MODE = /(?:^|\n)\s*(?:modelo de trabalho|work ?mode|modalidad)\s*:\s*([^\n]{2,40})/i;
const SALARY = /(?:salary|salario|sal[aá]rio anual|gehalt)\s*:\s*([^\n]{3,60})/i;

/** "CHF 115'000 - 130'000", "$60,000.00 to $80,000.00 annually" -> {min,max,currency}. Saatlıq/aylıq nəzərə alınmır. */
export function parseSalary(s) {
  if (!s || /hour|hora|stunde|month|mes\b|monat/i.test(s)) return {};
  const cur = /CHF/.test(s) ? "CHF" : /£|GBP/.test(s) ? "GBP" : /€|EUR/.test(s) ? "EUR" : /PLN|zł/.test(s) ? "PLN" : /CAD/.test(s) ? "CAD" : /\$|USD/.test(s) ? "USD" : null;
  const n = [...s.matchAll(/\d[\d.,' ]*\d/g)].map((m) => Number(m[0].replace(/[.,]\d{1,2}$/, "").replace(/[^\d]/g, ""))).filter((v) => v >= 5000 && v < 2_000_000);
  return cur && n.length ? { min: n[0], max: n[1] ?? n[0], cur } : {};
}

// Başlıqdan şirkəti ayırmaq: hər saytın öz yazılışı (config.title)
function splitTitle(title, how) {
  let m;
  if (how === "at_salary") { m = title.match(/^(.*?)\s@\s(.*?)(?:\s*\[(.*)\])?$/); return m ? { title: m[1], company: m[2], salary: m[3] } : { title }; }
  if (how === "at") { m = title.match(/^(.*)\s@\s(.*)$/); return m ? { title: m[1], company: m[2] } : { title }; }
  if (how === "at_word") { m = title.match(/^(.*)\sat\s(.*)$/i); return m ? { title: m[1], company: m[2] } : { title }; }
  if (how === "comma") { m = title.match(/^(.*),\s([^,]+)$/); return m ? { title: m[1], company: m[2] } : { title }; }
  if (how === "colon") { m = title.match(/^([^:]{2,80}):\s(.*)$/); return m ? { title: m[2], company: m[1] } : { title }; }
  if (how === "dash") { m = title.match(/^(.*)\s[–-]\s([^–]+)$/); return m ? { title: m[1], company: m[2] } : { title }; }
  if (how === "pipe_loc") { m = title.match(/^(.*?)\s*\|\s*([^|]+)$/); return m ? { title: m[1], place: m[2] } : { title }; }
  return { title };
}

const iso = (d) => { const t = typeof d === "number" ? d * 1000 : Date.parse(d || ""); return Number.isFinite(t) && t > 0 ? new Date(Math.min(t, Date.now())).toISOString() : null; };
const isoFuture = (d) => { const t = Date.parse(d || ""); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

function fromRss(xml, src, prefer) {
  const cfg = src.config || {};
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml.slice(0, 3000))) throw new SourceError("not_a_feed");
  return parseFeed(xml, MAX_ITEMS, prefer).filter((i) => i.link && (!cfg.link || i.link.includes(cfg.link))).map((i) => {
    const s = splitTitle(i.title, cfg.title);
    const text = plainText(i.html);
    const sal = parseSalary(s.salary || text.match(SALARY)?.[1]);
    const place = (s.place || text.match(PLACE)?.[1] || i.region || "").trim();
    const url = new URL(i.link, src.feed_url); for (const k of [...url.searchParams.keys()]) if (k.startsWith("utm_")) url.searchParams.delete(k);
    return {
      id: i.guid && i.guid.length < 200 && !i.guid.startsWith("http") ? i.guid : url.origin + url.pathname + url.search,
      title: s.title, company: s.company || (src.domain?.startsWith(i.company.toLowerCase()) ? "" : i.company) || text.match(COMPANY)?.[1] || (cfg.creator ? i.creator : ""), url: url.href, text, tags: i.cats,
      place, remote: cfg.remote || /\bremote\b/i.test(`${place} ${i.title}`) || /-remote(-\d+)?$/.test(url.pathname),
      mode: text.match(MODE)?.[1], geo: cfg.remote && place ? [place] : null, type: i.type, posted: iso(i.date), expires: isoFuture(i.expires),
      salaryMin: sal.min, salaryMax: sal.max, currency: sal.cur,
    };
  });
}

// ---------------------------------------------------------------- API-lər
const parse = (t) => { try { return JSON.parse(t); } catch { throw new SourceError("bad_json"); } };
/** "Remote, Canada; Remote, United States" -> ["Canada","United States"]; "Remote" -> [] (məhdudiyyət yazılmayıb) */
export const geoOf = (s) => [...new Set(String(s ?? "").split(/[;,|/()]| - /).map((x) => x.replace(/\b(fully |100% )?(remote|home[ -]based|only|based)\b/gi, " ").replace(/\s+/g, " ").trim()).filter((x) => x.length > 1))];
const REMOTE_PLACE = /\bremote\b|home[ -]based/i;
// Vəzifəyə uyğun başlıqlar; vəzifə yazılmayıbsa hamısı
const wanted = (ctx, list, title, max) => (ctx.prefer ? list.filter((j) => ctx.prefer.test(title(j) ?? "")) : list).slice(0, max);

const ADAPTERS = {
  // Şirkətlərin rəsmi açıq vakansiya API-ləri (açar tələb etmir). Müraciət forması həmin platformadadır: SAYTLAR.cmd doldurur.
  // Greenhouse: siyahı kiçikdir, mətn yalnız uyğun başlıqlar üçün ayrıca alınır
  greenhouse: async (ctx) => {
    const list = parse((await ctx.get(ctx.url)).text).jobs ?? [];
    const token = ctx.url.match(/\/boards\/([\w-]+)\//)?.[1];
    const out = [];
    for (const j of wanted(ctx, list, (x) => x.title, 25)) {
      let text = "";
      try { text = toText(parse((await ctx.get(`${ctx.url}/${j.id}`)).text).content); } catch { /* mətnsiz qalır */ }
      const place = j.location?.name ?? "", remote = REMOTE_PLACE.test(`${place} ${j.title}`);
      out.push({ id: j.id, title: j.title, company: j.company_name || ctx.src.name, url: `https://job-boards.greenhouse.io/${token}/jobs/${j.id}`, text, tags: [], place, remote,
        geo: remote ? geoOf(place) : [], posted: iso(j.first_published || j.updated_at), expires: isoFuture(j.application_deadline) });
    }
    return out;
  },
  ashby: async (ctx) => wanted(ctx, (parse((await ctx.get(ctx.url)).text).jobs ?? []).filter((/** @type {any} */ j) => j.isListed !== false), (j) => j.title, 60).map((/** @type {any} */ j) => {
    const places = [j.location, ...(j.secondaryLocations ?? []).map((/** @type {any} */ l) => l.location)].filter(Boolean);
    const remote = j.workplaceType ? j.workplaceType === "Remote" : !!j.isRemote;
    return { id: j.jobUrl, title: j.title, company: ctx.src.name, url: j.jobUrl, text: j.descriptionPlain || toText(j.descriptionHtml), tags: [j.department, j.team].filter(Boolean), place: places.join("; "),
      remote, mode: j.workplaceType, geo: remote ? places.flatMap(geoOf) : [], type: j.employmentType === "FullTime" ? "full time" : j.employmentType === "PartTime" ? "part time" : "", posted: iso(j.publishedAt) };
  }),
  // Lever: robots.txt sorğular arası 1 saniyə istəyir
  lever: async (ctx) => {
    const all = [];
    for (let skip = 0; skip < 300; skip += 100) {
      if (skip) await (ctx.pause ?? sleep)(1100);
      const page = parse((await ctx.get(`${ctx.url}&limit=100&skip=${skip}`)).text);
      if (!Array.isArray(page)) throw new SourceError("bad_json");
      all.push(...page); if (page.length < 100) break;
    }
    return wanted(ctx, all, (j) => j.text, 60).map((j) => {
      const place = (j.categories?.allLocations ?? [j.categories?.location]).filter(Boolean).join("; "), remote = j.workplaceType === "remote";
      const name = countryInfo(j.country)?.name;
      return { id: j.id, title: j.text, company: ctx.src.name, url: j.hostedUrl, text: [j.descriptionPlain, ...(j.lists ?? []).map((/** @type {any} */ l) => `${l.text}\n${toText(l.content)}`), j.additionalPlain].filter(Boolean).join("\n"),
        tags: [j.categories?.team].filter(Boolean), place, remote, mode: j.workplaceType, geo: remote ? [...new Set([...geoOf(place), ...(name ? [name] : [])])] : [], type: j.categories?.commitment ?? "", posted: j.createdAt ? iso(j.createdAt / 1000) : null };
    });
  },
  rss: (ctx) => ctx.get(ctx.url).then((r) => fromRss(r.text, ctx.src, ctx.prefer)),
  jobtech: async (ctx) => (parse((await ctx.get(ctx.url)).text).hits ?? []).map((/** @type {any} */ j) => ({
    id: j.id, title: j.headline, company: j.employer?.name, url: j.webpage_url, text: j.description?.text ?? "", tags: [j.occupation?.label].filter(Boolean),
    place: j.workplace_address?.municipality ?? "", remote: /distans/i.test(j.workplace_model?.label ?? ""), email: j.application_details?.email,
    posted: iso(j.publication_date), expires: isoFuture(j.application_deadline), type: /heltid/i.test(j.working_hours_type?.label ?? "") ? "full time" : "",
  })),
  // NAV: açıq token sənədləşdirilib (navikt.github.io/pam-stilling-feed). Siyahı + ən yeni 25 elanın mətni.
  nav: async (ctx) => {
    const token = (await ctx.get("https://pam-stilling-feed.nav.no/api/publicToken")).text.trim().split(/\s+/).pop();
    const h = { Authorization: `Bearer ${token}` };
    const base = "https://pam-stilling-feed.nav.no";
    // Son səhifə qısa ola bilər: son 2 günün axınını götürürük
    const since = new Date(Date.now() - 2 * 864e5).toUTCString();
    const page = parse((await ctx.get(`${base}/api/v1/feed`, { ...h, "If-Modified-Since": since })).text);
    const items = (page.items ?? []).filter((/** @type {any} */ i) => i._feed_entry?.status === "ACTIVE").slice(-MAX_ITEMS).reverse();
    const detail = new Map();
    await Promise.all(items.slice(0, 25).map(async (/** @type {any} */ i) => {
      try { detail.set(i.id, parse((await ctx.get(base + i.url, h)).text).ad_content); } catch { /* mətnsiz qalır */ }
    }));
    return items.map((/** @type {any} */ i) => {
      const d = detail.get(i.id), e = i._feed_entry;
      return { id: e.uuid, title: e.title, company: e.businessName, url: `https://arbeidsplassen.nav.no/stillinger/stilling/${e.uuid}`, text: d?.description ? toText(d.description) : "",
        tags: [], place: e.municipal ?? "", remote: false, posted: iso(d?.published || i.date_modified), expires: isoFuture(d?.expires) };
    });
  },
  remotive: async (ctx) => (parse((await ctx.get(ctx.url)).text).jobs ?? []).map((/** @type {any} */ j) => ({
    id: j.id, title: j.title, company: j.company_name, url: j.url, text: toText(j.description), tags: j.tags ?? [], place: j.candidate_required_location ?? "",
    remote: true, geo: String(j.candidate_required_location ?? "").split(",").map((s) => s.trim()).filter(Boolean), type: j.job_type, posted: iso(j.publication_date),
  })),
  workingnomads: async (ctx) => parse((await ctx.get(ctx.url)).text).map((/** @type {any} */ j) => ({
    id: j.url, title: j.title, company: j.company_name, url: j.url, text: toText(j.description), tags: String(j.tags ?? "").split(","), place: j.location ?? "",
    remote: true, geo: String(j.location ?? "").split(",").map((s) => s.trim()).filter(Boolean), posted: iso(j.pub_date),
  })),
  fourday: async (ctx) => (parse((await ctx.get(ctx.url)).text).jobs ?? []).map((/** @type {any} */ j) => ({
    id: j.id_str, title: j.title, company: j.company_name ?? j.company?.name ?? "", url: j.url, text: toText(j.description), tags: (j.filters ?? []).map((/** @type {any} */ f) => f.label),
    place: j.location_original || [j.location_city, j.location_country].filter(Boolean).join(", "), remote: !!j.is_remote, geo: j.is_remote ? [j.location_country || j.location_continent].filter(Boolean) : [],
    posted: iso(j.posted),
  })),
};
export const ADAPTER_IDS = Object.keys(ADAPTERS);

const CATS = [
  ["it", /developer|software|frontend|backend|fullstack|devops|programmer|\bit\b|\bqa\b|data (scientist|engineer|analyst)|cloud|cyber|sysadmin|react|java|python|разработ|програм|informati/],
  ["design", /design|\bux\b|\bui\b|graphic/], ["marketing", /marketing|\bseo\b|content|social media|маркет/], ["sales", /sales|vend|verkauf|selger|account executive|commercial|prodaj|продаж/],
  ["finance", /accountant|finance|audit|bank|bookkeep|tax|contab|financ|бухгалт/], ["health", /nurse|doctor|medical|pharm|health|clinic|dent|medic|врач|sykepleier/],
  ["education", /teacher|tutor|professor|lecturer|instructor|school|учител/], ["engineering", /engineer|mechanic|electric|technician|tecnic|civil|konstrukt|elektro/],
  ["logistics", /driver|warehouse|logist|transport|courier|delivery|almac|chauff/], ["hospitality", /chef|cook|hotel|waiter|kitchen|restaurant|housekeep|cocin/],
  ["admin", /assistant|office|secretar|reception|clerk|admin|human resources|recruit/],
];
export function categoryOf(title) { const t = localize(norm(title)); return CATS.find(([, re]) => re.test(t))?.[0] ?? "other"; }

/** Adapterin nəticəsi -> bazadakı vahid format */
export function toRow(j, src) {
  const title = String(j.title ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const u = safeUrl(j.url);
  if (!title || !u || !j.id) return null;
  const only = src.countries?.length === 1 ? src.countries[0] : null;
  const text = String(j.text ?? "");
  const place = String(j.place ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const mode = /h[ií]brid|hybrid/i.test(j.mode ?? "") ? "hybrid" : /remot/i.test(j.mode ?? "") ? "remote" : detectWorkMode({ title, location: place, description: text, remote: !!j.remote });
  const country = only ?? (mode === "remote" ? null : detectCountry(place));
  // Ölkə saytındakı remote iş, başqa cür yazılmayıbsa, həmin ölkə üçündür
  const geo = j.geo ?? (mode === "remote" && only ? [countryInfo(only)?.name ?? only] : []);
  const mail = j.email && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(j.email) ? j.email.toLowerCase() : extractApplyEmail(text);
  const company = String(j.company ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || null;
  return {
    external_id: String(j.id).slice(0, 400), title, company, url: u.href, description: text.slice(0, DESC_MAX),
    tags: (j.tags ?? []).map((t) => String(t).trim()).filter(Boolean).slice(0, 25), country_code: country, location: place || null,
    geo: geo.slice(0, 30), work_mode: mode, employment_type: detectEmploymentType(text, j.type ?? ""), category: categoryOf(title),
    salary_min: num(j.salaryMin), salary_max: num(j.salaryMax), salary_currency: j.currency ?? null,
    apply_email: forbidsAutomation(text) ? null : mail, posted_at: j.posted, expires_at: j.expires ?? null, dedupe_key: dedupeKey(title, company ?? ""),
  };
}

/** Mənbəni oxuyur (bazasız). role: {q} olan mənbələrdə axtarış sözü, yerli dildə də. */
export async function collect(src, { role = "", fetchFn = fetch, pause } = {}) {
  const run = ADAPTERS[src.adapter];
  if (!run || !src.feed_url) throw new SourceError("no_adapter");
  const urls = src.feed_url.includes("{q}")
    ? roleQueries(role || "developer", src.countries?.[0]).slice(0, 3).map((q) => src.feed_url.replace("{q}", encodeURIComponent(q))) : [src.feed_url];
  const re = poolRegex(role, []);
  const prefer = re ? new RegExp(re, "i") : null;
  // Dəqiq vəzifə heç nə tapmasa, daha geniş söz ("developer")
  const last = role.trim().split(/\s+/).pop();
  if (src.feed_url.includes("{q}") && last && last !== role.trim()) urls.push(src.feed_url.replace("{q}", encodeURIComponent(last.toLowerCase())));
  let attempts = 1; const raw = [];
  for (const [i, url] of urls.entries()) {
    if (i && i === urls.length - 1 && raw.length >= 20) break;
    if (i) await (pause ?? sleep)(1000);          // eyni sayta ardıcıl sorğular arası fasilə
    const r = await withRetry(() => run({ src, url, prefer, pause, get: (u, headers) => fetchText(u, { fetchFn, headers }) }), { pause });
    attempts = Math.max(attempts, r.attempts); raw.push(...r.value);
  }
  const seen = new Set(), rows = [];
  for (const j of raw) {
    let row = null; try { row = toRow(j, src); } catch { /* bir pozuq elan bütün mənbəni dayandırmasın */ }
    if (row && !seen.has(row.external_id)) { seen.add(row.external_id); rows.push(row); }
    if (rows.length >= MAX_ITEMS) break;
  }
  return { rows, attempts };
}

/** Uğursuzluqda növbəti cəhd: 1x, 2x, 4x interval, ən çox 24 saat */
export const nextDelayMin = (every, fails) => Math.min(1440, every * 2 ** Math.min(Math.max(0, fails), 5));

/** Bir mənbəni sinxronlaşdırır, nəticəni və sağlamlığı yazır. */
export async function syncSource(admin, src, { role = "", fetchFn, pause } = {}) {
  const t0 = Date.now(); const now = new Date().toISOString();
  let ok = false, attempts = 1, fetched = 0, added = 0, error = null;
  try {
    const r = await collect(src, { role, fetchFn, pause });
    attempts = r.attempts; fetched = r.rows.length;
    // {q} axtarışında "nəticə yoxdur" normaldır; ümumi feed boşdursa, format dəyişib
    if (!fetched && !src.feed_url.includes("{q}")) throw new SourceError("empty_feed");
    if (fetched) {
      const { data, error: e } = await admin.rpc("ingest_source_jobs", { p_source: src.id, p_rows: r.rows });
      if (e) throw new SourceError("db: " + e.message);
      added = data?.added ?? 0;
    }
    ok = true;
  } catch (e) { error = String(e?.message || e).slice(0, 300); attempts = e?.attempts ?? attempts; }
  const fails = ok ? 0 : (src.fail_count ?? 0) + 1;
  await admin.from("job_sources").update({
    last_sync_at: now, last_checked_at: now, fail_count: fails, last_error: error, health: ok ? "ok" : fails >= 5 ? "down" : "degraded",
    next_sync_at: new Date(Date.now() + nextDelayMin(src.sync_every_min ?? 360, fails) * 60000).toISOString(), ...(ok ? { last_ok_at: now } : {}),
  }).eq("id", src.id);
  await admin.from("source_sync_runs").insert({ source_id: src.id, started_at: now, ms: Date.now() - t0, ok, attempts, fetched, added, error });
  return { source: src.domain, ok, attempts, fetched, added, error, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------- Yoxlama (admin "Yoxla" və yeni saytlar)
/** robots.txt: "*" (və JobLevelBot) qrupu; ən uzun uyğun qayda qalib gəlir. */
export function robotsAllows(txt, path) {
  if (!txt) return true;
  const groups = []; let cur = null, last = "";
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, "").trim().match(/^([\w-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "user-agent") { if (last !== "user-agent") { cur = { a: [], r: [] }; groups.push(cur); } cur.a.push(v.toLowerCase()); }
    else if (cur && (k === "allow" || k === "disallow") && v) cur.r.push([k === "allow", v]);
    last = k;
  }
  const own = groups.filter((g) => g.a.includes("joblevelbot"));
  let len = -1, ok = true;
  for (const g of own.length ? own : groups.filter((x) => x.a.includes("*"))) for (const [allow, p] of g.r) {
    const re = new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\\\$$/, "$"));
    if (re.test(path) && (p.length > len || (p.length === len && allow))) { len = p.length; ok = allow; }
  }
  return ok;
}

const JOBWORDS = /job|career|vacanc|emple|emploi|praca|prác|arbeit|stelle|lavor|вакан|работ|vakans|iş |munka|posao|trabaj|vaga/gi;
/** Saytı yoxlayır: açılırmı, vakansiya saytıdırmı, RSS-i varmı və icazəlidirmi. Bazanı dəyişmir. */
export async function probe(url, { fetchFn = fetch, feedUrl = null } = {}) {
  const get = (u, maxBytes = 600_000) => fetchText(u, { fetchFn, maxBytes, timeoutMs: 10000 });
  let page;
  try { page = await get(url); }
  catch (e) {
    const code = String(e.message);
    if (/^http_(401|403|405|429)$/.test(code)) return { status: "manual", verified: false, note: "Sayt botları bloklayır, yalnız əl ilə müraciət", http: code };
    return { status: "pending_review", verified: false, note: "Yoxlamada açılmadı: " + code, http: code };
  }
  const title = page.text.match(/<title[^>]*>([^<]*)/i)?.[1]?.trim() ?? "";
  if (/just a moment|attention required|access denied/i.test(title)) return { status: "manual", verified: false, note: "Sayt botları bloklayır, yalnız əl ilə müraciət", http: "blocked" };
  if (/for sale|domain (name )?(is )?(for|parked)|buy this domain/i.test(title)) return { status: "unavailable", verified: false, note: "Domen satılır və ya boşdur", http: "parked" };
  const verified = (page.text.match(JOBWORDS) ?? []).length >= 3;
  const origin = new URL(page.url).origin;
  const found = [...page.text.matchAll(/<link[^>]+application\/(?:rss|atom)\+xml[^>]*>/gi)].map((m) => m[0].match(/href=["']([^"']+)/i)?.[1]).filter(Boolean)
    .map((h) => { try { return new URL(decodeX(h), page.url).href; } catch { return null; } }).filter((h) => h && !/comment/i.test(h));
  const cands = [...new Set([feedUrl, ...found, origin + "/jobs/feed/", origin + "/?feed=job_feed", origin + "/rss"].filter(Boolean))].slice(0, 5);
  const robots = new Map();
  for (const f of cands) {
    try {
      const u = new URL(f);
      if (!robots.has(u.origin)) robots.set(u.origin, await get(u.origin + "/robots.txt", 60_000).then((r) => /<html/i.test(r.text) ? "" : r.text).catch(() => ""));
      if (!robotsAllows(robots.get(u.origin), u.pathname + u.search)) { if (f === feedUrl) return { status: "manual", verified, title, note: "RSS var, amma robots.txt avtomatik oxumağa icazə vermir", http: "200" }; continue; }
      const items = parseFeed((await get(f)).text, 30);
      if (items.length >= 3) return { status: "pending_review", verified, title, feed_url: f, feed_type: "rss", adapter: "rss", sample: items.slice(0, 5).map((i) => i.title), note: "RSS tapıldı. Nümunələrə baxın: vakansiyadırsa, təsdiqləyin", http: "200" };
    } catch { /* növbəti ünvan */ }
  }
  return verified ? { status: "manual", verified, title, note: "Sayt işləyir. Rəsmi açıq API/RSS tapılmadı", http: "200" }
    : { status: "pending_review", verified, title, note: "Açılır, amma vakansiya yayımladığı təsdiqlənmədi", http: "200" };
}
