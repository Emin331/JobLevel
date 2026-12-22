import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildMime, composeApplication } from "../automation-worker/lib/mime.js";
import { selectJobs, emailsSentToday, isRemoteJob } from "../automation-worker/lib/plan.js";
import { looksLikeCaptcha } from "../automation-worker/lib/captcha.js";
import { pickAdapter, platformFor } from "../automation-worker/adapters/index.js";
import * as workerCrypto from "../automation-worker/lib/tokencrypt.js";
import * as edgeCrypto from "../supabase/functions/_shared/tokencrypt.js";

// Kiçik, etibarlı PDF (baytları müqayisə etmək üçün)
const PDF = new Uint8Array(Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n\u00ff\u00fe\u0000binary", "latin1"));

function parseMime(rawB64url) {
  const text = Buffer.from(rawB64url, "base64url").toString("utf8");
  const boundary = text.match(/boundary="([^"]+)"/)[1];
  const parts = text.split(`--${boundary}`);
  const pdfPart = parts.find((p) => p.includes("application/pdf"));
  const body = pdfPart.split("\r\n\r\n").slice(1).join("\r\n\r\n").replace(/\r\n/g, "").replace(/--$/, "");
  const textPart = parts.find((p) => p.includes("text/plain"));
  const note = Buffer.from(textPart.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8");
  return { text, pdf: new Uint8Array(Buffer.from(body, "base64")), note };
}

test("MIME attaches the original PDF byte-for-byte", () => {
  const raw = buildMime({ from: "me@gmail.com", to: "jobs@acme.com", subject: "Application: React Developer", text: "Hi",
    attachment: { filename: "Emin CV.pdf", bytes: PDF } });
  const { pdf, text } = parseMime(raw);
  assert.deepEqual(pdf, PDF);
  assert.match(text, /^To: jobs@acme\.com$/m);
  assert.match(text, /filename="Emin CV\.pdf"/);
});

test("MIME blocks header injection and bad recipients", () => {
  assert.throws(() => buildMime({ from: "me@gmail.com", to: "a@b.com\r\nBcc: x@y.com", subject: "s", text: "t", attachment: { filename: "a.pdf", bytes: PDF } }));
  const raw = buildMime({ from: "me@gmail.com", to: "jobs@acme.com", subject: "Dev\r\nBcc: evil@x.com", text: "t", attachment: { filename: "a.pdf", bytes: PDF } });
  assert.doesNotMatch(parseMime(raw).text, /^Bcc:/m);
});

test("non-ASCII subject is encoded", () => {
  const raw = buildMime({ from: "me@gmail.com", to: "hr@firma.pl", subject: "Aplikacja: Programista „React”", text: "Dzień dobry", attachment: { filename: "CV.pdf", bytes: PDF } });
  assert.match(parseMime(raw).text, /^Subject: =\?UTF-8\?B\?/m);
});

test("e-mail note is short and is not a cover letter", () => {
  for (const language of ["en", "pl", "de", null]) {
    const { subject, text } = composeApplication({ job: { title: "React Developer", company: "Acme", language }, applicantName: "Emin", fromEmail: "me@gmail.com" });
    assert.ok(subject.includes("React Developer"));
    assert.ok(text.split(/\s+/).length < 40, `too long for ${language}: ${text}`);
    assert.doesNotMatch(text, /cover letter|motivation|i am passionate/i);
  }
});

const J = (id, o = {}) => ({ id, title: `Job ${id}`, company: "Acme", url: `https://x.com/${id}`, score: 80, status: "new", dedupe_key: `job ${id}|acme`, ...o });

test("selectJobs: min score, status, no duplicates", () => {
  const jobs = [J(1), J(2, { score: 50 }), J(3, { status: "skipped" }), J(4), J(5, { dedupe_key: "job 1|acme" }), J(6)];
  const attempts = [{ job_id: 4, status: "applied", dedupe_key: "job 4|acme", channel: "email" }];
  const ids = selectJobs(jobs, attempts, { minScore: 70, limit: 10 }).map((j) => j.id);
  assert.deepEqual(ids.sort(), [1, 6], "2: low score, 3: skipped, 4: already applied, 5: same job as 1");
});

test("selectJobs: cross-source duplicate of an applied job is skipped", () => {
  const ids = selectJobs([J(7, { dedupe_key: "job 4|acme" })], [{ job_id: 4, status: "applied", dedupe_key: "job 4|acme" }], { minScore: 70, limit: 10 });
  assert.equal(ids.length, 0);
});

test("selectJobs: failed and dry-run attempts are retried; needs_review/captcha are not", () => {
  const jobs = [J(1), J(2), J(3), J(4)];
  const attempts = [
    { job_id: 1, status: "failed" },
    { job_id: 2, status: "needs_review", external_reference: "dry_run" },
    { job_id: 3, status: "needs_review" },
    { job_id: 4, status: "captcha_skipped" },
  ];
  assert.deepEqual(selectJobs(jobs, attempts, { minScore: 70, limit: 10 }).map((j) => j.id).sort(), [1, 2]);
});

test("daily e-mail budget counts only real sends in the last 24h", () => {
  const now = Date.now();
  const a = [
    { channel: "email", status: "applied", attempted_at: new Date(now - 3600e3).toISOString() },
    { channel: "email", status: "pending", attempted_at: new Date(now - 60e3).toISOString() },
    { channel: "email", status: "applied", attempted_at: new Date(now - 30 * 3600e3).toISOString() },
    { channel: "email", status: "needs_review", external_reference: "dry_run", attempted_at: new Date(now).toISOString() },
    { channel: "platform", status: "needs_review", attempted_at: new Date(now).toISOString() },
  ];
  assert.equal(emailsSentToday(a, now), 2);
});

test("CAPTCHA detection", () => {
  assert.ok(looksLikeCaptcha({ text: "Please verify you are human" }));
  assert.ok(looksLikeCaptcha({ text: "Potwierdź, że nie jesteś robotem" }));
  assert.ok(looksLikeCaptcha({ url: "https://site.com/checkpoint/challenge" }));
  assert.ok(looksLikeCaptcha({ widgetCount: 1 }));
  assert.ok(!looksLikeCaptcha({ text: "Apply now for React Developer", url: "https://site.com/job/1" }));
});

test("adapters: platforms never auto-submit, e-mail jobs use Gmail", async () => {
  assert.equal(platformFor("https://www.pracuj.pl/praca/x").id, "pracuj");
  assert.equal(platformFor("https://justjoin.it/offers/x").id, "justjoinit");
  assert.equal(platformFor("https://nofluffjobs.com/pl/job/x").id, "nofluffjobs");
  assert.equal(platformFor("https://www.linkedin.com/jobs/view/1").id, "linkedin");
  assert.equal(platformFor("https://pl.indeed.com/viewjob?jk=1").id, "indeed");
  assert.equal(platformFor("https://rocketjobs.pl/oferta/x").id, "rocketjobs");
  assert.equal(platformFor("https://www.adzuna.pl/details/1").id, "adzuna");
  for (const url of ["https://www.pracuj.pl/praca/x", "https://www.linkedin.com/jobs/view/1", "https://pl.indeed.com/viewjob?jk=1"]) {
    const r = await pickAdapter({ url }, { emailAdapter: null }).apply({ url });
    assert.equal(r.status, "needs_review", url);
  }
  const emailAdapter = { channel: "email" };
  assert.equal(pickAdapter({ url: "https://www.pracuj.pl/x", apply_email: "hr@firma.pl" }, { emailAdapter }), emailAdapter);
  assert.equal(pickAdapter({ url: "https://www.pracuj.pl/x", apply_email: "hr@firma.pl" }, { emailAdapter: null }).channel, "platform");
});

test("token encryption: Edge Function and worker copies are identical and interoperable", async () => {
  const strip = (p) => readFileSync(new URL(p, import.meta.url), "utf8").split("\n").filter((l) => !l.startsWith("//")).join("\n");
  assert.equal(strip("../automation-worker/lib/tokencrypt.js"), strip("../supabase/functions/_shared/tokencrypt.js"));
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  const blob = await edgeCrypto.encryptToken("1//refresh-token-xyz", key);
  assert.match(blob, /^v1:/);
  assert.equal(await workerCrypto.decryptToken(blob, key), "1//refresh-token-xyz");
  const other = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  await assert.rejects(() => workerCrypto.decryptToken(blob, other));
  await assert.rejects(() => edgeCrypto.encryptToken("x", "c2hvcnQ="));
});

test("selectJobs: 'Remote only' skips hybrid and on-site jobs already in the list", () => {
  const jobs = [J(1, { work_mode: "remote" }), J(2, { work_mode: "hybrid" }), J(3, { work_mode: "onsite" }), J(4, { work_mode: null, remote: true }), J(5, { work_mode: null, remote: false })];
  assert.deepEqual(selectJobs(jobs, [], { minScore: 70, limit: 10, remoteOnly: true }).map((j) => j.id).sort(), [1, 4]);
  assert.equal(selectJobs(jobs, [], { minScore: 70, limit: 10 }).length, 5, "off: all modes");
  assert.equal(isRemoteJob({ work_mode: "hybrid", remote: true }), false, "work_mode wins over the old remote flag");
});
