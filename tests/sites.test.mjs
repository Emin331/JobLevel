// Forma doldurma: real Greenhouse/Lever quruluşuna bənzər yerli səhifələr. Playwright və brauzer yoxdursa ötürülür.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { answerFor } from "../automation-worker/lib/formfill.js";
import { handleForm, siteQueue } from "../automation-worker/sites.js";
import { atsName, findAtsUrl } from "../supabase/functions/_shared/ats.js";
import { toText } from "../supabase/functions/_shared/sources.js";

const A = { ad: "Emin", soyad: "Test", email: "me@x.com", telefon: "+48123", seher: "Warsaw", olke: "Poland", linkedin: "https://linkedin.com/in/e", mexfilikRazi: true, suallar: [{ sual: "sponsorship", cavab: "No" }, { sual: "salary", cavab: "" }] };
const F = (label, o = {}) => ({ label, name: "", id: "", kind: "text", type: "text", ...o });

test("ATS links: host must match exactly, link is found in the listing text", () => {
  assert.equal(atsName("https://job-boards.greenhouse.io/a/jobs/1"), "Greenhouse");
  assert.equal(atsName("https://jobs.lever.co.evil.com/x"), null);
  assert.equal(atsName("https://evilgreenhouse.io/x"), null);
  assert.equal(atsName("http://jobs.lever.co/x"), null);
  assert.equal(findAtsUrl({ url: "https://news.ycombinator.com/item?id=1", description: "Apply (https://jobs.ashbyhq.com/acme/1)." }), "https://jobs.ashbyhq.com/acme/1");
  assert.match(toText('<p>Go <a rel="x" href="https:&#x2F;&#x2F;jobs.lever.co&#x2F;a&#x2F;1">here</a></p>'.replace(/&#x2F;/g, "/")), /https:\/\/jobs\.lever\.co\/a\/1/);
});

test("answers: known fields only, nothing is invented", () => {
  assert.equal(answerFor(F("First Name*"), A), "Emin");
  assert.equal(answerFor(F("Preferred First Name"), A), null);
  assert.equal(answerFor(F("Full name✱", { name: "name" }), A), "Emin Test");
  assert.equal(answerFor(F("LinkedIn URL or personal website"), A), A.linkedin);
  assert.equal(answerFor(F("Will you require visa sponsorship?*", { kind: "combobox" }), A), "No");
  assert.equal(answerFor(F("Are you authorized to work in Spain?*", { kind: "combobox" }), A), null);
  assert.equal(answerFor(F("Expected salary*"), A), null, "empty answer is not an answer");
  assert.equal(answerFor(F("Name of your current company"), A), null);
  assert.equal(answerFor(F("I agree to the privacy policy*", { kind: "checkbox" }), A), true);
  assert.equal(answerFor(F("I agree to the privacy policy*", { kind: "checkbox" }), { ...A, mexfilikRazi: false }), null);
  assert.equal(answerFor(F("I consent to be contacted about future jobs", { kind: "checkbox" }), A), null);
});

test("site queue: takes over cloud 'apply yourself' jobs, never e-mail, applied or already opened ones", () => {
  const J = (id, o = {}) => ({ id, title: "T" + id, company: "C", url: "https://x.com/" + id, score: 80, status: "new", dedupe_key: "k" + id, ...o });
  const jobs = [J(1), J(2, { apply_email: "a@b.com" }), J(3), J(4), J(5, { dedupe_key: "k4" })];
  const att = [{ job_id: 1, status: "needs_review", detail_code: "ats_form" }, { job_id: 3, status: "needs_review", detail_code: "site_opened" }, { job_id: 4, status: "applied", dedupe_key: "k4" }];
  assert.deepEqual(siteQueue(jobs, att, { minScore: 70 }).map((j) => j.id), [1]);
  assert.deepEqual(siteQueue(jobs, att, { minScore: 70, again: true }).map((j) => j.id), [1, 3]);
});

// ---------- brauzer sınaqları
let chromium = null, browser = null;
for (const from of [import.meta.url, new URL("../automation-worker/x.js", import.meta.url).href, process.env.PLAYWRIGHT_FROM].filter(Boolean)) {
  try { chromium ??= createRequire(from)("playwright").chromium; } catch { /* quraşdırılmayıb */ }
}
if (chromium) browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined }).catch(() => null);
const skip = browser ? false : "playwright/browser not installed";

const form = (extra = "") => `<!doctype html><body><h1>Dev</h1><form id=f onsubmit="return go()">
<label for=first_name>First Name*</label><input id=first_name required>
<label for=last_name>Last Name*</label><input id=last_name required>
<label for=email>Email*</label><input id=email type=email required>
<label for=phone>Phone*</label><input id=phone type=tel aria-required=true>
<input name=hp style="position:absolute;opacity:0" >
<div role=group aria-label="Resume"><div class=label>Resume/CV*</div><input type=file id=resume style="display:none"></div>
<div role=group><div class=label>Cover Letter</div><input type=file id=cover_letter style="display:none"></div>
${extra}<button type=submit>Submit application</button></form>
<script>async function sendIt(){const d={};for(const e of document.querySelectorAll('input,select'))d[e.id||e.name]=e.type==='file'?(e.files[0]?[...new Uint8Array(await e.files[0].arrayBuffer())].join():''):e.type==='checkbox'?e.checked:e.value;
await fetch('/post',{method:'POST',body:JSON.stringify(d)});document.body.innerHTML='<h2>Thank you for applying.</h2>'}
function go(){sendIt();return false}</script>`;
const COMBO = `<div class=select__container><label id=cl for=cb>Will you require sponsorship?*</label><div class=select__control><div id=val></div><input id=cb role=combobox aria-labelledby=cl aria-required=true></div><div id=menu hidden><div role=option>Yes</div><div role=option>No</div></div></div>
<script>cb.onfocus=()=>menu.hidden=false;for(const o of menu.children)o.onclick=()=>{val.innerHTML='<span class="select__single-value">'+o.textContent+'</span>';cb.value='';menu.hidden=true}</script>`;
const PAGES = {
  "/ok": form(COMBO + `<label><input type=checkbox id=gdpr required> I agree to the privacy policy*</label>`),
  "/question": form(`<label for=q>Are you authorized to work in Spain?*</label><select id=q required><option value="">Select<option>Yes<option>No</select>`),
  "/captcha": form(`<div data-sitekey=x style="width:9px;height:9px"></div>`),
  "/silent": form().replace("function go(){sendIt()", "function go(){fetch('/post',{method:'POST',body:'{}'})"),
  "/listing": `<body><a href="/ok">Apply for this job</a>`,
};
let posts = [];
const srv = createServer((q, r) => {
  if (q.method === "POST") { let b = ""; q.on("data", (c) => { b += c; }).on("end", () => { posts.push(JSON.parse(b)); r.end(); }); return; }
  r.setHeader("content-type", "text/html; charset=utf-8"); r.end(PAGES[q.url] ?? "");
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
after(async () => { await browser?.close(); srv.close(); });

const PDF = Buffer.from("%PDF-1.4\n\xff\x00bin", "latin1");
async function run(path, o = {}) {
  posts = []; let claims = 0;
  const page = await browser.newPage(); await page.goto(base + path);
  const r = await handleForm(page, o.answers ?? A, { name: "CV.pdf", buffer: PDF }, { auto: o.auto ?? true, claim: async () => { claims++; return o.claim ?? true; }, isForm: () => true, waitMs: 4000 });
  const cover = await page.locator("#cover_letter").evaluate((e) => e.files.length).catch(() => null);
  await page.close(); return { ...r, posts, claims, cover };
}

test("form: complete form is sent once, original PDF bytes, honeypot and cover letter stay empty", { skip }, async () => {
  for (const p of ["/ok", "/listing"]) {
    const r = await run(p);
    assert.equal(r.state, "sent", JSON.stringify(r)); assert.equal(r.posts.length, 1); assert.equal(r.claims, 1);
    const d = r.posts[0];
    assert.equal(d.first_name, "Emin"); assert.equal(d.phone, "+48123"); assert.equal(d.gdpr, true); assert.equal(d.hp, ""); assert.equal(d.cover_letter, "");
    assert.equal(d.resume, [...PDF].join());
  }
});
test("form: unanswered required question -> not sent, question is reported", { skip }, async () => {
  const r = await run("/question");
  assert.equal(r.state, "open"); assert.equal(r.why, "questions"); assert.match(r.missing.join(), /authorized to work in Spain/); assert.equal(r.posts.length, 0); assert.equal(r.claims, 0);
});
test("form: no consent given by the user -> not sent", { skip }, async () => {
  const r = await run("/ok", { answers: { ...A, mexfilikRazi: false } });
  assert.equal(r.why, "questions"); assert.equal(r.posts.length, 0);
});
test("form: CAPTCHA -> left for the user, not sent", { skip }, async () => {
  const r = await run("/captcha"); assert.equal(r.why, "captcha"); assert.equal(r.posts.length, 0);
});
test("form: auto off, or already applied -> not sent", { skip }, async () => {
  assert.equal((await run("/ok", { auto: false })).posts.length, 0);
  const d = await run("/ok", { claim: false }); assert.equal(d.state, "duplicate"); assert.equal(d.posts.length, 0);
});
test("form: no confirmation from the site is never reported as sent", { skip }, async () => {
  const r = await run("/silent"); assert.equal(r.state, "unconfirmed"); assert.equal(r.posts.length, 1);
});
