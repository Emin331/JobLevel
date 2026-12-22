// Real vakansiya API-lərinə qarşı sınaq (şəbəkə lazımdır, ona görə `node --test`-ə daxil deyil).
// İşlətmək:  deno run --allow-net --allow-env tests/sources-live.ts
// Yalnız ümumi "frontend developer" axtarışı göndərilir, heç bir şəxsi məlumat yox.
import {
  fromAdzuna, fromArbeitnow, fromHimalayas, fromJobicy, fromRemoteOK, getRates, toText,
} from "../supabase/functions/_shared/sources.js";
import {
  buildFilters, dedupeKey, detectCountry, detectWorkMode, extractSkills, filterReason, scoreJob,
} from "../supabase/functions/_shared/matching.js";

type Raw = import("../supabase/functions/_shared/sources.js").Raw;
const checks: [string, () => Promise<Raw[]>][] = [
  ["arbeitnow", () => fromArbeitnow()],
  ["himalayas", () => fromHimalayas("frontend developer", ["Poland"])],
  ["remoteok", () => fromRemoteOK()],
  ["jobicy", () => fromJobicy("react")],
  ["adzuna", () => fromAdzuna("frontend developer", ["pl"], "")],   // ADZUNA_APP_ID/KEY yoxdursa boş qaytarır
];

let failed = 0;
const all: Raw[] = [];
for (const [name, fn] of checks) {
  try {
    const t0 = Date.now();
    const jobs = await fn();
    const bad = jobs.filter((j) => !j.title || !j.url || !j.id);
    const withSalary = jobs.filter((j) => j.salaryMin || j.salaryMax).length;
    console.log(`${name.padEnd(10)} ${String(jobs.length).padStart(4)} jobs  ${bad.length} incomplete  ${withSalary} with salary  ${Date.now() - t0} ms`);
    if (jobs[0]) console.log(`           e.g. "${jobs[0].title}" · ${jobs[0].company} · ${jobs[0].location} · ${jobs[0].url.slice(0, 60)}`);
    if (name !== "adzuna" && jobs.length === 0) { failed++; console.log("           !! no jobs returned"); }
    if (bad.length > jobs.length * 0.1) { failed++; console.log("           !! too many incomplete records"); }
    all.push(...jobs);
  } catch (e) {
    failed++;
    console.log(`${name.padEnd(10)} ERROR ${e}`);
  }
}

const rates = await getRates();
console.log(`\nrates: 1 EUR = ${rates.PLN} PLN, ${rates.USD} USD (${rates === undefined ? "?" : Object.keys(rates).length} currencies)`);

// Bütün zəncir: React CV, Frontend, Avropa
const cvSkills = extractSkills("Frontend developer: React, JavaScript, TypeScript, HTML, CSS, Redux, Jest, Git");
const f = buildFilters({ worldwide: false, continents: ["EU"] });
const seen = new Set<string>();
const kept = all.map((j) => {
  const desc = toText(j.description);
  const work_mode = detectWorkMode({ title: j.title, location: j.location, description: desc, remote: j.remote });
  const job = { work_mode, country_code: j.country ?? (j.remote ? null : detectCountry(j.location)), location: j.location, geo: j.geo,
    language: null, seniority: null, employment_type: null, salary_min: j.salaryMin ?? null, salary_max: j.salaryMax ?? null, salary_currency: j.currency ?? null };
  return { j, job, ...scoreJob({ title: j.title, tags: j.tags, description: desc }, { role: "Frontend Developer", keywords: ["react"], cvSkills }) };
}).filter((x) => x.score >= 30 && !filterReason(x.job, f, rates))
  .filter((x) => { const k = dedupeKey(x.j.title, x.j.company); if (seen.has(k)) return false; seen.add(k); return true; })
  .sort((a, b) => b.score - a.score);

console.log(`\nFrontend + React CV + Europe: ${kept.length} of ${all.length} jobs kept. Top 8:`);
for (const x of kept.slice(0, 8)) {
  console.log(`  ${String(x.score).padStart(3)}%  ${x.j.title.slice(0, 50).padEnd(50)} ${x.job.work_mode.padEnd(7)} ${(x.job.country_code ?? x.j.location).slice(0, 20)}  [${x.matched.join(", ")}]`);
}
const javaTop = kept.slice(0, 20).filter((x) => /\bjava\b(?!script)/i.test(x.j.title));
if (javaTop.length) { failed++; console.log("!! Java jobs in the top 20:", javaTop.map((x) => x.j.title)); }

console.log(failed ? `\n${failed} problem(s)` : "\nall sources OK");
Deno.exit(failed ? 1 : 0);
