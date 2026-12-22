// Kiçik SMTP klienti (Deno / Supabase Edge): Gmail, port 465 (TLS), App Password ilə.
// Supabase Edge 25 və 587 portlarını bağlayır, 465 açıqdır. Xarici paket yoxdur.
// Məktub buildMime() ilə hazırlanır və olduğu kimi göndərilir: PDF baytları dəyişmir.

export class SmtpAuthError extends Error {}

const enc = new TextEncoder();
const dec = new TextDecoder();

/**
 * @param {{ user: string, pass: string, host?: string, port?: number, plain?: boolean, timeoutMs?: number }} cfg
 *   plain: yalnız yerli sınaq üçün (TLS-siz). Real işdə həmişə TLS.
 */
async function open(cfg) {
  // deno-lint-ignore no-explicit-any
  const D = /** @type {any} */ (globalThis).Deno;
  const host = cfg.host || "smtp.gmail.com", port = cfg.port || 465;
  const conn = cfg.plain ? await D.connect({ hostname: host, port }) : await D.connectTls({ hostname: host, port });
  const timer = setTimeout(() => { try { conn.close(); } catch { /* */ } }, cfg.timeoutMs || 45000);
  let buf = "";
  const chunk = new Uint8Array(4096);

  // Bir cavab oxuyur (çoxsətirli "250-..." cavablar daxil). Qaytarır: { code, text }
  async function reply() {
    for (;;) {
      const lines = buf.split("\r\n");
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
          const text = lines.slice(0, i + 1).join("\n");
          buf = lines.slice(i + 1).join("\r\n");
          return { code: Number(lines[i].slice(0, 3)), text };
        }
      }
      const n = await conn.read(chunk);
      if (n === null) throw new Error("SMTP connection closed");
      buf += dec.decode(chunk.subarray(0, n));
    }
  }
  async function write(s) {
    const data = enc.encode(s);
    let off = 0;
    while (off < data.length) off += await conn.write(data.subarray(off));
  }
  async function cmd(line, expect) {
    if (line != null) await write(line + "\r\n");
    const r = await reply();
    if (!expect.includes(r.code)) {
      const err = r.code === 535 || r.code === 534 ? new SmtpAuthError(r.text) : new Error(`SMTP ${r.code}: ${r.text.slice(0, 200)}`);
      if (r.code >= 500) err.permanent = true;    // 4xx müvəqqətidir, 5xx qəti rədd
      throw err;
    }
    return r;
  }
  const close = () => { clearTimeout(timer); try { conn.close(); } catch { /* */ } };
  return { cmd, write, close };
}

async function login(s, cfg) {
  await s.cmd(null, [220]);
  await s.cmd("EHLO joblevel", [250]);
  const pass = String(cfg.pass || "").replace(/\s+/g, "");   // "abcd efgh ijkl mnop" -> boşluqsuz
  const token = btoa(`\0${cfg.user}\0${pass}`);
  await s.cmd(`AUTH PLAIN ${token}`, [235]);
}

/** Yalnız giriş yoxlaması (heç nə göndərmir) */
export async function smtpVerify(cfg) {
  const s = await open(cfg);
  try { await login(s, cfg); await s.cmd("QUIT", [221]).catch(() => {}); } finally { s.close(); }
}

/**
 * @param {{ user: string, pass: string, host?: string, port?: number, plain?: boolean }} cfg
 * @param {{ from: string, to: string, raw: string }} msg  raw: tam MIME (CRLF sətirlər)
 * @returns {Promise<string>} serverin qəbul cavabı (məs. "2.0.0 OK ... - gsmtp")
 */
export async function smtpSend(cfg, { from, to, raw }) {
  if (/[\r\n<>]/.test(from) || /[\r\n<>]/.test(to)) throw new Error("invalid address");
  const s = await open(cfg);
  try {
    await login(s, cfg);
    await s.cmd(`MAIL FROM:<${from}>`, [250]);
    await s.cmd(`RCPT TO:<${to}>`, [250, 251]);
    await s.cmd("DATA", [354]);
    // Nöqtə ilə başlayan sətirlər ikiləşdirilir (SMTP qaydası); məzmun dəyişmir, server geri qaytarır
    const body = raw.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
    await s.write(body + (body.endsWith("\r\n") ? "" : "\r\n"));
    let r;
    try {
      await s.write(".\r\n");
      r = await s.cmd(null, [250]);
    } catch (e) {
      if (!/^SMTP \d/.test(e?.message ?? "") && !(e instanceof SmtpAuthError)) e.unconfirmed = true;   // cavab gəlmədi: getmiş ola bilər
      throw e;
    }
    await s.cmd("QUIT", [221]).catch(() => {});
    return r.text.replace(/^250[ -]/, "").slice(0, 200);
  } finally {
    s.close();
  }
}
