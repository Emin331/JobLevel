// Azərbaycan: jobsearch.az oxunuşu və "JobLevel-ə at" əlfəcini (yerli surət səhifələrlə, şəbəkəsiz)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pickListings, readListing, slug, terms } from "../automation-worker/az-jobs.js";
import { detectLanguage, scoreJob } from "../supabase/functions/_shared/matching.js";
import { composeApplication } from "../supabase/functions/_shared/mime.js";

const xml = ["company-bas-muhasib-2228", "konsis-qrafik-dizayner-2257", "abc-frontend-proqramci-2300", "x-full-stack-developer-2301", "ires-civil-engineer-75", "abc-front-end-developer-90"]
  .map((s) => `<url><loc>https://jobsearch.az/vacancies/${s}</loc></url>`).join("") + "<url><loc>https://evil.com/vacancies/frontend-1</loc></url>";
const pick = (role, seen = []) => pickListings(xml, terms(role, []), new Set(seen)).map((x) => x.id);

test("jobsearch.az: only matching, unseen listings, newest first", () => {
  assert.equal(slug("Baş mühasib / Mütəxəssis"), "bas-muhasib-mutexessis");
  assert.deepEqual(pick("Frontend Developer"), ["2301", "2300", "90"]);
  assert.deepEqual(pick("Frontend Developer", ["2301"]), ["2300", "90"]);
  assert.deepEqual(pick("Graphic Designer"), ["2257"]);
  assert.deepEqual(pick("Accountant"), ["2228"]);
  assert.deepEqual(pickListings(xml, [], new Set()), []);
});
test("Azerbaijani titles score like English ones; e-mail is written in Azerbaijani", () => {
  const who = { role: "Frontend Developer", keywords: ["react"], cvSkills: ["react", "javascript"] }, s = (title, w = who) => scoreJob({ title, description: "React, JavaScript" }, w).score;
  assert.equal(s("Frontend proqramçı"), s("Frontend developer"));
  assert.ok(s("Qrafik Dizayner", { role: "Graphic Designer", cvSkills: ["react"] }) >= 40);
  assert.equal(s("Customer Satisfaction Manager"), scoreJob({ title: "Customer Satisfaction Manager", description: "React, JavaScript" }, who).score);
  assert.equal(detectLanguage("Vəzifə öhdəlikləri: tədbirlər üçün vizual kontentlərin hazırlanması və layihələrin təhvil verilməsi"), "az");
  const m = composeApplication({ job: { title: "Qrafik Dizayner", company: "Konsis", language: "az" }, applicantName: "Emin", fromEmail: "a@b.c" });
  assert.match(m.subject, /^Müraciət: Qrafik Dizayner$/); assert.match(m.text, /CV-mi əlavədə/);
});

let chromium = null, browser = null;
for (const from of [new URL("../automation-worker/x.js", import.meta.url).href, process.env.PLAYWRIGHT_FROM].filter(Boolean)) { try { chromium ??= createRequire(from)("playwright").chromium; } catch { /* yoxdur */ } }
if (chromium) browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined }).catch(() => null);
after(() => browser?.close());
const skip = browser ? false : "playwright/browser not installed";

const listing = (mail) => `<meta charset=utf-8><div style="display:none"><h4>Konsis</h4></div><h1>Qrafik Dizayner</h1><p>Son tarix 22 yan 2027</p><p>Adobe Photoshop təcrübəsi</p>
<h4>Oxşar vakansiyalar</h4><h3>Qrafik Dizayner</h3><p>Başqa elan</p><div id=b><button onclick="b.innerHTML='${mail}'">Müraciət et</button></div>`;
test("jobsearch.az listing: e-mail behind the button, similar jobs left out", { skip }, async () => {
  const p = await browser.newPage();
  await p.setContent(listing("<button>x</button><button>hr@konsis.az</button>"));
  const j = await readListing(p);
  assert.equal(j.email, "hr@konsis.az"); assert.equal(j.company, "Konsis"); assert.equal(j.title, "Qrafik Dizayner");
  assert.match(j.description, /Photoshop/); assert.doesNotMatch(j.description, /Başqa elan/);
  await p.setContent(listing("<form>CV göndər</form>"));
  assert.equal((await readListing(p)).email, null);
  await p.close();
});

test("bookmark: reads the open page, fills the form, saves only after the user presses Add", { skip }, async () => {
  const ctx = await browser.newContext(); const inserted = [];
  await ctx.exposeFunction("saved", (r) => inserted.push(r));
  const root = new URL("../", import.meta.url), file = (n) => readFileSync(new URL(n, root), "utf8");
  const form = file("dashboard.html").match(/<form id="addJob"[\s\S]*?<\/form>/)[0];
  const ids = ["findJobs", "addJobToggle", "jobsMsg", "manualNote", "filters", "jobList", "statFound", "statReady", "statApplied", "statInterview"].map((i) => `<div id="${i}"></div>`).join("");
  const panel = `<!doctype html><meta charset=utf-8>${form}${ids}<script>window.I18N={t:(k,v)=>k+(v&&v.mail?' '+v.mail:''),lang:'az',locale:'az'};
const q={select:()=>q,order:()=>q,limit:async()=>({data:[]}),insert:async r=>{await saved(r);return{}}};window.BL={client:{from:()=>q},friendlyError:e=>e}</script><script src="/jobs.js"></script><script>JobsUI.init({id:1})</script>`;
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    const body = u.pathname === "/jobs.js" ? file("jobs.js") : u.host === "panel.test" ? panel
      : `<!doctype html><meta charset=utf-8><main><h1>PHP developer</h1><a href="/companies/1">Mebex MMC</a><p>${"Tələblər və iş şəraiti. ".repeat(8)}</p><p>hr@mebex.az</p></main><footer>boss@boss.az</footer>`;
    r.fulfill({ contentType: u.pathname.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/html", body });
  });
  const p = await ctx.newPage(); await p.goto("http://panel.test/dashboard.html");
  const href = await p.locator("#clipBtn").getAttribute("href");
  await p.goto("http://boss.test/vacancies/1");
  const pop = ctx.waitForEvent("page");
  await p.evaluate((h) => { (0, eval)(decodeURIComponent(h.replace(/^javascript:/, ""))); }, href);
  const d = await pop; await d.waitForFunction(() => document.querySelector("#aTitle")?.value);
  assert.equal(await d.inputValue("#aTitle"), "PHP developer"); assert.equal(await d.inputValue("#aEmail"), "hr@mebex.az"); assert.equal(await d.inputValue("#aCompany"), "Mebex MMC");
  assert.equal(new URL(d.url()).hash, ""); assert.equal(inserted.length, 0);
  await d.click("#addJob button[type=submit]"); await d.waitForTimeout(300);
  assert.equal(inserted.length, 1); assert.equal(inserted[0].apply_email, "hr@mebex.az");
  await ctx.close();
});
