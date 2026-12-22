// Gmail refresh token-i üçün AES-256-GCM şifrələmə. Deno (Edge Function) və Node 20+ (worker) eyni
// Web Crypto API-ni işlədir. Açar: TOKEN_ENCRYPTION_KEY = 32 baytlıq təsadüfi açarın base64 forması.
// Bu fayl supabase/functions/_shared/tokencrypt.js ilə EYNİ olmalıdır (test yoxlayır).

const b64 = {
  enc: (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))),
  dec: (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0)),
};

async function importKey(keyB64) {
  const raw = b64.dec(String(keyB64 || ""));
  if (raw.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

// Nəticə: "v1:" + base64(12 bayt IV + şifrəli mətn)
export async function encryptToken(plain, keyB64) {
  const key = await importKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv); out.set(ct, iv.length);
  return "v1:" + b64.enc(out);
}

export async function decryptToken(blob, keyB64) {
  if (!String(blob).startsWith("v1:")) throw new Error("unknown token format");
  const key = await importKey(keyB64);
  const data = b64.dec(String(blob).slice(3));
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: data.slice(0, 12) }, key, data.slice(12));
  return new TextDecoder().decode(pt);
}
