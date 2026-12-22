// Node və Deno (Supabase Edge) ikisində də işləyir
import { Buffer } from "node:buffer";
// Gmail API üçün MIME məktub: qısa mətn + orijinal PDF əlavəsi (baytlar dəyişmir, yalnız base64).
// Cover letter YOXDUR: mətn yalnız "CV-m əlavədədir" deyən 2-3 sətirdir.

const CRLF = "\r\n";
const oneLine = (s) => String(s ?? "").replace(/[\r\n]+/g, " ").trim();

// Başlıqda ASCII olmayan simvollar üçün RFC 2047
function encodeHeader(s) {
  const v = oneLine(s);
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

export const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$/;

const TEMPLATES = {
  en: { subject: (t) => `Application: ${t}`, body: (t, c, n) => `Hello,\n\nPlease find attached my CV for the position "${t}"${c ? ` at ${c}` : ""}.\n\nKind regards,\n${n}` },
  pl: { subject: (t) => `Aplikacja: ${t}`, body: (t, c, n) => `Dzień dobry,\n\nw załączniku przesyłam moje CV na stanowisko „${t}”${c ? ` w firmie ${c}` : ""}.\n\nZ poważaniem,\n${n}` },
  az: { subject: (t) => `Müraciət: ${t}`, body: (t, c, n) => `Salam,\n\n“${t}” vakansiyası${c ? ` (${c})` : ""} üzrə CV-mi əlavədə göndərirəm.\n\nHörmətlə,\n${n}` },
  de: { subject: (t) => `Bewerbung: ${t}`, body: (t, c, n) => `Guten Tag,\n\nanbei sende ich Ihnen meinen Lebenslauf für die Position „${t}“${c ? ` bei ${c}` : ""}.\n\nMit freundlichen Grüßen\n${n}` },
};

export function composeApplication({ job, applicantName, fromEmail }) {
  const tpl = TEMPLATES[job.language] || TEMPLATES.en;
  const title = oneLine(job.title).slice(0, 150);
  const company = oneLine(job.company).slice(0, 100);
  const name = oneLine(applicantName) || fromEmail;
  return { subject: tpl.subject(title), text: tpl.body(title, company, name) };
}

/**
 * @param {{from:string,to:string,subject:string,text:string,attachment:{filename:string,bytes:Uint8Array}}} m
 * @returns {string} base64url (Gmail API "raw")
 */
export function buildMime({ from, to, subject, text, attachment }) {
  if (!EMAIL_RE.test(to)) throw new Error("invalid recipient");
  if (!EMAIL_RE.test(from)) throw new Error("invalid sender");
  const boundary = "jl_" + crypto.randomUUID().replace(/-/g, "");
  const safeName = oneLine(attachment.filename).replace(/["\\]/g, "").slice(0, 120) || "CV.pdf";
  const asciiName = /^[\x20-\x7e]+$/.test(safeName) ? safeName : "CV.pdf";
  const pdfB64 = Buffer.from(attachment.bytes).toString("base64").replace(/.{76}/g, "$&" + CRLF);
  const msg = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(text, "utf8").toString("base64").replace(/.{76}/g, "$&" + CRLF),
    `--${boundary}`,
    `Content-Type: application/pdf; name="${asciiName}"`,
    `Content-Disposition: attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    "Content-Transfer-Encoding: base64",
    "",
    pdfB64,
    `--${boundary}--`,
    "",
  ].join(CRLF);
  return Buffer.from(msg, "utf8").toString("base64url");
}
