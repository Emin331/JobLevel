// node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFilters, convertCurrency, dedupeKey, detectCountry, detectEmploymentType, detectLanguage, detectSeniority,
  detectWorkMode, extractApplyEmail, extractSkills, filterReason, remoteGeoAllows, scoreJob,
} from "../supabase/functions/_shared/matching.js";
import { COUNTRIES, CONTINENTS } from "../supabase/functions/_shared/countries.js";

test("country list covers the world", () => {
  assert.ok(COUNTRIES.length >= 190, `only ${COUNTRIES.length}`);
  for (const cont of CONTINENTS) assert.ok(COUNTRIES.some((c) => c[2] === cont), cont);
  for (const code of ["PL", "DE", "US", "GB", "AZ", "BR", "JP", "AU", "ZA", "CA"]) assert.ok(COUNTRIES.some((c) => c[0] === code), code);
});

test("detectCountry from locations", () => {
  assert.equal(detectCountry("Kraków, Poland"), "PL");
  assert.equal(detectCountry("Warszawa"), "PL");
  assert.equal(detectCountry("Wrocław, dolnośląskie"), "PL");
  assert.equal(detectCountry("Berlin"), "DE");
  assert.equal(detectCountry("München, Bayern"), "DE");
  assert.equal(detectCountry("London, UK"), "GB");
  assert.equal(detectCountry("San Francisco, CA"), "US");
  assert.equal(detectCountry("Baku"), "AZ");
  assert.equal(detectCountry("Papua New Guinea"), "PG");
  assert.equal(detectCountry("Business Park"), null, "'us' inside 'business' must not match");
  assert.equal(detectCountry("Latin America"), null);
  assert.equal(detectCountry(""), null);
});

test("remote geo restrictions", () => {
  const pl = new Set(["PL"]), eu = new Set(["EU"]);
  assert.equal(remoteGeoAllows([], pl, eu), true);
  assert.equal(remoteGeoAllows(["Worldwide"], pl, eu), true);
  assert.equal(remoteGeoAllows(["Europe"], pl, eu), true);
  assert.equal(remoteGeoAllows(["EMEA"], pl, eu), true);
  assert.equal(remoteGeoAllows(["Poland"], pl, eu), true);
  assert.equal(remoteGeoAllows(["USA"], pl, eu), false);
  assert.equal(remoteGeoAllows(["Remote, US"], pl, eu), false, "country-specific remote must not count as anywhere");
  assert.equal(remoteGeoAllows(["LATAM"], pl, eu), false);
});

test("work mode / seniority / employment / language", () => {
  assert.equal(detectWorkMode({ title: "React Developer (Hybrid)", location: "Warsaw" }), "hybrid");
  assert.equal(detectWorkMode({ title: "React Developer", location: "Remote" }), "remote");
  assert.equal(detectWorkMode({ title: "React Developer", location: "Warsaw", remote: true }), "remote");
  assert.equal(detectWorkMode({ title: "React Developer", location: "Warsaw", description: "Praca hybrydowa 2 dni w biurze" }), "hybrid");
  assert.equal(detectWorkMode({ title: "React Developer", location: "Warsaw" }), "onsite");

  assert.equal(detectSeniority("Junior Frontend Developer"), "junior");
  assert.equal(detectSeniority("Senior React Engineer"), "senior");
  assert.equal(detectSeniority("Regular JavaScript Developer"), "middle");
  assert.equal(detectSeniority("Frontend Developer", "You have 3+ years of experience"), "middle");
  assert.equal(detectSeniority("Frontend Developer", "We need 6 years experience"), "senior");
  assert.equal(detectSeniority("Frontend Developer", ""), null);

  assert.equal(detectEmploymentType("", "full_time"), "full_time");
  assert.equal(detectEmploymentType("", "Part Time"), "part_time");
  assert.equal(detectEmploymentType("This is a part-time role", ""), "part_time");
  assert.equal(detectEmploymentType("Nothing here", ""), null);

  assert.equal(detectLanguage("We are looking for a developer with experience in React. You will work with our team and the product. Our team is great and you will love the experience with us for the long term."), "en");
  assert.equal(detectLanguage("Szukamy programisty z doświadczeniem w React. Oferujemy pracę w zespole, umowę o pracę oraz możliwość rozwoju. Wymagamy znajomości języka angielskiego i chęci do nauki."), "pl");
  assert.equal(detectLanguage("Wir suchen einen Entwickler mit Erfahrung in React. Sie arbeiten mit unserem Team und das Produkt ist für die Kunden und die Zukunft wichtig, und wir freuen uns auf Sie."), "de");
  assert.equal(detectLanguage("Ищем разработчика с опытом работы в React. Работа в команде, удалённо, полный день."), "ru");
});

test("extractApplyEmail ignores service addresses", () => {
  assert.equal(extractApplyEmail("Send your CV to jobs@acme.com or questions to noreply@acme.com"), "jobs@acme.com");
  assert.equal(extractApplyEmail("Contact: anna.kowalska@firma.pl."), "anna.kowalska@firma.pl");
  assert.equal(extractApplyEmail("info@example.com logo@2x.png"), null);
  assert.equal(extractApplyEmail("no email here"), null);
  assert.equal(extractApplyEmail("privacy questions: gdpr@acme.com; apply: careers@acme.com"), "careers@acme.com");
});

test("extractApplyEmail skips accommodation/support/placeholder addresses", () => {
  assert.equal(extractApplyEmail("If you need accommodation contact accommodations-gw@acme.com"), null);
  assert.equal(extractApplyEmail("application-assistance@acme.com"), null);
  assert.equal(extractApplyEmail("Our staff write from firstname.lastname@acme.to"), null);
  assert.equal(extractApplyEmail("For a disability accommodation write to talent@acme.com"), null);
  assert.equal(extractApplyEmail("Send CV: hiring [at] acme [dot] com"), "hiring@acme.com");
});

test("scoreJob: front-end = frontend", () => {
  const who = { role: "Frontend developer", keywords: ["react"], cvSkills: ["react"] };
  assert.equal(scoreJob({ title: "Front-end Developer" }, who).score, scoreJob({ title: "Frontend Developer" }, who).score);
});

test("work mode: 'not remote' is on-site", () => {
  assert.equal(detectWorkMode({ title: "Product Engineer", location: "ONSITE (in person, not remote)", remote: false }), "onsite");
  assert.equal(detectWorkMode({ title: "Product Engineer (Remote)", location: "" }), "remote");
});

test("extractSkills recognises aliases and avoids false hits", () => {
  const s = extractSkills("Frontend developer: React.js, TypeScript, Next.js, Tailwind, Jest. REST APIs.");
  for (const k of ["react", "typescript", "next.js", "tailwind", "jest", "rest"]) assert.ok(s.includes(k), k);
  assert.ok(!extractSkills("Let's go to the office").includes("go"));
  assert.ok(extractSkills("Go developer needed").includes("go"));
  assert.ok(!extractSkills("Restaurant manager").includes("rest"));
});

const CV = "Frontend Developer. 3 years with React, JavaScript, TypeScript, Redux, HTML, CSS, Jest, Git, Figma. English B2.";
const cvSkills = extractSkills(CV);

test("score: matching frontend job is high, unrelated job is low", () => {
  const good = scoreJob({ title: "React Developer", tags: ["react", "typescript"], description: "React, TypeScript, Redux, Jest, CSS" },
    { role: "Frontend Developer", keywords: ["react"], cvSkills });
  const bad = scoreJob({ title: "Senior Java Backend Engineer", tags: ["java", "spring"], description: "Java, Spring Boot, Kafka, Kubernetes" },
    { role: "Frontend Developer", keywords: ["react"], cvSkills });
  assert.ok(good.score >= 70, `good=${good.score}`);
  assert.ok(bad.score < 30, `bad=${bad.score}`);
  assert.ok(good.matched.includes("react"));
  assert.ok(good.score <= 100 && bad.score >= 0);
});

test("score: related role family counts (Frontend -> React/JavaScript developer)", () => {
  const r = scoreJob({ title: "JavaScript Developer", description: "JavaScript, HTML, CSS" }, { role: "Frontend Developer", keywords: [], cvSkills });
  assert.ok(r.score >= 50, `score=${r.score}`);
});

test("score without CV still works from role + keywords", () => {
  const r = scoreJob({ title: "Frontend Developer", description: "React" }, { role: "Frontend Developer", keywords: ["react"], cvSkills: [] });
  assert.ok(r.score >= 70, `score=${r.score}`);
});

test("dedupeKey merges the same job from different boards", () => {
  assert.equal(dedupeKey("React Developer (m/w/d)", "Acme GmbH"), dedupeKey("React Developer", "ACME"));
  assert.equal(dedupeKey("Front-end Developer", "Acme Sp. z o.o."), dedupeKey("Frontend Developer", "Acme"));
  assert.notEqual(dedupeKey("React Developer", "Acme"), dedupeKey("Vue Developer", "Acme"));
});

const job = (o) => ({ work_mode: "onsite", country_code: null, location: "", geo: [], language: null, seniority: null,
  employment_type: null, salary_min: null, salary_max: null, salary_currency: null, ...o });

test("filters: worldwide accepts any country", () => {
  const f = buildFilters({ worldwide: true });
  assert.equal(filterReason(job({ country_code: "BR", location: "São Paulo" }), f), null);
  assert.equal(filterReason(job({ work_mode: "remote", geo: ["USA"] }), f), null);
});

test("filters: several countries, continent and city", () => {
  const f = buildFilters({ worldwide: false, countries: ["PL", "DE"] });
  assert.equal(filterReason(job({ country_code: "PL", location: "Warsaw" }), f), null);
  assert.equal(filterReason(job({ country_code: "DE", location: "Berlin" }), f), null);
  assert.equal(filterReason(job({ country_code: "FR", location: "Paris" }), f), "location");
  assert.equal(filterReason(job({ work_mode: "remote", geo: ["Europe"] }), f), null);
  assert.equal(filterReason(job({ work_mode: "remote", geo: ["USA"] }), f), "location");

  const eu = buildFilters({ worldwide: false, continents: ["EU"] });
  assert.equal(filterReason(job({ country_code: "FR" }), eu), null);
  assert.equal(filterReason(job({ country_code: "US" }), eu), "location");

  const city = buildFilters({ worldwide: false, countries: ["PL"], cities: "Kraków" });
  assert.equal(filterReason(job({ country_code: "PL", location: "Krakow, Poland" }), city), null);
  assert.equal(filterReason(job({ country_code: "PL", location: "Gdańsk" }), city), "city");
  assert.equal(filterReason(job({ work_mode: "remote", geo: ["Poland"] }), city), null, "remote ignores city");
});

test("filters: mode, language, level, employment, salary", () => {
  const f = buildFilters({ worldwide: true, work_modes: ["remote", "hybrid"], languages: ["en", "pl"], seniority: ["junior", "middle"],
    employment_types: ["full_time"], salary_min: 10000, salary_currency: "PLN" });
  assert.equal(filterReason(job({ work_mode: "onsite" }), f), "work_mode");
  assert.equal(filterReason(job({ work_mode: "remote", language: "de" }), f), "language");
  assert.equal(filterReason(job({ work_mode: "remote", seniority: "senior" }), f), "seniority");
  assert.equal(filterReason(job({ work_mode: "hybrid", employment_type: "part_time" }), f), "employment_type");
  assert.equal(filterReason(job({ work_mode: "remote", salary_max: 8000, salary_currency: "PLN" }), f), "salary");
  assert.equal(filterReason(job({ work_mode: "remote", salary_max: 8000, salary_currency: "EUR" }), f), null, "different currency is not compared");
  assert.equal(filterReason(job({ work_mode: "remote", language: "en", seniority: "middle", employment_type: "full_time", salary_max: 15000, salary_currency: "PLN" }), f), null);
  assert.equal(filterReason(job({ work_mode: "remote" }), f), null, "unknown values are kept");
});

test("legacy profile fields still work (locations text, remote_only)", () => {
  const f = buildFilters({ locations: "Warsaw, Poland", remote_only: true });
  assert.equal(f.worldwide, false);
  assert.ok(f.countries.has("PL"));
  assert.equal(filterReason(job({ work_mode: "onsite", country_code: "PL" }), f), "work_mode");
});

test("currency conversion and monthly salary", () => {
  const rates = { EUR: 1, PLN: 4, USD: 1.1 };
  assert.equal(convertCurrency(100, "EUR", "PLN", rates), 400);
  assert.equal(convertCurrency(400, "PLN", "EUR", rates), 100);
  assert.equal(convertCurrency(100, "XYZ", "PLN", rates), null);
  assert.equal(convertCurrency(100, "PLN", "PLN", rates), 100);

  // İstifadəçi: ayda ən az 10 000 PLN -> ildə 120 000 PLN = 30 000 EUR
  const f = buildFilters({ worldwide: true, salary_min: 10000, salary_currency: "PLN", salary_period: "month" });
  assert.equal(f.salaryMin, 120000);
  assert.equal(filterReason(job({ salary_max: 25000, salary_currency: "EUR" }), f, rates), "salary", "25k EUR/year < 120k PLN/year");
  assert.equal(filterReason(job({ salary_max: 40000, salary_currency: "EUR" }), f, rates), null, "40k EUR/year = 160k PLN");
  assert.equal(filterReason(job({ salary_max: 40000, salary_currency: "XYZ" }), f, rates), null, "unknown currency is kept");
  const max = buildFilters({ worldwide: true, salary_max: 50000, salary_currency: "USD" });
  assert.equal(filterReason(job({ salary_min: 60000, salary_currency: "EUR" }), max, rates), "salary");
});

test("'Remote only' box: only remote jobs pass, even if other modes were ticked before", () => {
  const f = buildFilters({ worldwide: true, remote_only: true, work_modes: ["remote", "hybrid", "onsite"] });
  assert.deepEqual([...f.workModes], ["remote"]);
  assert.equal(filterReason(job({ work_mode: "remote" }), f), null);
  assert.equal(filterReason(job({ work_mode: "hybrid" }), f), "work_mode");
  assert.equal(filterReason(job({ work_mode: "onsite" }), f), "work_mode");
  // Ölkə seçilibsə: remote iş həmin ölkəyə/qitəyə açıq olmalıdır
  const pl = buildFilters({ worldwide: false, countries: ["PL"], remote_only: true });
  assert.equal(filterReason(job({ work_mode: "remote", geo: ["Europe"] }), pl), null);
  assert.equal(filterReason(job({ work_mode: "remote", geo: ["USA"] }), pl), "location");
});

test("work mode: common ways ads say 'hybrid' are recognised; plain office/remote stay as they are", async () => {
  const { detectWorkMode } = await import("../supabase/functions/_shared/matching.js");
  const m = (description, location = "Berlin, Germany", remote = false) => detectWorkMode({ title: "Frontend Developer", location, description, remote });
  assert.equal(m("Hybrid: 2 days a week in our Berlin office."), "hybrid");
  assert.equal(m("We offer a hybrid working model."), "hybrid");
  assert.equal(m("You work 3 days per week in the office, the rest from home."), "hybrid");
  assert.equal(m("This position is hybrid."), "hybrid");
  assert.equal(m("On-site in our Munich office."), "onsite");
  assert.equal(m("Fully remote team.", "Remote", true), "remote");
});
