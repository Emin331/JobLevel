// Gmail API: refresh token -> access token, məktub göndərmək.
import { decryptToken } from "./tokencrypt.js";

export class GmailAuthError extends Error {}

export async function accessToken(connection) {
  const refresh = await decryptToken(connection.refresh_token_encrypted, process.env.TOKEN_ENCRYPTION_KEY);
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await r.json().catch(() => ({}));
  // invalid_grant: istifadəçi icazəni geri götürüb və ya parolu dəyişib -> yenidən qoşmalıdır
  if (!r.ok) throw new GmailAuthError(body.error || `token_${r.status}`);
  return body.access_token;
}

export async function sendRaw(token, raw) {
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
    signal: AbortSignal.timeout(30000),
  }).catch((e) => { e.unconfirmed = true; throw e; });   // cavab gəlmədi: getmiş ola bilər
  const body = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw new GmailAuthError(body.error?.message || `send_${r.status}`);
  if (!r.ok) throw new Error(body.error?.message || `send_${r.status}`);
  return { id: body.id, threadId: body.threadId };   // Göndərildi: Gmail-in təsdiqi
}
