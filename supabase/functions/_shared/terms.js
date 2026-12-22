// Vəzifənin başlıqda axtarılan yazılışları (hovuz və feed seçimi üçün)
import { roleTerms } from "./matching.js";
import { COUNTRY_LANGS, roleQueries } from "./langs.js";

/** Vəzifənin başlıqda axtarılan yazılışları: ingiliscə + yerli dillər (Postgres regex-i) */
export function poolRegex(role, keywords) {
  const rt = roleTerms(role);
  const terms = new Set([...rt.specific, ...rt.related, ...keywords].filter((w) => w.length > 1));
  if (!rt.specific.length) for (const c of Object.keys(COUNTRY_LANGS)) for (const q of roleQueries(role, c)) terms.add(q);
  const esc = [...terms].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/^(front|back)end$/, "$1[- ]?end").replace(/^fullstack$/, "full[- ]?stack"));
  return esc.length ? `(${esc.join("|")})` : null;
}
