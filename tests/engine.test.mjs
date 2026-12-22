// Mənbə mühərriki: feed oxunuşu, retry, robots, təhlükəsizlik, dillər, hovuz. Şəbəkə yoxdur.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADAPTER_IDS, collect, nextDelayMin, parseFeed, parseSalary, probe, robotsAllows, safeUrl, syncSource, toRow } from "../supabase/functions/_shared/engine.js";
import { localize, roleQueries } from "../supabase/functions/_shared/langs.js";
import { poolRegex } from "../supabase/functions/_shared/terms.js";
import { matchPool } from "../supabase/functions/_shared/search.js";
import { scoreJob } from "../supabase/functions/_shared/matching.js";
import { COUNTRIES } from "../supabase/functions/_shared/countries.js";

const sql = readFileSync(new URL("../supabase/sources.sql", import.meta.url), "utf8");
const item = (t, l, d = "", x = "") => `<item><title><![CDATA[${t}]]></title><link>${l}</link><description><![CDATA[${d}]]></description><pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate>${x}</item>`;
const rss = (...i) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>${i.join("")}</channel></rss>`;
const SRC = { id: 1, domain: "jobs.example.pl", countries: ["PL"], adapter: "rss", feed_url: "https://jobs.example.pl/rss", config: { title: "at" }, sync_every_min: 360, fail_count: 0 };
const reply = (body, o = {}) => new Response(body, { status: 200, ...o });
const noPause = async () => {};

test("catalogue: every country has a source, enabled ones use a known adapter", () => {
  const rows = [...sql.matchAll(/^\('([^']+)','(?:[^']|'')*','[^']+','\{([^}]*)\}','\{[^}]*\}','(\w+)',(true|false),(true|false),(?:'(\w+)'|null),(?:'(\w+)'|null),(?:'([^']*)'|null)/gm)];
  assert.ok(rows.length > 430, "rows " + rows.length);
  const have = new Set(rows.flatMap((r) => r[2].split(",")));
  assert.deepEqual(COUNTRIES.filter((c) => !have.has(c[0])).map((c) => c[0]), []);
  assert.equal(new Set(rows.map((r) => r[1])).size, rows.length, "domains are unique");
  const on = rows.filter((r) => r[5] === "true");
  assert.ok(on.length >= 25);
  for (const r of on) { assert.equal(r[3], "automatic"); assert.equal(r[4], "true"); assert.ok(ADAPTER_IDS.includes(r[7]), r[1]); assert.ok(safeUrl(r[8].replace("{q}", "x")), r[8]); }
});

test("RSS -> JobLevel format", async () => {
  const xml = rss(item("Programista Frontend @ Acme &amp; Co", "https://jobs.example.pl/a-remote?utm_source=x", "Location: Remote<br/>React, TypeScript. CV: hr@acme.pl"),
    item("Kierowca @ Trans", "https://jobs.example.pl/b", "Location: Kraków"));
  const { rows } = await collect(SRC, { role: "Frontend developer", fetchFn: async () => reply(xml), pause: noPause });
  assert.equal(rows.length, 2);
  const a = rows[0];
  assert.equal(a.title, "Programista Frontend"); assert.equal(a.company, "Acme & Co"); assert.equal(a.url, "https://jobs.example.pl/a-remote");
  assert.equal(a.work_mode, "remote"); assert.deepEqual(a.geo, ["Poland"]); assert.equal(a.apply_email, "hr@acme.pl"); assert.equal(a.category, "it");
  assert.equal(rows[1].country_code, "PL"); assert.equal(rows[1].work_mode, "onsite"); assert.equal(rows[1].category, "logistics");
});

test("big feed: jobs matching the role are kept first", () => {
  const xml = rss(...Array.from({ length: 50 }, (_, i) => item("Cook " + i, "https://e.pl/" + i)), item("React Developer", "https://e.pl/r"));
  assert.equal(parseFeed(xml, 10, /react/i)[0].title, "React Developer");
  assert.equal(parseFeed(xml, 10).length, 10);
});

test("salary and unsafe links", () => {
  assert.deepEqual(parseSalary("CHF 115'000 - 130'000"), { min: 115000, max: 130000, cur: "CHF" });
  assert.deepEqual(parseSalary("$60,000.00 to $80,000.00 annually"), { min: 60000, max: 80000, cur: "USD" });
  assert.deepEqual(parseSalary("$25 hourly"), {});
  assert.equal(toRow({ id: 1, title: "x", url: "javascript:alert(1)" }, SRC), null);
  for (const u of ["http://localhost/x", "http://127.0.0.1", "http://169.254.169.254/latest", "http://[::1]/", "ftp://a.com", "https://a.internal", "https://u:p@a.com", "https://a.com:8080"]) assert.equal(safeUrl(u), null, u);
});

test("redirect to an internal address is refused", async () => {
  let n = 0;
  const f = async () => { n++; return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }); };
  await assert.rejects(collect(SRC, { fetchFn: f, pause: noPause }), /bad_url/);
  assert.equal(n, 1);
});

test("retry is limited; blocked sites are not retried", async () => {
  let n = 0;
  await assert.rejects(collect(SRC, { fetchFn: async () => { n++; return reply("", { status: 503 }); }, pause: noPause }), /http_503/);
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(collect(SRC, { fetchFn: async () => { n++; return reply("", { status: 403 }); }, pause: noPause }), /http_403/);
  assert.equal(n, 1);
  assert.deepEqual([0, 1, 2, 9].map((f) => nextDelayMin(360, f)), [360, 720, 1440, 1440]);
});

function fakeDb() {
  const log = { updates: [], runs: [], rpc: [] };
  return { log, rpc: async (n, a) => { log.rpc.push([n, a]); return { data: { added: a.p_rows.length }, error: null }; },
    from: (t) => ({ update: (p) => ({ eq: async () => { log.updates.push(p); return {}; } }), insert: async (r) => { log.runs.push(r); return {}; } }) };
}
test("sync writes result and health", async () => {
  const ok = fakeDb();
  const r = await syncSource(ok, SRC, { fetchFn: async () => reply(rss(item("Dev @ A", "https://e.pl/1"))), pause: noPause });
  assert.deepEqual([r.ok, r.added], [true, 1]); assert.equal(ok.log.updates[0].health, "ok"); assert.equal(ok.log.runs[0].ok, true);
  const bad = fakeDb();
  await syncSource(bad, { ...SRC, fail_count: 4 }, { fetchFn: async () => reply("<html>Just a moment</html>"), pause: noPause });
  assert.equal(bad.log.rpc.length, 0); assert.equal(bad.log.updates[0].health, "down"); assert.equal(bad.log.runs[0].error, "not_a_feed");
});

test("robots.txt rules", () => {
  const t = "User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /rss\nAllow: /rss/jobs\nDisallow: /*?q=";
  assert.equal(robotsAllows(t, "/rss"), false); assert.equal(robotsAllows(t, "/rss/jobs"), true);
  assert.equal(robotsAllows(t, "/a?q=1"), false); assert.equal(robotsAllows(t, "/a"), true); assert.equal(robotsAllows("", "/x"), true);
});

test("new site check never turns itself on and respects robots.txt", async () => {
  const page = '<title>Jobs</title><link rel="alternate" type="application/rss+xml" href="/feed/">job job job vacancy';
  const site = (robots) => async (u) => reply(u.endsWith("robots.txt") ? robots : u.endsWith("/feed/") ? rss(item("A", "https://n.pl/1"), item("B", "https://n.pl/2"), item("C", "https://n.pl/3")) : u === "https://n.pl/" ? page : "", {});
  const p = await probe("https://n.pl/", { fetchFn: site("") });
  assert.equal(p.status, "pending_review"); assert.equal(p.feed_url, "https://n.pl/feed/"); assert.equal(p.sample.length, 3);
  const q = await probe("https://n.pl/", { fetchFn: site("User-agent: *\nDisallow: /") });
  assert.equal(q.status, "manual"); assert.equal(q.feed_url, undefined);
  assert.equal((await probe("https://n.pl/", { fetchFn: async () => reply("", { status: 403 }) })).status, "manual");
});

test("languages: queries and titles", () => {
  assert.deepEqual(roleQueries("Frontend Developer", "DE"), ["frontend developer", "frontend entwickler"]);
  assert.ok(roleQueries("Frontend Developer", "FR").some((q) => /développeur/.test(q)) && roleQueries("Frontend Developer", "PL").includes("frontend programista"));
  assert.equal(localize("frontendentwickler"), "frontend developer");
  const who = { role: "Frontend Developer", keywords: ["react"], cvSkills: ["react"] };
  const en = scoreJob({ title: "Frontend Developer React" }, who).score;
  for (const t of ["Programista Frontend React", "Frontendentwickler React", "Développeur Frontend React", "Frontendudvikler React", "Frontend разработчик React"]) assert.ok(scoreJob({ title: t }, who).score >= en - 12, t);
  const re = new RegExp(poolRegex("Frontend Developer", ["react"]), "i");
  assert.ok(re.test("Front-end Entwickler") && re.test("React Engineer") && !re.test("Kierowca"));
});

test("pool: matching jobs go to the user's list, cursor moves, e-mail rules stay", async () => {
  const saved = [], cursors = []; let args;
  const q = (d) => { const c = { select: () => c, eq: () => c, order: () => c, limit: async () => ({ data: d }), maybeSingle: async () => ({ data: d }) }; return c; };
  const base = { domain: "jobs.example.pl", company: "A", url: "https://e.pl/1", description: "React TypeScript JavaScript HTML CSS", tags: [], country_code: "PL", location: "", geo: ["Poland"], work_mode: "remote", posted_at: "2026-12-21T00:00:00Z" };
  const admin = {
    rpc: async (n, a) => { args = a; return { data: [{ ...base, id: 5, external_id: "1", title: "Frontend Developer", apply_email: "hr@a.pl" }, { ...base, id: 9, external_id: "2", title: "React Developer", company: "B", geo: ["Switzerland"], apply_email: "hr@b.ch" }] }; },
    from: (t) => t === "job_profiles" ? q({ target_role: "Frontend Developer", keywords: "react, -senior", cv_text: "React TypeScript JavaScript HTML CSS", worldwide: true, remote_only: true })
      : t === "worker_status" ? { ...q({ pool_cursor: 3, pool_key: "old profile" }), upsert: async (r) => { cursors.push(r); return {}; } }
      : { ...q([]), upsert: async (r) => { saved.push(...r); return { error: null }; } },
  };
  process.env.HOME_COUNTRY = "PL";
  try {
    const r = await matchPool(admin, "u1", { fetchers: { getRates: async () => ({ EUR: 1 }) } });
    assert.equal(r.added, 2);
  } finally { delete process.env.HOME_COUNTRY; }
  assert.equal(args.p_cursor, 0, "profile changed: start again"); assert.equal(args.p_remote_only, true);
  assert.equal(cursors[0].pool_cursor, 9);
  const by = Object.fromEntries(saved.map((j) => [j.external_id, j]));
  assert.equal(by["1"].apply_email, "hr@a.pl"); assert.equal(by["2"].apply_email, null, "remote only inside Switzerland: not sent from Poland");
  assert.equal(by["1"].source, "jobs.example.pl"); assert.ok(by["1"].score >= 70);
});

test("admin function checks the caller; tables are not writable from the browser", () => {
  const fn = readFileSync(new URL("../supabase/functions/sync-sources/index.ts", import.meta.url), "utf8");
  assert.ok(fn.indexOf('"forbidden"') < fn.indexOf("body.action === \"add\""));
  for (const t of ["job_sources", "source_jobs", "source_sync_runs", "app_admins"]) {
    assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`));
    assert.match(sql, new RegExp(`revoke all on public\\.${t} from anon, authenticated`));
  }
  assert.doesNotMatch(sql, /grant [^;]*(insert|update|delete)[^;]* to authenticated/);
});

test("company job APIs: Greenhouse, Ashby, Lever -> JobLevel format", async () => {
  const src = (adapter, feed_url) => ({ id: 1, domain: "x", name: "Acme", countries: [], adapter, feed_url, config: {} });
  const go = async (s, routes) => { const seen = []; const { rows } = await collect(s, { role: "Frontend Developer", pause: noPause, fetchFn: async (u) => { seen.push(u); const k = Object.keys(routes).find((x) => u === x); return k ? reply(JSON.stringify(routes[k])) : reply("no", { status: 404 }); } }); return { rows, seen }; };
  const g = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
  const a = await go(src("greenhouse", g), { [g]: { jobs: [{ id: 7, title: "Frontend Engineer", company_name: "Acme", location: { name: "Remote, Canada; Remote, Poland" }, first_published: "2026-12-01T00:00:00Z" }, { id: 8, title: "Accountant", location: { name: "Home based - EMEA" } }] },
    [g + "/7"]: { content: "&lt;p&gt;React &amp;amp; CSS&lt;/p&gt;" } });
  assert.equal(a.rows.length, 1, "only titles that fit the role"); assert.equal(a.seen.length, 2);
  assert.deepEqual(a.rows[0].geo, ["Canada", "Poland"]); assert.equal(a.rows[0].work_mode, "remote"); assert.equal(a.rows[0].description, "React & CSS"); assert.equal(a.rows[0].url, "https://job-boards.greenhouse.io/acme/jobs/7");
  const h = "https://api.ashbyhq.com/posting-api/job-board/acme";
  const b = await go(src("ashby", h), { [h]: { jobs: [{ title: "Senior / Staff Fullstack Engineer", location: "Europe", secondaryLocations: [], isListed: true, workplaceType: "Remote", descriptionPlain: "React", publishedAt: "2026-12-01T00:00:00Z", employmentType: "FullTime", jobUrl: "https://jobs.ashbyhq.com/acme/1" },
    { title: "Frontend Engineer", location: "Berlin, Germany", isListed: true, workplaceType: "Hybrid", isRemote: true, descriptionPlain: "x", jobUrl: "https://jobs.ashbyhq.com/acme/2" }, { title: "Frontend hidden", isListed: false, jobUrl: "https://jobs.ashbyhq.com/acme/3" }] } });
  assert.deepEqual(b.rows.map((r) => [r.work_mode, r.country_code, r.geo.join()]), [["remote", null, "Europe"], ["hybrid", "DE", ""]]);
  const l = "https://api.lever.co/v0/postings/acme?mode=json", P = (i) => ({ id: "p" + i, text: "Frontend Developer " + i, country: "PL", workplaceType: "remote", createdAt: 1793957702440, categories: { location: "Poland", commitment: "Full-time" }, descriptionPlain: "React", lists: [{ text: "Need", content: "<li>CSS</li>" }], hostedUrl: "https://jobs.lever.co/acme/p" + i });
  const c = await go(src("lever", l), { [l + "&limit=100&skip=0"]: Array.from({ length: 100 }, (_, i) => P(i)), [l + "&limit=100&skip=100"]: [P(100)] });
  assert.equal(c.seen.length, 2); assert.equal(c.rows.length, 60); assert.deepEqual(c.rows[0].geo, ["Poland"]); assert.match(c.rows[0].description, /CSS/); assert.equal(c.rows[0].posted_at.slice(0, 4), "2026");
});
