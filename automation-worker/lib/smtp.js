// Gmail SMTP göndərişi "App Password" ilə (tək istifadəçi üçün ən sadə yol: Google Cloud / OAuth lazım deyil).
// Məktub buildMime() ilə hazırlanır və OLDUĞU KİMİ (raw) göndərilir: PDF baytları dəyişmir.
// nodemailer yalnız lazım olanda yüklənir: testlər onsuz da işləyir.

export class SmtpAuthError extends Error {}

let transporter = null;

export function smtpConfigured(env = process.env) {
  return Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD);
}

// App Password Google-da "abcd efgh ijkl mnop" kimi göstərilir: boşluqları silirik
export const cleanAppPassword = (p) => String(p || "").replace(/\s+/g, "");

async function getTransporter() {
  if (transporter) return transporter;
  const { default: nodemailer } = await import("nodemailer");
  transporter = nodemailer.createTransport({
    // SMTP_HOST/SMTP_PORT yalnız sınaq üçündür; normalda həmişə Gmail
    host: process.env.SMTP_HOST || "smtp.gmail.com", port: Number(process.env.SMTP_PORT || 465),
    secure: Number(process.env.SMTP_PORT || 465) === 465,
    auth: { user: process.env.GMAIL_USER, pass: cleanAppPassword(process.env.GMAIL_APP_PASSWORD) },
  });
  return transporter;
}

export async function verifySmtp() {
  try {
    await (await getTransporter()).verify();
  } catch (e) {
    if (e?.code === "EAUTH" || e?.responseCode === 535) throw new SmtpAuthError("Gmail rejected the App Password");
    throw e;
  }
}

/** raw: buildMime()-in qaytardığı tam məktub (string). Qaytarır: Message-ID */
export async function sendRawSmtp(raw, { from, to }) {
  try {
    const info = await (await getTransporter()).sendMail({ envelope: { from, to: [to] }, raw });
    return info.messageId || "";
  } catch (e) {
    if (e?.code === "EAUTH" || e?.responseCode === 535) throw new SmtpAuthError("Gmail rejected the App Password");
    if (e?.responseCode >= 500) e.permanent = true;
    // Cavab kodu yoxdur və bağlantı qurulmuşdu: məktub getmiş ola bilər, təkrar göndərmirik
    else if (!e?.responseCode && !["EDNS", "EENVELOPE"].includes(e?.code) && !/ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(String(e?.message))) e.unconfirmed = true;
    throw e;
  }
}
