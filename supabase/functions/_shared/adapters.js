// Müraciət adapterləri. Hər vakansiya üçün bir adapter seçilir.
//
//  - email:     elanda müraciət e-poçtu var -> istifadəçinin Gmail-i ilə orijinal PDF göndərilir.
//  - platform:  hər iş saytı üçün ayrıca adapter. Bu saytların istifadə qaydaları botla avtomatik
//               müraciəti və skreypinqi qadağan edir, ona görə default olaraq SÖNÜLÜDÜR: vakansiya
//               "needs_review" alır və istifadəçi linki açıb özü müraciət edir. Gələcəkdə sayt rəsmi
//               icazə / partnyor API versə, həmin adapterdə `enabled: true` və `apply()` yazılır.
//
// Hər adapter qaytarır: { status, code, args?, detail, externalReference?, recipient? }
//   code + args paneldə 3 dilə tərcümə olunur (i18n-auto.js: h.d.<code>)
//   status: applied | failed | captcha_skipped | needs_review

import { atsName, findAtsUrl } from "./ats.js";

export const PLATFORMS = [
  { id: "pracuj",      name: "Pracuj.pl",     hosts: ["pracuj.pl"] },
  { id: "justjoinit",  name: "Just Join IT",  hosts: ["justjoin.it"] },
  { id: "nofluffjobs", name: "No Fluff Jobs", hosts: ["nofluffjobs.com"] },
  { id: "rocketjobs",  name: "RocketJobs",    hosts: ["rocketjobs.pl"] },
  { id: "linkedin",    name: "LinkedIn",      hosts: ["linkedin.com", "lnkd.in"] },
  { id: "indeed",      name: "Indeed",        hosts: ["indeed.com", "indeed.co.uk", "indeed.de", "pl.indeed.com"] },
  { id: "adzuna",      name: "Adzuna",        hosts: ["adzuna."] },
  { id: "himalayas",   name: "Himalayas",     hosts: ["himalayas.app"] },
  { id: "remoteok",    name: "Remote OK",     hosts: ["remoteok.com"] },
  { id: "jobicy",      name: "Jobicy",        hosts: ["jobicy.com"] },
  { id: "arbeitnow",   name: "Arbeitnow",     hosts: ["arbeitnow.com"] },
  { id: "hn",          name: "Hacker News",   hosts: ["news.ycombinator.com"] },
];

export function platformFor(url) {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { return { id: "other", name: "" }; }
  return PLATFORMS.find((p) => p.hosts.some((h) => host === h || host.endsWith("." + h) || (h.endsWith(".") && host.includes(h))))
    || { id: "other", name: host.replace(/^www\./, "") };
}

// Platforma adapteri: avtomatik göndərmə yoxdur (sayt qaydalarına hörmət).
// Əgər nə vaxtsa icazəli bir axın əlavə olunsa, səhifə açandan sonra mütləq detectCaptcha() çağırılmalı,
// məcburi suala cavab yoxdursa "needs_review" qaytarılmalı və yalnız saytın aydın təsdiqindən sonra
// "applied" yazılmalıdır.
export function platformAdapter(job) {
  const p = platformFor(job.url);
  return {
    channel: "platform",
    platform: p.id,
    async apply() {
      const hnForm = p.id === "hn" && findAtsUrl(job);
      // Hacker News elanı: ya e-poçt yoxdur, ya ölkəniz qəbul olunmur, ya da elan bot müraciəti istəmir
      if (p.id === "hn" && !hnForm) return { status: "needs_review", code: "check_listing", args: null, detail: "Not sent automatically: no usable e-mail, your country is not accepted, or the listing asks for no automation." };
      const ats = findAtsUrl(job);
      if (ats) {
        const platform = atsName(ats);
        return { status: "needs_review", code: "ats_form", args: { platform }, detail: `${platform} application form. SAYTLAR.cmd fills it in for you.` };
      }
      return {
        status: "needs_review",
        code: p.name ? "platform_manual" : "no_email_manual",
        args: p.name ? { platform: p.name } : null,
        detail: p.name
          ? `${p.name}: automated submission is not permitted on this platform. Open the listing and apply yourself.`
          : "No application e-mail in the listing. Open the listing and apply yourself.",
      };
    },
  };
}

export function pickAdapter(job, { emailAdapter }) {
  if (job.apply_email && emailAdapter) return emailAdapter;
  return platformAdapter(job);
}
