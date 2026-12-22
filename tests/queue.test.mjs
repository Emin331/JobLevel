// Növbə: heç bir vakansiya növbəni bağlamamalı və heç kimə iki dəfə məktub getməməlidir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyForUser, fetchAll } from "../supabase/functions/_shared/autorun.js";
import { retryLater } from "../supabase/functions/_shared/plan.js";

function db(jobs) {
  const at = [];
  return { at, rpc: async () => ({ data: 0 }), storage: { from: () => ({ download: async () => ({ data: new Blob(["%PDF-1.4 x"]) }) }) }, from(t) {
    const f = []; let patch = null, from = 0, to = 999, ord = null;
    const q = { select: () => q, order: (k) => { ord ??= k; return q; }, is: () => q, eq: (k, v) => { if (k !== "user_id") f.push((r) => r[k] === v); return q; },
      in: (k, v) => { f.push((r) => v.includes(r[k])); return q; }, gte: (k, v) => { f.push((r) => r[k] >= v); return q; }, range: (a, b) => { from = a; to = b; return q; },
      update: (p) => { patch = p; return q; },
      upsert: (r) => { const i = at.findIndex((a) => a.job_id === r.job_id && a.channel === r.channel); if (i >= 0) at[i] = { ...at[i], ...r }; else at.push(r); return Promise.resolve({ error: null }); },
      then: (res) => { let rows = (t === "jobs" ? jobs : at).filter((r) => f.every((x) => x(r))); if (patch) { rows.forEach((r) => Object.assign(r, patch)); return res({ error: null }); }
        if (ord === "score") rows = [...rows].sort((a, b) => b.score - a.score); return res({ data: rows.slice(from, to + 1).map((r) => ({ ...r })), error: null }); } };
    return q;
  } };
}
const J = (id, score, apply_email = null) => ({ id, url: "https://x.com/" + id, title: "T" + id, company: "C" + id, score, status: "new", apply_email, dedupe_key: "k" + id, language: "en" });
async function run(jobs, send, runs, o = {}) {
  const sb = db(jobs), sent = [];
  for (let i = 0; i < runs; i++) await applyForUser({ user_id: "u", cv_storage_path: "p", min_match_score: 70 }, { supabase: sb, dryRun: false, dailyLimit: 10, perRunLimit: 20, maxEmailsPerRun: 3, sendDelayMs: 0,
    sendMode: "smtp", searchEveryHours: 3, prepareSender: async () => ({ sender: { from: "me@gmail.com", send: async (_, to) => { sent.push(to); return send(to); } } }), ...o });
  return { sent, at: sb.at };
}
const good = (n) => Array.from({ length: n }, (_, i) => J("g" + i, 75, `hr${i}@co.com`));
const fail = (msg, p) => { throw Object.assign(new Error(msg), p); };

test("hundreds of site-only jobs do not hide the e-mail jobs", async () => {
  const { sent } = await run([...Array.from({ length: 1300 }, (_, i) => J("p" + i, 95)), ...good(5)], () => "ok", 3);
  assert.equal(new Set(sent).size, 5); assert.equal(sent.length, 5);
});
test("dead addresses are tried once and do not block the queue", async () => {
  const { sent } = await run([J("d1", 95, "dead1@co.com"), J("d2", 95, "dead2@co.com"), J("d3", 95, "dead3@co.com"), ...good(5)], (to) => to.startsWith("dead") ? fail("SMTP 550", { permanent: true }) : "ok", 8);
  assert.equal(sent.length, 8); assert.equal(new Set(sent).size, 8);
});
test("connection lost after sending: never sent twice", async () => {
  const { sent, at } = await run([J("a", 90, "hr@co.com")], () => fail("closed", { unconfirmed: true }), 5);
  assert.equal(sent.length, 1); assert.equal(at[0].status, "pending"); assert.equal(at[0].detail_code, "unconfirmed");
});
test("Gmail daily limit stops the run but is retried later", async () => {
  const { sent, at } = await run(good(3), () => fail("SMTP 550: 5.4.5 Daily user sending limit exceeded", { permanent: true }), 1);
  assert.equal(sent.length, 1); assert.equal(at[0].detail_code, "gmail_limit"); assert.equal(retryLater(at[0]), false);
});
test("daily limit holds, test mode sends nothing and moves through the whole list", async () => {
  assert.equal((await run(good(30), () => "ok", 12)).sent.length, 10);
  const d = await run(good(50), () => "ok", 3, { dryRun: true });
  assert.equal(d.sent.length, 0); assert.equal(d.at.length, 50);
});
test("temporary errors: 1 hour pause, at most 3 tries", () => {
  const a = (tries, h) => ({ status: "failed", detail_args: { tries }, attempted_at: new Date(Date.now() - h * 3600e3).toISOString() });
  assert.equal(retryLater(a(1, 0.5)), true); assert.equal(retryLater(a(1, 2)), false); assert.equal(retryLater(a(3, 99)), true);
});
test("fetchAll reads past the 1000-row page", async () => {
  const rows = [...Array(2500).keys()];
  assert.equal((await fetchAll(() => ({ range: async (a, b) => ({ data: rows.slice(a, b + 1), error: null }) }))).data.length, 2500);
});
