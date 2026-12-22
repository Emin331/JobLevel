// Müraciət formasını İSTİFADƏÇİNİN ÖZ cavabları ilə doldurur (cavablar.json) və orijinal PDF-i qoşur.
// Qaydalar: bilinməyən suala cavab uydurulmur, CAPTCHA-ya toxunulmur, cover letter yazılmır.
const n = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const CONSENT = /privacy|consent|i agree|agree to|personal data|gdpr|rodo|datenschutz|zgod/;
const OPTIONAL_CONSENT = /future|marketing|newsletter|talent (pool|community|network)|other (roles|jobs|positions)|sms|text message/;

/** Bir sahə üçün cavab: mətn, true (qutu) və ya null (bilinmir) */
export function answerFor(f, a) {
  const label = n(f.label), key = n(`${f.name} ${f.id}`);
  for (const q of a.suallar ?? []) if (n(q.sual) && n(q.cavab) && label.includes(n(q.sual))) return String(q.cavab);
  if (CONSENT.test(label)) return a.mexfilikRazi && !OPTIONAL_CONSENT.test(label) && ["checkbox", "combobox", "select"].includes(f.kind) ? true : null;
  if (["checkbox", "radio"].includes(f.kind) || label.length > 80) return null;   // uzun mətn = xüsusi sual
  const full = [a.ad, a.soyad].filter(Boolean).join(" ");
  const pick = (v) => (v ? String(v) : null);
  if (f.type === "email" || /\be-?mail\b/.test(label)) return pick(a.email);
  if (/linkedin/.test(label + key)) return pick(a.linkedin);
  if (/github/.test(label + key)) return pick(a.github);
  if (/portfolio|personal (web)?site|^website/.test(label)) return pick(a.sayt);
  if (/preferred|middle|referr|manager|company|employer|pronounc/.test(label)) return null;
  if (/first name|given name|vorname|^imię/.test(label)) return pick(a.ad);
  if (/last name|surname|family name|nachname|nazwisko/.test(label)) return pick(a.soyad);
  if (/^((your |full |legal )*name|imię i nazwisko)\b/.test(label) || /^name\b|_systemfield_name/.test(key)) return pick(full);
  if (f.kind === "text" && (f.type === "tel" || /\b(phone|telefon|mobile)\b/.test(label))) return pick(a.telefon);
  if (/^country\b|country of residence/.test(label)) return pick(a.olke);
  if (/^((current )?location|city|location \(city\)|miasto|stadt)\b/.test(label)) return pick(a.seher);
  return null;
}

/** Formanın yerləşdiyi çərçivə (səhifə və ya içindəki ATS iframe-i): fayl sahəsi olan */
export async function formFrame(page, isAts) {
  for (const f of page.frames()) if (isAts(f.url()) && await f.locator('input[type="file"]').count().catch(() => 0)) return f;
  return null;
}

// Səhifədə işləyir: görünən sahələri toplayır və data-jl ilə nişanlayır
function scan() {
  const vis = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0; };
  const txt = (e) => (e?.innerText || e?.textContent || "").trim();
  const box = (e) => e.closest('.application-question, fieldset, [role="group"], [role="radiogroup"], .field, .field-wrapper, .select__container');
  const labelOf = (e) => {
    const by = (e.getAttribute("aria-labelledby") || "").split(/\s+/).map((i) => i && document.getElementById(i)).filter(Boolean).map(txt).join(" ");
    return by || [...(e.labels || [])].map(txt).join(" ") || e.getAttribute("aria-label") || "";
  };
  return [...document.querySelectorAll("input, select, textarea")].map((e, i) => {
    const type = (e.type || "").toLowerCase();
    if (["hidden", "submit", "button", "image", "reset", "search", "password"].includes(type) || e.disabled || e.getAttribute("aria-hidden") === "true") return null;
    const kind = e.tagName === "SELECT" ? "select" : e.tagName === "TEXTAREA" ? "textarea" : ["checkbox", "radio", "file"].includes(type) ? type : e.getAttribute("role") === "combobox" ? "combobox" : "text";
    const choice = kind === "checkbox" || kind === "radio";
    // Öz görünüşü olan qutularda input gizli, yazısı görünür olur
    if (kind !== "file" && !vis(e) && !(choice && [...(e.labels || [])].some(vis))) return null;
    e.setAttribute("data-jl", i);
    const own = labelOf(e), group = box(e);
    const head = group ? txt(group.querySelector("legend, label, .application-label, .label")) : "";
    const label = kind === "radio" ? head : kind === "file" ? `${head} ${own}` : own || head || e.placeholder || "";
    let filled = choice ? (kind === "radio" && e.name ? !!document.querySelector(`input[type=radio][name="${CSS.escape(e.name)}"]:checked`) : e.checked)
      : kind === "file" ? e.files.length > 0 : !!e.value;
    if (kind === "combobox" && !filled) filled = !!e.closest('[class*="control"]')?.querySelector('[class*="single-value"], [class*="multi-value"]');
    return { i, kind, type, label, option: kind === "radio" ? own : "", name: e.name || "", id: e.id || "", filled,
      required: e.required || e.getAttribute("aria-required") === "true" || /[*✱]\s*$/.test(label.trim()) || /[*✱]\s*$/.test(head) };
  }).filter(Boolean);
}

async function choose(frame, el, f, value) {
  const want = value === true ? null : n(value);
  const hit = (t) => { const x = n(t); return want === null ? /^(yes|i agree|agree|i (have read|accept|consent|acknowledge)|accept)/.test(x) : x === want; };
  const starts = (t) => want && n(t).startsWith(want);
  if (f.kind === "select") {
    const opts = await el.locator("option").allInnerTexts();
    const k = opts.findIndex(hit) >= 0 ? opts.findIndex(hit) : opts.findIndex(starts);
    if (k >= 0) await el.selectOption({ index: k });
    return;
  }
  await el.click();
  if (want !== null) await el.fill(String(value));
  const opts = frame.locator('[role="option"]:visible');
  await opts.first().waitFor({ timeout: 3000 }).catch(() => {});
  const texts = await opts.allInnerTexts();
  const k = texts.findIndex(hit) >= 0 ? texts.findIndex(hit) : texts.findIndex(starts);
  if (k >= 0) await opts.nth(k).click();
  else { if (want !== null) await el.fill(""); await el.press("Escape").catch(() => {}); }   // uyğun variant yoxdur: boş qalır
}

/** Doldurur. Qaytarır: { cv, missing: [cavabsız məcburi suallar] } */
export async function fillForm(frame, answers, pdf) {
  const at = (f) => frame.locator(`[data-jl="${f.i}"]`);
  let fields = await frame.evaluate(scan);
  const files = fields.filter((f) => f.kind === "file");
  const cvRe = /resume|\bcv\b|lebenslauf|curriculum|życiorys/i;
  const other = /cover|letter|photo|picture|motivation|anschreiben/i;
  const s = (f) => `${f.id} ${f.name} ${f.label}`.replace(/_/g, " ");
  const cvField = files.find((f) => cvRe.test(`${f.id} ${f.name}`.replace(/_/g, " "))) ?? files.find((f) => cvRe.test(s(f)) && !other.test(s(f))) ?? (files.length === 1 && !other.test(s(files[0])) ? files[0] : null);
  if (cvField && !cvField.filled) {
    await at(cvField).setInputFiles({ name: pdf.name, mimeType: "application/pdf", buffer: pdf.buffer });
    await frame.waitForTimeout(2500);   // bəzi saytlar CV-ni oxuyub sahələri özü doldurur
    fields = await frame.evaluate(scan);
  }
  for (const f of fields) {
    if (f.kind === "file") continue;
    if (f.kind === "radio") {
      if (f.filled) continue;
      const v = answerFor({ ...f, kind: "radio" }, answers);
      if (typeof v === "string" && n(v) === n(f.option)) await at(f).check({ force: true, timeout: 3000 }).catch(() => {});
      continue;
    }
    const v = answerFor(f, answers);
    if (v === null) continue;
    try {
      if (f.kind === "checkbox") { if (v === true || /^(yes|true|bəli|b)$/i.test(v)) await at(f).check({ force: true, timeout: 3000 }); }
      else if (f.kind === "select" || f.kind === "combobox") { if (!f.filled || f.kind === "select") await choose(frame, at(f), f, v); }
      else if (typeof v === "string") await at(f).fill(v, { timeout: 3000 });   // saytın PDF-dən səhv oxuduğunu da düzəldir
    } catch { /* sahə boş qalır və aşağıda "çatışmır" siyahısına düşür */ }
  }
  const after = await frame.evaluate(scan);
  const cv = cvField ? after.some((f) => f.kind === "file" && f.filled) || !after.some((f) => f.kind === "file" && f.id === cvField.id && f.name === cvField.name) : false;
  const missing = [...new Set(after.filter((f) => f.kind !== "file" && f.required && !f.filled).map((f) => f.label.replace(/\s+/g, " ").replace(/[*✱]\s*$/, "").trim().slice(0, 120) || f.name))];
  // Tanınmayan məcburi fayl (diplom, cover letter...) da istifadəçiyə qalır
  for (const f of after) if (f.kind === "file" && f.required && !f.filled && !(cv && cvField && f.id === cvField.id && f.name === cvField.name)) missing.push(f.label.replace(/\s+/g, " ").trim().slice(0, 120) || "file");
  return { cv, missing };
}

const DONE = /thank(s| you) for (applying|your (application|interest|submission))|application (has been |was )?(successfully )?(submitted|received|sent)|we('ve| have) received your application|dziękujemy za (aplikacj|przesłanie)|vielen dank für (deine|ihre) bewerbung|bewerbung (wurde )?(erfolgreich )?(gesendet|eingegangen)/i;
/** Sayt müraciəti aydın təsdiqləyib? Forma hələ dururdusa, yox. */
export async function confirmed(frame) {
  const text = await frame.locator("body").innerText({ timeout: 2000 }).catch(() => "");
  return DONE.test(text) && !(await frame.locator('input[type="file"]').count().catch(() => 1));
}

export const submitButton = (frame) => frame.getByRole("button", { name: /^\s*(submit( your)?( application)?|send application|bewerbung (absenden|senden)|wyślij( aplikację)?|aplikuj)\s*$/i }).last();
export const applyLink = (frame) => frame.locator("a:visible, button:visible").filter({ hasText: /^\s*(apply( now| here)?|apply for (this|the) (job|position|role)|i'm interested|aplikuj|jetzt bewerben|bewerben)\s*$/i }).first();
