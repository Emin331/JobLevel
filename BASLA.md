# JobLevel: buradan başlayın (tam avtomatik, kompüter sönülü olsa belə)

Bir dəfə ~10 dəqiqə quraşdırma edirsiniz. Ondan sonra **Supabase serverində** (buludda), kompüteriniz sönülü olsa belə:
- hər 3 saatda bir dəfə bütün mənbələrdə sizə uyğun vakansiyalar axtarılır (mənbələr növbə ilə, hər 10 dəqiqədə biri),
- hər 10 dəqiqədən bir uyğun vakansiyalara orijinal PDF CV-niz Gmail-inizdən göndərilir,
- hər şey paneldə "Müraciət tarixçəsi"nə yazılır.

Pulsuzdur: Supabase-in pulsuz planı kifayətdir, ayrıca server lazım deyil.

---

## 1. Gmail App Password (3 dəqiqə)

1. myaccount.google.com → **Security** → **2-Step Verification** açıq olsun.
2. myaccount.google.com/apppasswords → ad yazın: `JobLevel` → **Create**.
3. Göstərilən 16 hərfli parolu bir yerə qeyd edin.

## 2. BULUD-QURASDIR.cmd (5 dəqiqə)

Qovluqdakı **`BULUD-QURASDIR.cmd`** faylına iki klik edin və suallara cavab verin:

| Sual | Haradan |
|---|---|
| Project URL | Supabase → Project Settings → API |
| Gmail ünvanı və App Password | 1-ci addım |
| JobLevel-ə hansı e-poçtla daxil olursunuz | Sayta giriş e-poçtunuz (CV yalnız bu hesabdan göndərilir) |
| Real göndərsin? | İlk dəfə **Enter** (sınaq rejimi) tövsiyə olunur |

Brauzerdə Supabase girişi açılacaq, təsdiqləyin. Skript qalanını özü edir:
1. Sirləri Supabase-də saxlayır (kompüterdə heç nə qalmır).
2. Funksiyaları yükləyir.
3. Bazanı yeniləyir.
4. Hər 10 dəqiqəlik cron qurur.
5. Sınaq çağırışı edir.

> SQL-i avtomatik işlətmək alınmasa, skript SQL-i kopyalayıb Supabase SQL Editor-u açacaq:
> **Ctrl+V → Run** basın, sonra pəncərəyə qayıdıb Enter basın.

## 3. Paneldə

1. **CV-niz**: PDF yükləyin.
2. **Axtardığınız iş**: vəzifə, bacarıqlar, ölkələr (və ya Bütün dünya, Yalnız remote) → **Yadda saxla**.
3. **Avtomatik müraciət**: açın.

Kartın yuxarısında **"İşləyir · son yoxlama ... · son axtarış ..."** görünəcək. Bundan sonra kompüteri söndürə bilərsiniz.

## Sınaq rejimindən real rejimə

İlk gün tarixçədə "Sınaq rejimi: göndərilmədi, X ünvanına göndəriləcəkdi" yazıları görünəcək.
Hər şey düzgündürsə, **`REJIM.cmd`** → `1` (REAL). Sınağa qayıtmaq: `2`.

## 4. "Apply" düyməsi olan saytlar: SAYTLAR.cmd

E-poçtu olmayan vakansiyalar üçün **`SAYTLAR.cmd`**-yə iki klik edin (kompüter açıq olmalıdır, bulud bunu edə bilmir).
İlk dəfə Supabase `secret` açarını, telefon, şəhər və s. soruşur. Sonra vakansiyaları 5-5 açır:

| Sayt | Nə olur |
|---|---|
| Şirkətin formasıdır (Greenhouse, Lever, Ashby, Workable, Recruitee...) | Forma dolur, PDF qoşulur. Tamdırsa və CAPTCHA yoxdursa, özü göndərilir |
| Formada cavabı bilinməyən sual və ya CAPTCHA var | Dolmuş pəncərə açıq qalır: siz tamamlayıb göndərirsiniz |
| Himalayas, Remote OK, Arbeitnow... | Elan açılır, "Apply" basırsınız, açılan forma özü dolur |
| LinkedIn, Indeed, Pracuj.pl, Just Join IT, No Fluff Jobs, RocketJobs | Adi brauzerinizdə açılır, müraciəti özünüz edirsiniz |

- Tez-tez verilən sualların cavabını `automation-worker\cavablar.json` → `suallar` bölməsinə yazın: nə qədər çox cavab, o qədər çox forma özü gedir.
  `cavab` formadakı variantla eyni olmalıdır (məs. `Yes`, `No`). Boş cavab istifadə olunmur.
- Açılmış, amma göndərilməmiş vakansiyaları yenidən açmaq: `SAYTLAR.cmd -Again`.

## 5. Azərbaycan: jobsearch.az və boss.az

**jobsearch.az (avtomatik):** `AZ-SAYTLAR.cmd`-yə iki klik edin. Vəzifənizə uyğun yeni elanları açır, "Müraciət et" düyməsindəki
e-poçtu oxuyur və siyahınıza yazır. CV-ni sonra bulud göndərir. Birinci dəfədən sonra "hər gün 10:00-da" işləməyi təklif edir.

**boss.az (bir klik):** qaydaları (8.3) avtomatik proqramı qadağan edir, ona görə elanı siz açırsınız:
1. Paneldə **+ Vakansiya əlavə et** → **JobLevel-ə at** düyməsini əlfəcin panelinə sürüşdürün (bir dəfə).
2. boss.az-da elanı açın → **Əlaqə saxla** → əlfəcinə klikləyin → paneldə **Əlavə et**. CV-ni bulud göndərir.

- Paneldə ölkə seçmisinizsə, **Azərbaycan** da seçilməlidir.
- CV yalnız minimum faizi keçən elanlara gedir. Yerli elanlar qısa olur və faiz aşağı çıxır: sürgünü 50% ətrafına endirin.

---

## v8-də əlavə olunan mənbələr

- **Remote saytlar:** Remote First Jobs, Real Work From Anywhere, NoDesk, Golangprojects, Python.org Jobs, WordPress Jobs, Hacker News (əvvəlki ay da).
- **Şirkətlərin rəsmi vakansiya siyahıları:** GitLab, Grafana Labs, Canonical, Mozilla, Automattic, Wikimedia, Cloudflare, PostHog, Supabase, Zapier, n8n, Linear, ElevenLabs, Jobgether, Spotify.
  Bunlarda e-poçt yox, forma olur: `SAYTLAR.cmd` doldurur.

## Avtomatik təmizləmə

Sistem hər dövrdə siyahını özü təmizləyir. **Silinir:** minimum faizdən aşağı, vaxtı bitmiş, "Keçildi" / "Rədd" etdiyiniz və 30 gündən köhnə vakansiyalar.
**Silinmir:** müraciət edilənlər. Onlar **"Müraciət edilənlər"** bölməsində qalır: hansı şirkət, hansı sayt, hansı ünvan, nə vaxt.
Silinən elan axtarışda yenidən gəlmir. Minimum faizi qaldırsanız, ondan aşağı qalanlar da silinir.

## Bilməli olduğunuz

- **Avtomatik göndəriş yalnız elanda müraciət e-poçtu olanda mümkündür.** LinkedIn, Indeed, Pracuj.pl və bir çox
  iş saytı botla müraciəti qadağan edir. Belə vakansiyalar tarixçədə **"Yoxlama lazımdır"** kimi çıxır:
  `SAYTLAR.cmd` onları açır. Sınaqda real vakansiyaların çoxu bu növ idi.
- **Limitlər:** gündə ən çox 10 məktub (quraşdırmada dəyişilir), hər 10 dəqiqədə ən çox 3 məktub. Bu, Gmail-in sizi spam kimi işarələməməsi üçündür.
- Eyni vakansiyaya **iki dəfə** göndərilmir, CAPTCHA **yan keçilmir**, cover letter **yoxdur**.
- **Dayandırmaq:** paneldə "Avtomatik müraciət"i bağlayın. Tam dayandırmaq üçün Supabase SQL Editor-da:
  `select cron.unschedule('joblevel-auto-run');`
- **Ölkə mənbələri:** paneldə "Ölkələr üzrə iş saytları". İdarəetmə: **Admin panel** (`admin.html`), yalnız admin hesabı üçün.
  "Avtomatik" saytlardan vakansiyalar özü yığılır, "Əl ilə" olanlar yalnız link kimi açılır.
- **Log:** Supabase → Edge Functions → auto-run → Logs.
- Polşa vakansiyalarının çoxu üçün pulsuz Adzuna açarı tövsiyə olunur (developer.adzuna.com). Skript açarı soruşur.

## Kompüterdə işlətmək (istəyə görə, lazım deyil)

Bulud işləyirsə, kompüter variantı **lazım deyil**, ikisini birlikdə işlətməyin.
Buna baxmayaraq istəsəniz: `automation-worker\QURASDIR.cmd` (dayandırmaq: `DAYANDIR.cmd`).
