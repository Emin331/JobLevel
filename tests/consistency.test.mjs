// Fayllar arası uyğunluq: ölkə siyahısının iki surəti, tərcümələr, SQL statusları, sirrlərin sızmaması.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import vm from "node:vm";
import { COUNTRIES } from "../supabase/functions/_shared/countries.js";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");

test("browser and Edge Function country lists are identical", () => {
  const ctx = { window: {} };
  vm.runInNewContext(read("countries.js"), ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.window.JL_COUNTRIES)), COUNTRIES);
});

function loadDict() {
  const dict = {};
  const ctx = { I18N: { add: (m) => { for (const l in m) dict[l] = Object.assign(dict[l] || {}, m[l]); } } };
  vm.runInNewContext(read("i18n-jobs.js"), ctx);
  vm.runInNewContext(read("i18n-auto.js"), ctx);
  vm.runInNewContext(read("i18n-sources.js"), ctx);
  return dict;
}

test("every new UI text exists in AZ, EN and RU", () => {
  const dict = loadDict();
  const files = ["profile.js", "history.js", "dashboard.html", "jobs.js", "sources.js", "admin.html", "admin.js"].map(read).join("\n");
  const keys = new Set();
  for (const m of files.matchAll(/(?:data-i18n(?:-placeholder|-html)?="|t\(')((?:cv|f|cont|auto|gmail|h|acc|worker|src|adm)\.[a-zA-Z_.]*[a-zA-Z_])['"]/g)) keys.add(m[1]);
  // Dinamik açarlar
  for (const s of ["remote", "hybrid", "onsite"]) keys.add("f.mode." + s);
  for (const s of ["junior", "middle", "senior"]) keys.add("f.sen." + s);
  for (const s of ["full_time", "part_time"]) keys.add("f.emp." + s);
  for (const s of ["EU", "AS", "NA", "SA", "AF", "OC"]) keys.add("cont." + s);
  for (const s of ["applied", "pending", "failed", "captcha_skipped", "needs_review", "interview", "rejected"]) keys.add("h.st." + s);
  for (const s of ["platform", "email"]) keys.add("h.ch." + s);
  for (const s of ["connected", "denied", "expired", "scope", "error"]) keys.add("gmail.ret." + s);
  for (const s of ["en", "pl", "de", "fr", "es", "pt", "it", "nl", "ru", "uk"]) keys.add("f.lang." + s);
  for (const s of ["year", "month"]) keys.add("f.period." + s);
  for (const s of ["automatic", "manual", "pending_review", "unavailable"]) keys.add("src.st." + s);
  for (const s of ["ok", "degraded", "down", "unknown"]) keys.add("adm.h." + s);
  for (const s of ["sync", "probe", "approve", "enable", "disable"]) keys.add("adm." + s);
  assert.ok(keys.size > 60, `found only ${keys.size} keys`);
  for (const lang of ["en", "az", "ru"]) {
    const missing = [...keys].filter((k) => !(k in dict[lang]));
    assert.deepEqual(missing, [], `${lang} missing`);
  }
  // Üç dildə eyni açarlar
  const en = Object.keys(dict.en).filter((k) => /^(cv|f|cont|auto|gmail|h|acc|worker)\./.test(k)).sort();
  for (const lang of ["az", "ru"]) {
    assert.deepEqual(Object.keys(dict[lang]).filter((k) => /^(cv|f|cont|auto|gmail|h|acc|worker)\./.test(k)).sort(), en, lang);
  }
});

test("SQL statuses match the worker and dashboard", () => {
  const sql = read("supabase/worldwide.sql");
  const m = sql.match(/application_attempts_status_check\s+check \(status in \(([^)]+)\)\)/);
  const statuses = m[1].split(",").map((s) => s.trim().replace(/'/g, "")).sort();
  assert.deepEqual(statuses, ["applied", "captcha_skipped", "failed", "interview", "needs_review", "pending", "rejected"]);
  const hist = read("history.js");
  for (const s of statuses) assert.ok(hist.includes(`'${s}'`), `history.js lacks ${s}`);
});

test("no cover letter anywhere in what is generated or sent", () => {
  const prep = new URL("../supabase/functions/prepare-application/index.ts", import.meta.url);
  if (existsSync(prep)) assert.doesNotMatch(read("supabase/functions/prepare-application/index.ts"), /cover_letter/);   // istəyə görə olan funksiya
  assert.doesNotMatch(read("jobs.js"), /cover_letter|copyLetter/);
  assert.match(read("jobs.js"), /Do not write a cover letter/);
});

test("service role key and Google secret never appear in browser files", () => {
  const browser = readdirSync(root).filter((f) => /\.(js|html)$/.test(f) && statSync(new URL(f, root)).isFile());
  for (const f of browser) {
    const src = read(f);
    assert.doesNotMatch(src, /sb_secret_|SUPABASE_SERVICE_ROLE_KEY|GOOGLE_CLIENT_SECRET|TOKEN_ENCRYPTION_KEY|"role"\s*:\s*"service_role"/, f);
  }
});

test("worker never bypasses CAPTCHA (no stealth / solver packages)", () => {
  const pkg = read("automation-worker/package.json");
  assert.doesNotMatch(pkg, /stealth|captcha|2captcha|anticaptcha|capsolver/i);
});

test("every worker detail code has a translation in AZ, EN and RU", () => {
  const dict = loadDict();
  const src = ["supabase/functions/_shared/autorun.js", "supabase/functions/_shared/adapters.js", "automation-worker/worker.js", "automation-worker/sites.js"].map(read).join("\n");
  const codes = new Set([...src.matchAll(/code: ["']([a-z_]+)["']/g)].map((m) => m[1]));
  for (const c of ["gmail_revoked", "smtp_auth"]) { assert.ok(src.includes(`"${c}"`), c); codes.add(c); }   // dəyişənlə ötürülür
  codes.delete("error");   // xam xəta mətni göstərilir
  codes.add("captcha");
  assert.ok(codes.size >= 6, [...codes].join(","));
  for (const lang of ["en", "az", "ru"]) for (const c of codes) assert.ok(`h.d.${c}` in dict[lang], `${lang} h.d.${c}`);
  // placeholder-lər hər dildə eynidir
  for (const c of codes) {
    const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
    for (const lang of ["az", "ru"]) assert.equal(ph(dict[lang][`h.d.${c}`]), ph(dict.en[`h.d.${c}`]), `${lang} ${c}`);
  }
});
