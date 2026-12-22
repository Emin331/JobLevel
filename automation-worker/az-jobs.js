/*
 JobLevel: jobsearch.az. AZ-SAYTLAR.cmd bunu işə salır.
 Vəzifənizə uyğun yeni elanları bir-bir açır, "Müraciət et" düyməsində göstərilən e-poçtu oxuyur və vakansiyanı siyahınıza yazır.
 CV-ni bu proqram göndərmir: e-poçtlu vakansiyalara məktubu bulud göndərir (minimum faiz, gündəlik limit, təkrar qadağası orada).
 Saytın robots.txt faylı vakansiya səhifələrinə icazə verir. Yavaş işləyir və bir dəfəyə ən çox 25 elana baxır.
 boss.az burada YOXDUR: istifadə qaydaları (8.3) avtomatik proqramla girişi qadağan edir. Onun üçün paneldəki "JobLevel-ə at" düyməsi var.
*/
import { fileURLToPath } from "node:url";
import { roleQueries } from "../supabase/functions/_shared/langs.js";
import { extractApplyEmail } from "../supabase/functions/_shared/matching.js";
import { searchForUser } from "../supabase/functions/_shared/search.js";
import { words } from "../supabase/functions/_shared/sources.js";
import { poolRegex } from "../supabase/functions/_shared/terms.js";

export const SITE = "https://jobsearch.az";
const MAX_PER_RUN = 25;
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$/;

/** Saytın link yazılışı: "Proqramçı mühəndis" -> "proqramci-muhendis" */
export const slug = (s) => String(s ?? "").toLowerCase().replace(/ə/g, "e").replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Axtarılan sözlər: ümumi siyahı + vəzifənin Azərbaycan və rus dilindəki adları */
export function terms(role, keywords) {
  const generic = poolRegex(role, keywords);
  const list = generic ? generic.slice(1, -1).split("|").map((t) => t.replace(/\[- \]\?/g, " ").replace(/\\/g, "")) : [];
  return [...new Set([...list, ...roleQueries(role, "AZ")].map(slug).filter((t) => t.length > 1))];
}

/** sitemap.xml -> vəzifəyə uyğun, hələ baxılmamış elanlar (ən yeni nömrələr əvvəl) */
export function pickListings(xml, list, seen, max = MAX_PER_RUN) {
  if (!list.length) return [];
  // "front-end" = "frontend"; qısa sözlər (ux, ui, seo) yalnız bütöv söz kimi
  const re = new RegExp(`(^|-)(${list.map((t) => t.replace(/-/g, "-?") + (t.length < 4 ? "(?=-|$)" : "")).join("|")})`);
  const out = new Map();
  for (const m of xml.matchAll(/<loc>\s*(https:\/\/(?:www\.)?jobsearch\.az\/vacancies\/([a-z0-9-]+)-(\d+))\s*<\/loc>/g)) {
    if (!seen.has(m[3]) && re.test(m[2])) out.set(m[3], { url: m[1], id: m[3] });
  }
  return [...out.values()].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, max);
}

/** Açılmış elan səhifəsini oxuyur və "Müraciət et" düyməsindəki ünvanı götürür. Heç nə göndərmir. */
export async function readListing(page) {
  const title = (await page.locator("h1").first().innerText({ timeout: 15000 })).trim();
  const company = ((await page.locator("h4").first().textContent().catch(() => "")) ?? "").trim();
  const text = await page.locator("body").innerText();
  const start = text.lastIndexOf(title, text.search(/Oxşar vakansiyalar/) >>> 0), end = text.search(/Oxşar vakansiyalar/);
  const description = text.slice(Math.max(0, start), end > 0 ? end : undefined).trim();
  const emails = () => page.locator("button, a").evaluateAll((l) => l.map((e) => (e.innerText || "").trim()).filter((t) => t.includes("@")));
  const btn = page.getByRole("button", { name: "Müraciət et", exact: true }).last();
  let found = [];
  if (await btn.count()) {
    page.once("popup", (p) => p.close().catch(() => {}));      // bəzi elanlar şirkətin saytını açır
    await btn.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1200);
    found = await emails();
  }
  const email = found.find((e) => EMAIL.test(e) && !/@jobsearch\.az$/i.test(e));
  return { title, company: /vakansiyalar/i.test(company) ? "" : company, description, email: email ? extractApplyEmail(email) : extractApplyEmail(description) };
}

const FILTER_TEXT = { low_score: "uyğunluq azdır", country: "ölkə filtri (paneldə Azərbaycan seçilməyib)", language: "dil filtri", duplicate: "təkrar", excluded: "istisna söz", salary: "maaş", seniority: "səviyyə", mode: "iş rejimi", work_mode: "iş rejimi", employment: "iş qrafiki", city: "şəhər" };

async function main() {
  const { createAdmin } = await import("./lib/supabase.js");
  const sb = await createAdmin(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const email = String(process.env.ALLOWED_USER_EMAIL || "").trim().toLowerCase();
  const { data: users, error } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw new Error("Supabase: " + error.message);
  const uid = users.users.find((u) => (u.email ?? "").toLowerCase() === email)?.id;
  if (!uid) throw new Error(`${email} ilə JobLevel hesabı tapılmadı (.env.sites)`);
  const { data: prof } = await sb.from("job_profiles").select("*").eq("user_id", uid).maybeSingle();
  const find = terms(String(prof?.target_role ?? "").trim(), words(prof?.keywords).filter((k) => !k.startsWith("-")));
  if (!find.length) throw new Error("Paneldə \"Axtardığınız iş\" bölməsində vəzifəni yazın.");

  const { existsSync, readFileSync, writeFileSync } = await import("node:fs");
  const file = fileURLToPath(new URL("./.az-seen.json", import.meta.url));
  const seen = new Set(existsSync(file) && !process.argv.includes("--again") ? JSON.parse(readFileSync(file, "utf8")) : []);

  const { chromium } = await import("playwright");
  let browser;
  for (const channel of ["chrome", "msedge"]) { try { browser = await chromium.launch({ channel, headless: true }); break; } catch (e) { if (channel === "msedge") throw e; } }
  try {
    const page = await browser.newPage({ locale: "az-AZ" });
    const map = await page.request.get(SITE + "/sitemap.xml", { timeout: 60000 });
    if (!map.ok()) throw new Error(`jobsearch.az cavab vermədi (${map.status()}). Sonra yenidən cəhd edin.`);
    const list = pickListings(await map.text(), find, seen);
    console.log(`jobsearch.az: ${list.length} yeni uyğun başlıq`);
    const raw = [], read = [];
    for (const x of list) {
      try {
        const res = await page.goto(x.url, { waitUntil: "domcontentloaded", timeout: 45000 });
        if ([403, 429].includes(res?.status() ?? 0)) { console.log("  Sayt girişi məhdudlaşdırdı, dayandırılır."); break; }
        if (res?.status() === 404) { read.push(x.id); continue; }
        await page.getByRole("button", { name: "Müraciət et", exact: true }).first().waitFor({ state: "attached", timeout: 15000 }).catch(() => {});
        const j = await readListing(page);
        console.log(`  ${j.title} · ${j.company || "?"} · ${j.email ?? "e-poçt yoxdur"}`);
        raw.push({ source: "jobsearch.az", id: x.id, title: j.title, company: j.company, url: x.url, description: j.description, tags: [], remote: /\bremote\b|distant|uzaqdan|məsafədən/i.test(j.description),
          location: "Azerbaijan", geo: [], created: Math.floor(Date.now() / 1000), country: "AZ", applyEmail: j.email });
        read.push(x.id);
      } catch (e) { console.log("  ! " + x.url + ": " + String(e?.message || e).split("\n")[0]); }
      await page.waitForTimeout(3000);
    }
    if (raw.length) {
      const r = await searchForUser(sb, uid, { only: ["pool"], fetchers: { fromPool: async () => raw } });
      if (r.error) throw new Error("Baza: " + (r.detail || r.error));
      const why = Object.entries(r.filtered ?? {}).map(([k, v]) => `${FILTER_TEXT[k] ?? k}: ${v}`).join(", ");
      console.log(`\nSiyahıya yazıldı: ${r.added}.${why ? " Uyğun gəlməyənlər: " + why + "." : ""}`);
      console.log(`Minimum faizi (${prof.min_match_score ?? 70}%) keçən və e-poçtu olanlara bulud CV-ni göndərəcək (növbəti dövrlərdə, gündəlik limit daxilində).`);
    }
    for (const id of read) seen.add(id);     // yalnız bazaya yazılandan sonra "baxılıb" sayılır
    writeFileSync(file, JSON.stringify([...seen].slice(-5000)));
  } finally { await browser.close(); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().then(() => process.exit(0), (e) => { console.error("Xəta: " + (e?.message || e)); process.exit(1); });
