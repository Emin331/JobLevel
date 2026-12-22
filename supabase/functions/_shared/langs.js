// Çoxdilli axtarış: vəzifə adları ölkənin dilində. İki iş görür:
//  1) roleQueries(role, "DE") -> ["frontend developer", "frontend entwickler"]  (mənbədə axtarış üçün)
//  2) localize("Programista Frontend") -> "developer frontend"                  (CV ilə müqayisə üçün)
const plain = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/ı/g, "i");

/** @type {Record<string, string[]>} ölkə -> yerli dillər */
export const COUNTRY_LANGS = {
  DE: ["de"], AT: ["de"], LI: ["de"], CH: ["de", "fr", "it"], FR: ["fr"], BE: ["nl", "fr"], LU: ["fr", "de"], MC: ["fr"], NL: ["nl"], PL: ["pl"],
  ES: ["es"], AR: ["es"], CL: ["es"], CO: ["es"], MX: ["es"], PE: ["es"], UY: ["es"], EC: ["es"], VE: ["es"], BO: ["es"], PY: ["es"], CR: ["es"],
  PA: ["es"], GT: ["es"], HN: ["es"], NI: ["es"], SV: ["es"], DO: ["es"], CU: ["es"], PR: ["es"], AD: ["es"], GQ: ["es"],
  PT: ["pt"], BR: ["pt"], AO: ["pt"], MZ: ["pt"], CV: ["pt"], GW: ["pt"], ST: ["pt"], IT: ["it"], SM: ["it"], VA: ["it"],
  SE: ["sv"], DK: ["da"], NO: ["no"], FI: ["fi", "sv"], EE: ["et"], LV: ["lv"], LT: ["lt"], CZ: ["cs"], SK: ["sk"], HU: ["hu"], RO: ["ro"], MD: ["ro", "ru"],
  BG: ["bg"], HR: ["hr"], RS: ["hr"], BA: ["hr"], ME: ["hr"], SI: ["sl"], MK: ["bg"], GR: ["el"], CY: ["el"], TR: ["tr"], AZ: ["az", "ru"],
  RU: ["ru"], BY: ["ru"], KZ: ["ru"], KG: ["ru"], TJ: ["ru"], UZ: ["ru"], AM: ["ru"], UA: ["uk", "ru"], IR: ["fa"], JP: ["ja"], KR: ["ko"],
  CN: ["zh"], TW: ["zh"], HK: ["zh"], MO: ["zh"], ID: ["id"], MY: ["id"], VN: ["vi"], IL: ["he"],
  SA: ["ar"], EG: ["ar"], JO: ["ar"], IQ: ["ar"], SY: ["ar"], YE: ["ar"], OM: ["ar"], KW: ["ar"], BH: ["ar"], QA: ["ar"], AE: ["ar"], LY: ["ar"], SD: ["ar"], PS: ["ar"], LB: ["ar", "fr"],
  MA: ["fr", "ar"], TN: ["fr", "ar"], DZ: ["fr", "ar"], SN: ["fr"], CI: ["fr"], ML: ["fr"], NE: ["fr"], BF: ["fr"], BJ: ["fr"], TG: ["fr"], GA: ["fr"],
  CM: ["fr"], CG: ["fr"], CD: ["fr"], TD: ["fr"], CF: ["fr"], GN: ["fr"], DJ: ["fr"], KM: ["fr"], MG: ["fr"], BI: ["fr"], HT: ["fr"], MR: ["fr", "ar"],
};

/** @type {Record<string, Record<string, string[]>>} ingiliscə söz -> dil -> yerli yazılışlar (birincisi axtarışda işlənir) */
const WORDS = {
  developer: {
    de: ["entwickler"], fr: ["développeur", "developpeuse"], nl: ["ontwikkelaar"], pl: ["programista", "programistka"], es: ["desarrollador", "programador"],
    pt: ["programador", "desenvolvedor"], it: ["sviluppatore", "programmatore"], sv: ["utvecklare"], da: ["udvikler"], no: ["utvikler"], fi: ["kehittäjä", "ohjelmoija"],
    et: ["arendaja"], lv: ["programmētājs", "izstrādātājs"], lt: ["programuotojas"], cs: ["vývojář", "programátor"], sk: ["vývojár"], hu: ["fejlesztő"], ro: ["programator", "dezvoltator"],
    bg: ["разработчик", "програмист"], hr: ["programer", "razvojni inženjer"], sl: ["razvijalec"], el: ["προγραμματιστής"], tr: ["geliştirici", "yazılımcı"], az: ["proqramçı", "proqramist"],
    ru: ["разработчик", "программист"], uk: ["розробник", "програміст"], fa: ["برنامه نویس", "توسعه دهنده"], ja: ["開発者", "エンジニア"], ko: ["개발자"], zh: ["开发工程师", "工程師"],
    id: ["pengembang"], vi: ["lập trình viên"], he: ["מפתח"], ar: ["مطور"],
  },
  engineer: {
    de: ["ingenieur"], fr: ["ingénieur"], nl: ["ingenieur"], pl: ["inżynier"], es: ["ingeniero"], pt: ["engenheiro"], it: ["ingegnere"], sv: ["ingenjör"], da: ["ingeniør"], no: ["ingeniør"],
    fi: ["insinööri"], et: ["insener"], lv: ["inženieris"], lt: ["inžinierius"], cs: ["inženýr"], sk: ["inžinier"], hu: ["mérnök"], ro: ["inginer"], bg: ["инженер"], hr: ["inženjer"], sl: ["inženir"],
    el: ["μηχανικός"], tr: ["mühendis"], az: ["mühəndis"], ru: ["инженер"], uk: ["інженер"], fa: ["مهندس"], id: ["insinyur"], vi: ["kỹ sư"], he: ["מהנדס"], ar: ["مهندس"],
  },
  designer: { pl: ["projektant"], es: ["diseñador"], pt: ["designer"], fr: ["concepteur"], it: ["progettista"], cs: ["designér"], ro: ["designer"], ru: ["дизайнер"], uk: ["дизайнер"], bg: ["дизайнер"], tr: ["tasarımcı"], az: ["dizayner"], fa: ["طراح"], ar: ["مصمم"] },
  manager: { fr: ["responsable"], pl: ["kierownik", "menedżer"], es: ["gerente"], pt: ["gestor", "gerente"], it: ["responsabile"], cs: ["manažer"], ru: ["менеджер", "руководитель"], uk: ["менеджер"], bg: ["мениджър"], tr: ["müdür", "yönetici"], az: ["menecer"], fa: ["مدیر"], ar: ["مدير"] },
  accountant: { de: ["buchhalter"], fr: ["comptable"], nl: ["boekhouder"], pl: ["księgowy", "księgowa"], es: ["contable", "contador"], pt: ["contabilista", "contador"], it: ["contabile"], sv: ["redovisningsekonom"], cs: ["účetní"], hu: ["könyvelő"], ro: ["contabil"], ru: ["бухгалтер"], uk: ["бухгалтер"], bg: ["счетоводител"], tr: ["muhasebeci"], az: ["mühasib"], fa: ["حسابدار"], ar: ["محاسب"] },
  analyst: { de: ["analyst"], fr: ["analyste"], pl: ["analityk"], es: ["analista"], pt: ["analista"], it: ["analista"], cs: ["analytik"], ru: ["аналитик"], uk: ["аналітик"], tr: ["analist"], az: ["analitik"] },
  teacher: { de: ["lehrer"], fr: ["enseignant", "professeur"], pl: ["nauczyciel"], es: ["profesor"], pt: ["professor"], it: ["insegnante"], ru: ["учитель"], uk: ["вчитель"], tr: ["öğretmen"], az: ["müəllim"] },
  nurse: { de: ["pflegefachkraft"], fr: ["infirmier"], pl: ["pielęgniarka"], es: ["enfermero", "enfermera"], pt: ["enfermeiro"], it: ["infermiere"], ru: ["медсестра"], tr: ["hemşire"], az: ["tibb bacısı"] },
  graphic: { az: ["qrafik"] }, marketing: { az: ["marketinq"] }, specialist: { az: ["mütəxəssis"] }, lawyer: { az: ["hüquqşünas"] }, architect: { az: ["memar"] }, cook: { az: ["aşpaz"] },
  driver: { de: ["fahrer"], fr: ["chauffeur"], pl: ["kierowca"], es: ["conductor"], pt: ["motorista"], it: ["autista"], ru: ["водитель"], uk: ["водій"], tr: ["şoför"], az: ["sürücü"] },
};

// Uzun yazılış əvvəl: "programmatore" "programmator"-dan qabaq dəyişsin
const TABLE = Object.entries(WORDS).flatMap(([en, l]) => Object.values(l).flat().map((w) => [plain(w), en])).filter(([w, en]) => w !== en)
  .sort((a, b) => b[0].length - a[0].length);
const ANY = new RegExp([...new Set(TABLE.map(([w]) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))].join("|"), "g");
const TO_EN = new Map(TABLE.slice().reverse());

/** Yerli vəzifə sözlərini ingiliscəyə çevirir, birləşik sözlər də: "Frontendentwickler" -> "frontend developer". Mətn norm() olunmuş olmalıdır. */
export function localize(t) {
  if (!t) return t;
  return t.replace(ANY, (m) => ` ${TO_EN.get(m)} `).replace(/\s+/g, " ").trim();
}

/** Mənbədə axtarış sorğuları: ingiliscə + ölkənin dillərində. */
export function roleQueries(role, country) {
  const r = plain(role).replace(/\s+/g, " ").trim();
  if (!r) return [];
  const out = [r];
  for (const l of COUNTRY_LANGS[String(country || "").toUpperCase()] || []) {
    const q = r.split(" ").map((w) => WORDS[w]?.[l]?.[0] ?? w).join(" ");
    if (!out.includes(q)) out.push(q);
  }
  return out;
}
