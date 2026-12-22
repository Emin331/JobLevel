// Şirkətlərin müraciət forması platformaları (ATS). Bu formalar hər namizəd üçün açıqdır, giriş tələb etmir.
// Elanda belə link varsa, automation-worker/sites.js formanı istifadəçinin öz məlumatları ilə doldurur.
const ATS = [
  ["Greenhouse", /(^|\.)greenhouse\.io$/], ["Lever", /^jobs\.(eu\.)?lever\.co$/], ["Ashby", /^jobs\.ashbyhq\.com$/],
  ["Workable", /^apply\.workable\.com$/], ["Recruitee", /\.recruitee\.com$/], ["Teamtailor", /\.teamtailor\.com$/],
  ["Personio", /\.jobs\.personio\.(de|com)$/], ["BambooHR", /\.bamboohr\.com$/], ["Breezy", /\.breezy\.hr$/],
  ["SmartRecruiters", /^(jobs|careers)\.smartrecruiters\.com$/],
];

/** Ünvan müraciət platformasındadırsa adı, deyilsə null */
export function atsName(url) {
  let u; try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:") return null;
  return ATS.find(([, re]) => re.test(u.hostname.toLowerCase()))?.[0] ?? null;
}

/** Elanın öz linki, yoxdursa mətnindəki ilk müraciət linki */
export function findAtsUrl(job) {
  if (atsName(job.url)) return job.url;
  for (const m of String(job.description ?? "").matchAll(/https:\/\/[^\s"'<>()[\]]+/g)) {
    const u = m[0].replace(/[.,;:!?…]+$/, "");
    if (atsName(u) && new URL(u).pathname.length > 1) return u;
  }
  return null;
}
