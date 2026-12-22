# JobLevel backend: qurasdirma telimati

Bu addimlardan sonra musteriler saytda **real qeydiyyatdan kece**, **daxil ola**, **parolunu berpa ede** ve **oz panelini** gore bilecek.
Odenis (kart) novbeti merhelede qosulacaq.

## Fayllar

| Fayl | Ne edir |
|---|---|
| `joblevel.html` | Esas sehife. Qeydiyyat, giris ve parol berpasi penceresi |
| `dashboard.html` | Musteri paneli: hesab ve abunelik melumati, cixis |
| `reset.html` | Emaildeki linkden sonra yeni parol teyin etmek |
| `config.js` | Supabase acarlari (siz dolduracaqsiniz) |
| `auth.js` | Supabase qosulmasi (butun sehifeler ucun ortaq) |
| `app.css` | Panel ve hesab sehifelerinin dizayni |
| `i18n.js` | 3 dil (AZ / EN / RU): butun tercumeler ve dil duymeleri |
| `supabase/schema.sql` | Verilenler bazasi cedveli ve tehlukesizlik qaydalari |

## 1. Supabase layihesi yaradin (pulsuz)

1. **supabase.com** saytina daxil olun ve **Start your project** basin. GitHub ve ya email ile qeydiyyatdan kecin.
2. **New project** basin:
   - Name: `joblevel`
   - Database password: guclu bir parol yazin ve ozunuzde saxlayin
   - Region: size en yaxin olani secin (meselen, Frankfurt)
3. Layihe 1-2 deqiqeye hazir olacaq.

## 2. Verilenler bazasini qurun

1. Sol menyuda **SQL Editor** acin ve **New query** basin.
2. `supabase/schema.sql` faylini acin, icindekilerin hamisini kopyalayib bura yapisdirin.
3. **Run** basin. "Success" yazisi cixmalidir.

## 3. Acarlari `config.js` faylina yazin

1. Sol menyuda **Project Settings** (disli ikonu) -> **API** acin.
2. Iki melumati kopyalayin:
   - **Project URL** (meselen, `https://abcd1234.supabase.co`)
   - **anon public** acari (uzun setir, `eyJ...` ile baslayir)
3. `config.js` faylini acin ve doldurun:
   ```js
   window.BL_CONFIG = {
     SUPABASE_URL: "https://abcd1234.supabase.co",
     SUPABASE_ANON_KEY: "eyJ..."
   };
   ```
4. Fayli saxlayin.

**Diqqet:** `anon public` acarini bu fayla yazmaq tehlukesizdir, cunki o brauzer ucundur. **`service_role` acarini hec vaxt bu fayla yazmayin ve hec kime gondermeyin.**

## 4. Email linklerini ayarlayin

Qeydiyyat ve parol berpasi ucun Supabase musteriye email gonderir. Linkin sizin saytiniza qayitmasi ucun:

1. **Authentication** -> **URL Configuration** acin.
2. **Site URL**: saytinizin unvani. Lokal test ucun: `http://127.0.0.1:5500`
3. **Redirect URLs** bolmesine elave edin:
   - `http://127.0.0.1:5500/**`
   - Sayt internete cixanda onun unvani da, meselen `https://joblevel.vercel.app/**`

## 5. Lokal test

Sehifeni fayla iki defe klikleyib acmayin (`file://`). Email linkleri bele islemir. Lokal server ile acin:

- **VS Code**: **Live Server** genislemesini qurasdirin, `joblevel.html` uzerinde sag klik basib **Open with Live Server** secin. O, `http://127.0.0.1:5500` unvaninda acilacaq.

Yoxlayin:
1. **Start free for 3 days** -> email ve parol yazin -> **Continue**.
2. Emailinize tesdiq linki gelecek. Linke basin, **dashboard** acilacaq.
3. **Log out** -> yeniden **Log in** ile daxil olun.
4. **Log in** -> **Forgot password?** -> emaile gelen linkle yeni parol teyin edin.
5. Supabase-de **Authentication -> Users** bolmesinde yeni musterini goreceksiniz.

## Bilmeli olduqlariniz

- **Pulsuz planin email limiti:** Supabase-in oz email xidmeti saatda yalniz bir nece email gonderir ve yalniz test ucundur. Real musteriler ucun **Authentication -> SMTP Settings** bolmesinde oz email xidmetinizi qosun (meselen, Resend ve ya Brevo).
- **Tesdiqsiz giris:** testi suretlendirmek isteseniz, **Authentication -> Providers -> Email -> Confirm email** ayarini muveqqeti sondure bilersiniz. Real istifadede onu yeniden yandirin.
- **Abunelik saheleri:** musteri oz profilinde abunelik veziyyetini deyise bilmez. Bu saheleri yalniz odenis sistemi yenileyecek (novbeti merhele).

---

# AI muraciet sistemi: qurasdirma

Panelde musteri CV-sini ve isteklerini yazir, sistem uygun vakansiyalari tapir ve AI her vakansiya ucun uygunluq bali ve CV bendleri hazirlayir. Cover letter yazilmir. Avtomatik muraciet, dunya uzre filtrler ve Gmail ucun AUTOMATIC-APPLY-SETUP.md faylina baxin.

Yeni fayllar:

| Fayl | Ne ucundur |
|---|---|
| `supabase/jobs.sql` | CV, istekler ve vakansiyalar ucun cedveller |
| `supabase/functions/find-jobs/index.ts` | Uygun vakansiyalari tapan server funksiyasi |
| `jobs.js`, `i18n-jobs.js` | Paneldeki yeni hisse ve onun 3 dilde metnleri |

## A. Cedvelleri qurun
**SQL Editor** -> New query -> `supabase/jobs.sql` faylinin hamisini yapisdirin -> **Run**.

## Pulsuz yol (API olmadan)
`config.js`-de `AI_ENABLED: false` olanda (indiki ayar) panelde yalniz **"AI ucun kopyala"** duymesi gorunur: CV + vakansiya + telimat kopyalanir, siz oz AI sohbetinize yapisdirib gonderirsiniz. Xerc yoxdur. Bu yol ucun yalniz **A** ve **C**-de `find-jobs` funksiyasi lazimdir; B addimini ve `prepare-application` funksiyasini kecin.

## B. Avtomatik AI (istege gore)
`prepare-application` server funksiyasi bu repoda yoxdur, ona gore `AI_ENABLED: false` qalmalidir.

## C. Funksiyalari yukleyin
Supabase -> **Edge Functions** -> **Deploy a new function** -> **Via Editor**:
1. Ad: `find-jobs`. Redaktordaki numune kodu silin, `supabase/functions/find-jobs/index.ts` faylinin hamisini yapisdirin, **Deploy** basin.

Adlar deqiq bele olmalidir. "Verify JWT" ayarini acik saxlayin.

## D. Yoxlayin
Panelde: CV-ni yukleyin (PDF) ve ya yapisdirin, vezife ve bacariqlari yazin -> **Yadda saxla** -> **Yeni vakansiya tap**.

## Bilmeli olduqlariniz
- **Muraciet gondermek:** sistem muracieti hazirlayir, musteri "Vakansiyani ac ve muraciet et" ile sirketin saytinda ozu gonderir. LinkedIn ve bir cox is saytlari avtomatik muraciet gondermeyi qadagan edir.
- **Vakansiya menbeleri:** Arbeitnow (Avropa), Himalayas, Remote OK, Jobicy (remote isler, butun dunya). Hamisi pulsuzdur; sert: menbe adi saytda gorunmeli ve "muraciet" orijinal elana aparmalidir (panelde var). Arbeitnow kommersiya istifadesi ucun razilasma isteyir: odenisli satisdan evvel onlara yazin. Remotive istifade olunmur (qaydalari icaze vermir).
- **Musteri ozu de vakansiya elave ede biler** (istenilen saytdan) ve AI ona da muraciet hazirlayir.
