# JobLevel: dünya üzrə axtarış və avtomatik müraciət — quraşdırma

> **Yalnız özünüz istifadə edirsinizsə: bu faylı yox, [BASLA.md](BASLA.md) faylını oxuyun** (3 addım, Google Cloud lazım deyil).
> Bu fayl çoxistifadəçili quraşdırma (Gmail OAuth, Edge Functions, server) üçündür.

Bu sənəd `BACKEND-QURASDIRMA.md`-dən sonra gəlir (Supabase layihəsi, `schema.sql`, `jobs.sql` artıq qurulub).

## Nə hazırdır

| Sahə | Fayllar |
|---|---|
| CV: orijinal PDF Storage-da, `cv_storage_path`, `cv_text`, yalnız PDF, köhnə CV yenisi uğurla yüklənənə qədər qalır | `profile.js`, `supabase/automatic-apply.sql`, `supabase/worldwide.sql` |
| Dashboard: avtomatik müraciət düyməsi, minimum faiz, hədəf vəzifə, ölkə/şəhər, CV vəziyyəti, tarixçə | `dashboard.html`, `profile.js`, `history.js`, `app.css` |
| Dünya üzrə axtarış: 200 ölkə, Worldwide, bir neçə ölkə, qitə, şəhər, Remote/Hybrid/On-site, dil, maaş, Junior/Middle/Senior, Full-time/Part-time | `countries.js`, `supabase/functions/find-jobs/`, `supabase/functions/_shared/` |
| CV-yə uyğunluq: bacarıqların çıxarılması, yaxın sahələr (Frontend → React, JavaScript...), 0–100 faiz, uyğun olmayanların atılması, mənbələr arası təkrarların silinməsi | `supabase/functions/_shared/matching.js` |
| Avtomatik müraciət: adapterlər, orijinal PDF, cover letter yoxdur, CAPTCHA → ötürülür, `needs_review`, təkrar qadağası, nəticənin qeydi | `automation-worker/` |
| Gmail: OAuth, PDF göndərişi, göndərilən e-poçtların tarixçədə izlənməsi | `supabase/functions/gmail-connect/`, `gmail-callback/`, `automation-worker/lib/gmail.js` |
| Təhlükəsizlik: RLS, şəxsi CV, şifrələnmiş Gmail token-i, Service Role yalnız serverdə | `supabase/worldwide.sql` |
| Maaş: aylıq/illik, başqa valyutalar ECB-nin canlı kursu ilə çevrilir | `_shared/matching.js`, `find-jobs/sources.ts` |
| Tarixçə izahları AZ / EN / RU (`detail_code`) | `history.js`, `i18n-auto.js` |
| Hesabı silmək (GDPR): CV faylları, Gmail token-i, bütün məlumatlar | `supabase/functions/delete-account/` |
| Məxfilik siyasəti (Google yoxlaması üçün şablon) | `privacy.html` |
| Testlər: avtomatik (`node --test tests/`) + real API sınağı | `tests/` |

## İş saytları haqqında vacib qeyd

**Pracuj.pl, LinkedIn, Indeed, Just Join IT, RocketJobs** saytlarının istifadə qaydaları botla vakansiya yığmağı və avtomatik müraciəti qadağan edir. Bu qaydaları pozmaq istifadəçinin hesabının bağlanmasına və hüquqi riskə səbəb ola bilər. Ona görə:

- Bu saytların adapterləri `automation-worker/adapters/index.js`-də var, amma form doldurmur. Belə vakansiya `needs_review` ("Yoxlama lazımdır") alır, istifadəçi linki açıb müraciəti özü edir.
- Bu saytlardakı elanları istifadəçi panelə **"+ Vakansiya əlavə et"** ilə əlavə edə bilər. Elanda e-poçt varsa, avtomatik e-poçt müraciəti işləyir.
- Avtomatik göndərmə **e-poçt** ilə olur: elanda müraciət ünvanı varsa, orijinal PDF istifadəçinin öz Gmail-indən göndərilir.
- Bir sayt gələcəkdə rəsmi API və ya partnyorluq versə, həmin adapterdə `apply()` yazılır. Səhifə açılandan sonra `detectCaptcha()` mütləq çağırılmalıdır.

**No Fluff Jobs**-dan yalnız saytın özünün yayımladığı RSS oxunur (robots.txt icazə verir); müraciəti istifadəçi özü edir.

Vakansiya mənbələri rəsmi, açıq API və RSS-lərdir. Tam siyahı `admin.html` səhifəsindədir. Birbaşa API-lər: **Adzuna** (19 ölkə, o cümlədən PL, DE, GB, US), Arbeitnow, Himalayas, RemoteOK, Jobicy.

## 1. Verilənlər bazası

Supabase → **SQL Editor** → New query, bu sırayla (hər birini ayrıca **Run**):

1. `supabase/automatic-apply.sql` (əvvəl işlətmisinizsə, keçin)
2. `supabase/worldwide.sql`
3. `supabase/sources.sql` (ölkələr üzrə mənbələr, hovuz və cron)
4. `supabase/cleanup.sql` (lazımsız vakansiyaların avtomatik silinməsi)

Hamısı təkrar işlədilə bilər. `sync-sources` funksiyası `--no-verify-jwt` ilə yüklənir.

## 2. Supabase CLI ilə funksiyaları yükləyin

Yeni funksiyalar ortaq `_shared` qovluğundan istifadə edir. Ona görə Dashboard redaktoru əvəzinə CLI lazımdır.

```powershell
npm install -g supabase
```

```powershell
supabase login
```

`JobLevel` qovluğunda (`YOUR_PROJECT_REF` = `config.js`-dəki URL-in əvvəlindəki kod):

```powershell
supabase link --project-ref YOUR_PROJECT_REF
```

```powershell
supabase functions deploy find-jobs
```

```powershell
supabase functions deploy gmail-connect
```

```powershell
supabase functions deploy gmail-callback --no-verify-jwt
```

```powershell
```

```powershell
supabase functions deploy delete-account
```

`gmail-callback` funksiyasında **Verify JWT sönülü** olmalıdır, çünki Google-dan gələn sorğuda Supabase girişi olmur. Təhlükəsizliyi bir dəfəlik, 10 dəqiqəlik `state` təmin edir.

## 3. Adzuna (istəyə görə, amma tövsiyə olunur)

1. https://developer.adzuna.com → qeydiyyat → **App ID** və **App Key**.
2. Supabase → Edge Functions → **Secrets**: `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`.

Açar olmasa, Adzuna sadəcə ötürülür, digər mənbələr işləyir.

## 4. Məxfilik siyasəti

`privacy.html` şablondur. Dərc etməzdən əvvəl `[KVADRAT MÖTƏRİZƏDƏKİ]` yerləri (ad/şirkət, ünvan, e-poçt, tarix, hosting) doldurun və mətni hüquqşünasla yoxladın. Saytın ünvanı ilə birlikdə (məs. `https://joblevel.vercel.app/privacy.html`) bu link Google OAuth consent screen-də **Privacy policy** sahəsinə yazılır.

## 5. Gmail (Google Cloud)

1. https://console.cloud.google.com → yeni layihə.
2. **APIs & Services → Library → Gmail API → Enable**.
3. **OAuth consent screen**: User type **External**; scopes: `openid`, `email`, `https://www.googleapis.com/auth/gmail.send`.
   Test zamanı **Test users**-ə öz e-poçtunuzu əlavə edin.
4. **Credentials → Create credentials → OAuth client ID → Web application**.
   **Authorized redirect URI**: `https://YOUR_PROJECT_REF.supabase.co/functions/v1/gmail-callback`
5. Şifrələmə açarı yaradın (PowerShell):
   ```powershell
   [Convert]::ToBase64String((1..32 | ForEach-Object { [byte](Get-Random -Maximum 256) }))
   ```
6. Supabase → Edge Functions → **Secrets**:
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
   - `TOKEN_ENCRYPTION_KEY` (5-ci addımdakı dəyər)
   - `APP_URL` = Dashboard-un tam ünvanı, məs. `https://joblevel.vercel.app/dashboard.html` (lokal test: `http://127.0.0.1:5500/dashboard.html`)

**Real müştərilər üçün:** `gmail.send` Google-un "sensitive" icazəsidir. Test rejimində yalnız Test users (ən çox 100) qoşula bilər. Hamı üçün açmaq üçün Google-a **app verification** müraciəti lazımdır: məxfilik siyasəti, domen, video nümayiş. Bu bir neçə həftə çəkə bilər.

## 6. Worker (daimi server)

Worker Supabase Edge Function-da işləmir, çünki uzun müddət işləyir. Node.js 20+ olan istənilən server uyğundur (VPS, Railway, Render, Fly.io).

```powershell
cd automation-worker
```

```powershell
npm install
```

`.env.example` faylını `.env` adı ilə kopyalayın və doldurun:
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API → service_role). **Bu açar yalnız serverdə qalır.**
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY`: Supabase sirləri ilə eyni dəyərlər.
- `DRY_RUN=true`: ilk sınaqlarda heç nə göndərilmir. Panel tarixçəsində "Test mode (DRY_RUN): not sent. Would e-mail …" görünür.

Bir dəfə işlətmək:

```powershell
npm start
```

Daimi rejim (hər 30 dəqiqədən bir):

```powershell
npm run loop
```

Hər şey düz görünəndə `.env`-də `DRY_RUN=false` yazın.

Limitlər (`.env`): bir istifadəçiyə gündə ən çox `DAILY_EMAIL_LIMIT=15` e-poçt, göndərişlər arasında `SEND_DELAY_MS=20000` (20 saniyə).

## 7. Worker necə qərar verir

1. `auto_apply_enabled = true` və PDF yüklənmiş istifadəçiləri götürür.
2. PDF-i Storage-dan yükləyir və onun həqiqətən PDF olduğunu (`%PDF-`) yoxlayır. Fayl heç vaxt dəyişdirilmir.
3. Vakansiyaları seçir: `score >= min_match_score`, status `new`/`ready`, əvvəl müraciət olunmayıb, eyni vəzifə+şirkətə başqa mənbədən də müraciət olunmayıb.
4. Elanda e-poçt varsa və Gmail qoşulubsa: əvvəlcə `pending` yazılır. Bazadakı unikal indeks bu anda dublikatı dayandırır. Sonra məktub Gmail ilə göndərilir: 2–3 sətirlik qeyd + orijinal PDF, **cover letter yoxdur**. Yalnız Gmail təsdiq edəndə `applied` yazılır və Gmail mesaj ID-si saxlanılır.
5. E-poçt yoxdursa: platforma adapteri → `needs_review`.
6. Gmail icazəsi geri götürülübsə: `failed` yazılır, panel "Yenidən qoşmaq lazımdır" göstərir.

Statuslar: `applied`, `pending`, `failed`, `captcha_skipped`, `needs_review`, `interview`, `rejected`. Göndərilmiş müraciəti istifadəçi tarixçədə "Müsahibə" və ya "Rədd edilib" kimi işarələyə bilər.

## 8. Son sınaqlar (yoxlama siyahısı)

Avtomatik testlər:

```powershell
node --test tests/
```

Real vakansiya API-lərinə qarşı sınaq (Deno lazımdır, internet lazımdır):

```powershell
deno run --allow-net --allow-env tests/sources-live.ts
```

Əl ilə (Supabase-ə qoşulmuş saytda):

- [ ] **PDF yükləmə:** PDF yükləyin → "Yüklənib" görünür, "PDF-i aç" eyni faylı açır. `.docx` seçin → "Yalnız PDF". Supabase → Storage → `candidate-cvs/<user-id>/` qovluğunda yalnız bir fayl var.
- [ ] **Köhnə CV qorunur:** internetsiz və ya səhv faylla yenidən yükləməyə çalışın → köhnə CV yerində qalır.
- [ ] **Dünya üzrə axtarış:** "Bütün dünya" → Yadda saxla → "Yeni vakansiya tap" → fərqli ölkələrdən vakansiyalar.
- [ ] **Ölkə filtrləri:** Poland + Germany → yalnız PL/DE ofis işləri və Avropaya açıq remote işlər. Avropa qitəsi → bütün Avropa. Şəhər "Warsaw" → ofis işləri yalnız Varşavada.
- [ ] **CV uyğunluğu:** React CV ilə "Frontend Developer" → React/JavaScript vakansiyaları yüksək faiz, Java backend vakansiyaları siyahıya düşmür. Kartda CV-dəki bacarıqlar yaşıl nişanla görünür.
- [ ] **Pracuj.pl:** Pracuj.pl elanını "+ Vakansiya əlavə et" ilə əlavə edin (e-poçtsuz) → worker → tarixçədə "Yoxlama lazımdır: Pracuj.pl…".
- [ ] **Gmail:** "Gmail-i qoş" → Google → geri qayıdır, "Qoşulub". Özünüzün ikinci e-poçt ünvanı ilə bir vakansiya əlavə edin (təsvirdə `jobs@sizin-domen.com`), `DRY_RUN=false` → worker → məktub gəlir, əlavədəki PDF orijinal ilə eynidir, cover letter yoxdur. Tarixçədə "Müraciət göndərilib".
- [ ] **Təkrar qadağası:** worker-i yenidən işlədin → eyni vakansiyaya ikinci məktub getmir.
- [ ] **Yalnız remote:** "🏠 Yalnız remote işlər" qutusunu işarələyin → Yadda saxla → "Yeni vakansiya tap" → yalnız remote vakansiyalar gəlir; worker hybrid/ofis işlərinə müraciət etmir.
- [ ] **Maaş:** ayda ən az 10 000 PLN yazın → illik 25 000 EUR olan vakansiya siyahıya düşmür, 40 000 EUR olan düşür.
- [ ] **Hesabı silmək:** test hesabında "Hesabımı sil" → DELETE → Supabase-də istifadəçi, cədvəl sətirləri və `candidate-cvs/<id>/` qovluğu yoxdur.
- [ ] **Dashboard:** tarixçədə şirkət, vakansiya, ölkə, tarix, kanal, status görünür; filtrlər işləyir.

## JobLevel-in əsas qaydaları (kodda qorunur)

1. Bütün dünya üzrə iş axtarılır, istifadəçi ölkələri seçir.
2. Orijinal PDF dəyişdirilmir (test: `MIME attaches the original PDF byte-for-byte`).
3. Cover letter yoxdur (test: `no cover letter anywhere`).
4. CAPTCHA yan keçilmir (test: `worker never bypasses CAPTCHA`).
5. Eyni vakansiyaya təkrar müraciət olunmur (bazada unikal indeks + worker yoxlaması).
6. Uyğun olmayan işlərə müraciət olunmur (`min_match_score`).
7. Bütün müraciətlər Dashboard-da görünür (`application_history`).
