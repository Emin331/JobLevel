// JobLevel: 3 dil (Azerbaycan, Ingilis, Rus).
// Istifade: <span data-i18n="acar"></span>, <input data-i18n-placeholder="acar">,
// HTML olan metnler ucun data-i18n-html. JS-de: I18N.t('acar', { email: '...' }).
(function () {
  const DICT = {
    en: {
      'meta.title': 'JobLevel — AI that applies to jobs while you sleep',
      'nav.menu': 'Menu', 'nav.why': 'Benefits', 'nav.how': 'How it works', 'nav.pricing': 'Pricing', 'nav.faq': 'Questions',
      'nav.jobs': 'Jobs', 'nav.search': 'Search', 'nav.cv': 'My CV', 'nav.auto': 'Auto-apply', 'nav.history': 'History',
      'nav.login': 'Log in', 'nav.dashboard': 'Dashboard', 'lang.label': 'Language',

      'hero.tag': 'AI-powered job application platform',
      'hero.title1': 'Built to get you interviews,', 'hero.title2': 'not just applications.',
      'hero.text': "We find roles that fit your experience, apply while they're fresh, and tailor every CV to make your value clear.",
      'hero.cta': 'Start free for 3 days', 'hero.note': 'Card required · Cancel anytime',

      'adv.kicker': 'The JobLevel advantage', 'adv.title': 'The right job. The right moment. The right story.',
      'f1.t': 'Find your fit', 'f1.p': 'We look beyond titles and keywords to target roles, industries, and companies where your experience makes sense.',
      'f2.t': 'Be early', 'f2.p': 'We prioritize newly posted roles, so your application reaches the queue before it fills up.',
      'f3.t': 'Make your experience count', 'f3.p': 'Every CV highlights relevant experience and measurable results for the role you want.',

      'how.kicker': 'How it works', 'how.title': 'Set it up once. We do the rest.',
      's1.t': 'Tell us what you want', 's1.p': 'Upload your CV and choose your target roles, locations, and preferences.',
      's2.t': 'We prepare each application', 's2.p': 'We find matching roles and tailor your application for each one.',
      's3.t': 'Track every move', 's3.p': 'See what was submitted and follow your job search from one dashboard.',

      'price.kicker': 'Pricing', 'price.title': 'Choose the plan that fits you', 'price.sub': 'Cancel anytime.',
      'plan.popular': 'Most popular', 'plan.trial': '3 days free', 'plan.month': ' / month', 'plan.soon': 'Coming soon',
      'plan.cta': 'Start free for 3 days →',
      'std.day': 'Up to 10 applications per day', 'std.l1': 'Up to 300 applications per month',
      'std.l2': 'Target roles, industries, and company types', 'std.l3': 'Tailored CV and cover letter for every role',
      'std.l4': 'Newly posted roles prioritized',
      'pro.day': 'Up to 25 applications per day', 'pro.l1': 'Up to 750 automatic applications per month',
      'prem.day': 'Up to 50 applications per day', 'prem.l1': 'Up to 1,500 automatic applications per month',
      'plan.allStd': 'All Standard features', 'plan.support': 'Priority support',

      'faq.kicker': "Questions", 'faq.title': "Good to know",
      'q1': "What does JobLevel do?", 'a1': "Add your CV and tell us what job you want and where. JobLevel finds jobs that suit you, applies by e-mail when it can, and shows everything in your dashboard.",
      'q2': "Which job sites do you work with?", 'a2': "We collect jobs from sites that officially allow it. If a job has an application e-mail, your CV is sent there. For other jobs you get a direct link and apply yourself.",
      'q3': "Which fields have the most jobs?", 'a3': "Most jobs are in business, IT, marketing, sales, operations, finance and design. You pick the field that suits you.",
      'q4': "Is my CV changed for each job?", 'a4': "No. Your original PDF is sent exactly as you uploaded it.",
      'q5': "What type of CV file do I need?", 'a5': "A PDF file, up to 10 MB.",
      'q6': "In which language should I write my CV?", 'a6': "English is fine for most jobs. If you want to work in one country, a CV in its language can help.",
      'q7': "In which countries can I look for a job?", 'a7': "You can search the whole world or pick only the countries you need. The number of jobs is different in each country.",
      'q8': "Does JobLevel hire people?", 'a8': "No. We are not a recruitment agency. We only help you find jobs and apply.",
      'q9': "What do the 3 free days mean?", 'a9': "You can try the Standard plan free for 3 days. Payment is not connected yet, so nobody is charged now.",
      'q10': "Can I stop my subscription easily?", 'a10': "Yes, that is the plan. Once payment is connected, you will be able to cancel it in your account.",
      'q11': "What if a job does not suit me?", 'a11': "Change your job title, countries or excluded words at any time. You see every application in your dashboard.",
      'q12': "How can I write to you?", 'a12': "We will add our contact details here soon.",

      'foot.tag': 'Applies on your behalf.', 'foot.copy': '© 2026 JobLevel. All rights reserved.',

      'auth.close': 'Close', 'auth.email': 'Email address', 'auth.password': 'Password', 'auth.pwPh': 'At least 8 characters',
      'auth.signup.title': 'Create your account', 'auth.signup.desc': 'Start your JobLevel journey.', 'auth.signup.btn': 'Continue →',
      'auth.login.title': 'Log in', 'auth.login.desc': 'Welcome back to JobLevel.', 'auth.login.btn': 'Log in →',
      'auth.reset.title': 'Reset your password', 'auth.reset.desc': "Enter your email and we'll send you a reset link.", 'auth.reset.btn': 'Send reset link →',
      'auth.forgot': 'Forgot password?', 'auth.haveAcc': 'Already have an account?', 'auth.loginLink': 'Log in',
      'auth.noAcc': 'No account yet?', 'auth.signupLink': 'Sign up',

      'msg.invalidEmail': 'Please enter a valid email address.', 'msg.shortPw': 'Password must be at least 8 characters.',
      'msg.wait': 'Please wait…',
      'msg.confirmSent': 'Almost done! We sent a confirmation link to {email}. Open it to activate your account.',
      'msg.resetSent': 'If an account exists for {email}, a reset link is on its way.',

      'err.notConfigured': 'Backend is not connected yet: add your Supabase URL and anon key to config.js.',
      'err.libFail': 'Could not load the Supabase library. Check your internet connection.',
      'err.badLogin': 'Incorrect email or password.', 'err.notConfirmed': 'Please confirm your email first. Check your inbox.',
      'err.exists': 'An account with this email already exists. Try logging in.',
      'err.rate': 'Too many attempts. Please wait a minute and try again.',
      'err.network': 'Network error. Check your connection and try again.',

      'dash.title': 'Dashboard — JobLevel', 'dash.loading': 'Loading your account…', 'dash.logout': 'Log out',
      'dash.welcome': 'Welcome back 👋', 'dash.sub': "Here's an overview of your JobLevel account.",
      'dash.account': 'Account', 'dash.email': 'Email', 'dash.since': 'Member since', 'dash.confirmed': 'Email confirmed',
      'yes': 'Yes', 'no': 'No',
      'dash.subscription': 'Subscription', 'dash.status': 'Status', 'dash.plan': 'Plan', 'dash.trialEnds': 'Trial ends',
      'st.none': 'No subscription', 'st.trialing': 'Free trial', 'st.active': 'Active', 'st.canceled': 'Canceled',
      'dash.ctaTitle': 'Start your 3-day free trial',
      'dash.ctaText': 'Standard plan · 10 AZN / month after the trial · Up to 10 applications per day · Cancel anytime.',
      'dash.ctaNote': 'Payments are being connected. This button will open secure checkout soon.',
      'dash.profileErr': 'Could not load subscription: {err} (Did you run supabase/schema.sql?)',

      'reset.pageTitle': 'Set a new password — JobLevel', 'reset.title': 'Set a new password',
      'reset.desc': 'Choose a new password for your account.', 'reset.pw1': 'New password', 'reset.pw2': 'Repeat new password',
      'reset.pw2Ph': 'Repeat password', 'reset.btn': 'Save new password →',
      'reset.invalid': 'This reset link is invalid or has expired. Request a new one from the Log in window.',
      'reset.mismatch': 'Passwords do not match.', 'reset.done': 'Password updated. Redirecting to your dashboard…'
    },

    az: {
      'meta.title': 'JobLevel — Siz yatarkən işlərə müraciət edən süni intellekt',
      'nav.menu': 'Menyu', 'nav.why': 'Üstünlüklər', 'nav.how': 'Necə işləyir', 'nav.pricing': 'Qiymətlər', 'nav.faq': 'Suallar',
      'nav.jobs': 'Vakansiyalar', 'nav.search': 'Axtarış', 'nav.cv': 'CV-m', 'nav.auto': 'Avtomatik', 'nav.history': 'Tarixçə',
      'nav.login': 'Daxil ol', 'nav.dashboard': 'Panel', 'lang.label': 'Dil',

      'hero.tag': 'Süni intellektlə işlərə müraciət platforması',
      'hero.title1': 'Sadəcə müraciət yox,', 'hero.title2': 'müsahibə qazandırmaq üçün.',
      'hero.text': 'Təcrübənizə uyğun vakansiyaları tapırıq, yeni ikən müraciət edirik və hər CV-ni dəyərinizi aydın göstərəcək şəkildə uyğunlaşdırırıq.',
      'hero.cta': '3 gün pulsuz başla', 'hero.note': 'Kart tələb olunur · İstənilən vaxt ləğv edin',

      'adv.kicker': 'JobLevel-in üstünlüyü', 'adv.title': 'Doğru iş. Doğru an. Doğru hekayə.',
      'f1.t': 'Sizə uyğun olanı tapın', 'f1.p': 'Vəzifə adlarından və açar sözlərdən kənara baxırıq: təcrübənizin dəyər qazandığı vəzifələri, sahələri və şirkətləri hədəfləyirik.',
      'f2.t': 'Erkən olun', 'f2.p': 'Yeni yerləşdirilmiş vakansiyalara üstünlük veririk ki, müraciətiniz növbə dolmadan çatsın.',
      'f3.t': 'Təcrübəniz dəyər qazansın', 'f3.p': 'Hər CV istədiyiniz vəzifə üçün uyğun təcrübəni və ölçülə bilən nəticələri önə çıxarır.',

      'how.kicker': 'Necə işləyir', 'how.title': 'Bir dəfə qurun. Qalanını biz edirik.',
      's1.t': 'Nə istədiyinizi deyin', 's1.p': 'CV-nizi yükləyin, hədəf vəzifələri, şəhərləri və istəklərinizi seçin.',
      's2.t': 'Hər müraciəti hazırlayırıq', 's2.p': 'Uyğun vakansiyaları tapır və müraciətinizi hər birinə uyğunlaşdırırıq.',
      's3.t': 'Hər addımı izləyin', 's3.p': 'Nələrin göndərildiyini görün və iş axtarışınızı bir paneldən izləyin.',

      'price.kicker': 'Qiymətlər', 'price.title': 'Sizə uyğun planı seçin', 'price.sub': 'İstənilən vaxt ləğv edin.',
      'plan.popular': 'Ən populyar', 'plan.trial': '3 gün pulsuz', 'plan.month': ' / ay', 'plan.soon': 'Tezliklə',
      'plan.cta': '3 gün pulsuz başla →',
      'std.day': 'Gündə 10 müraciətə qədər', 'std.l1': 'Ayda 300 müraciətə qədər',
      'std.l2': 'Hədəf vəzifələr, sahələr və şirkət növləri', 'std.l3': 'Hər vəzifə üçün uyğunlaşdırılmış CV və müşayiət məktubu',
      'std.l4': 'Yeni vakansiyalara üstünlük',
      'pro.day': 'Gündə 25 müraciətə qədər', 'pro.l1': 'Ayda 750 avtomatik müraciətə qədər',
      'prem.day': 'Gündə 50 müraciətə qədər', 'prem.l1': 'Ayda 1 500 avtomatik müraciətə qədər',
      'plan.allStd': 'Standard planın bütün imkanları', 'plan.support': 'Prioritetli dəstək',

      'faq.kicker': "Cavablar", 'faq.title': "Ən çox soruşulanlar",
      'q1': "JobLevel nə iş görür?", 'a1': "CV-nizi əlavə edin, hansı işi və harada istədiyinizi yazın. JobLevel sizə uyğun işləri tapır, mümkün olanda e-poçtla müraciət edir və hamısını paneldə göstərir.",
      'q2': "Hansı iş saytları ilə işləyirsiniz?", 'a2': "Vakansiyaları buna rəsmi icazə verən saytlardan yığırıq. Elanda e-poçt varsa, CV-niz ora göndərilir. Qalan işlər üçün birbaşa link verilir, müraciəti özünüz edirsiniz.",
      'q3': "Ən çox iş hansı sahələrdədir?", 'a3': "Ən çox iş biznes, İT, marketinq, satış, əməliyyat, maliyyə və dizayn sahələrindədir. Sizə uyğun sahəni özünüz seçirsiniz.",
      'q4': "CV-m hər iş üçün dəyişdirilir?", 'a4': "Xeyr. Orijinal PDF-iniz yüklədiyiniz kimi, dəyişdirilmədən göndərilir.",
      'q5': "CV-ni hansı faylda yükləyim?", 'a5': "PDF faylında, ən çox 10 MB.",
      'q6': "CV-ni hansı dildə yazım?", 'a6': "Çox iş üçün ingiliscə CV kifayətdir. Bir ölkədə işləmək istəyirsinizsə, o ölkənin dilində CV kömək edə bilər.",
      'q7': "Hansı ölkələrdə iş axtara bilərəm?", 'a7': "Bütün dünyada axtara və ya yalnız istədiyiniz ölkələri seçə bilərsiniz. Hər ölkədə vakansiya sayı fərqlidir.",
      'q8': "JobLevel özü işçi götürür?", 'a8': "Xeyr. Biz işə qəbul agentliyi deyilik. Yalnız iş tapmağa və müraciət etməyə kömək edirik.",
      'q9': "3 pulsuz gün nə deməkdir?", 'a9': "Standard planı 3 gün pulsuz yoxlaya bilərsiniz. Ödəniş hələ qoşulmayıb, ona görə indi heç kimdən pul tutulmur.",
      'q10': "Abunəliyi rahat dayandıra bilərəm?", 'a10': "Bəli, belə nəzərdə tutulub. Ödəniş qoşulandan sonra abunəliyi hesabınızda özünüz dayandıra biləcəksiniz.",
      'q11': "Tapılan iş mənə uyğun olmasa?", 'a11': "Vəzifəni, ölkələri və istəmədiyiniz sözləri istənilən vaxt dəyişin. Bütün müraciətlər paneldə görünür.",
      'q12': "Sizə necə yaza bilərəm?", 'a12': "Əlaqə məlumatlarımızı tezliklə bura əlavə edəcəyik.",

      'foot.tag': 'Sizin adınızdan müraciət edir.', 'foot.copy': '© 2026 JobLevel. Bütün hüquqlar qorunur.',

      'auth.close': 'Bağla', 'auth.email': 'Email ünvanı', 'auth.password': 'Parol', 'auth.pwPh': 'Ən azı 8 simvol',
      'auth.signup.title': 'Hesab yaradın', 'auth.signup.desc': 'JobLevel ilə yolunuza başlayın.', 'auth.signup.btn': 'Davam et →',
      'auth.login.title': 'Daxil olun', 'auth.login.desc': 'JobLevel-ə yenidən xoş gəlmisiniz.', 'auth.login.btn': 'Daxil ol →',
      'auth.reset.title': 'Parolu bərpa edin', 'auth.reset.desc': 'Emailinizi yazın, sizə bərpa linki göndərək.', 'auth.reset.btn': 'Bərpa linki göndər →',
      'auth.forgot': 'Parolu unutmusunuz?', 'auth.haveAcc': 'Artıq hesabınız var?', 'auth.loginLink': 'Daxil olun',
      'auth.noAcc': 'Hesabınız yoxdur?', 'auth.signupLink': 'Qeydiyyatdan keçin',

      'msg.invalidEmail': 'Düzgün email ünvanı yazın.', 'msg.shortPw': 'Parol ən azı 8 simvol olmalıdır.',
      'msg.wait': 'Gözləyin…',
      'msg.confirmSent': 'Az qaldı! {email} ünvanına təsdiq linki göndərdik. Hesabı aktivləşdirmək üçün linki açın.',
      'msg.resetSent': '{email} ünvanı ilə hesab varsa, bərpa linki göndərildi.',

      'err.notConfigured': 'Backend hələ qoşulmayıb: Supabase URL və anon açarını config.js faylına yazın.',
      'err.libFail': 'Supabase kitabxanası yüklənmədi. İnternet bağlantınızı yoxlayın.',
      'err.badLogin': 'Email və ya parol səhvdir.', 'err.notConfirmed': 'Əvvəlcə emailinizi təsdiqləyin. Poçt qutunuza baxın.',
      'err.exists': 'Bu email ilə hesab artıq var. Daxil olmağa çalışın.',
      'err.rate': 'Çox cəhd edildi. Bir dəqiqə gözləyib yenidən cəhd edin.',
      'err.network': 'Şəbəkə xətası. Bağlantınızı yoxlayıb yenidən cəhd edin.',

      'dash.title': 'Panel — JobLevel', 'dash.loading': 'Hesabınız yüklənir…', 'dash.logout': 'Çıxış',
      'dash.welcome': 'Xoş gəlmisiniz 👋', 'dash.sub': 'JobLevel hesabınızın icmalı.',
      'dash.account': 'Hesab', 'dash.email': 'Email', 'dash.since': 'Üzvlük tarixi', 'dash.confirmed': 'Email təsdiqlənib',
      'yes': 'Bəli', 'no': 'Xeyr',
      'dash.subscription': 'Abunəlik', 'dash.status': 'Status', 'dash.plan': 'Plan', 'dash.trialEnds': 'Sınaq bitir',
      'st.none': 'Abunəlik yoxdur', 'st.trialing': 'Pulsuz sınaq', 'st.active': 'Aktiv', 'st.canceled': 'Ləğv edilib',
      'dash.ctaTitle': '3 günlük pulsuz sınağa başlayın',
      'dash.ctaText': 'Standard plan · sınaqdan sonra ayda 10 AZN · Gündə 10 müraciətə qədər · İstənilən vaxt ləğv edin.',
      'dash.ctaNote': 'Ödəniş sistemi qoşulur. Bu düymə tezliklə təhlükəsiz ödəniş səhifəsini açacaq.',
      'dash.profileErr': 'Abunəlik yüklənmədi: {err} (supabase/schema.sql işlədilibmi?)',

      'reset.pageTitle': 'Yeni parol — JobLevel', 'reset.title': 'Yeni parol təyin edin',
      'reset.desc': 'Hesabınız üçün yeni parol seçin.', 'reset.pw1': 'Yeni parol', 'reset.pw2': 'Yeni parolu təkrarlayın',
      'reset.pw2Ph': 'Parolu təkrarlayın', 'reset.btn': 'Yeni parolu saxla →',
      'reset.invalid': 'Bu bərpa linki etibarsızdır və ya vaxtı keçib. "Daxil ol" pəncərəsindən yenisini istəyin.',
      'reset.mismatch': 'Parollar uyğun gəlmir.', 'reset.done': 'Parol yeniləndi. Panelə keçirsiniz…'
    },

    ru: {
      'meta.title': 'JobLevel — ИИ, который откликается на вакансии, пока вы спите',
      'nav.menu': 'Меню', 'nav.why': 'Преимущества', 'nav.how': 'Как работает', 'nav.pricing': 'Цены', 'nav.faq': 'Вопросы',
      'nav.jobs': 'Вакансии', 'nav.search': 'Поиск', 'nav.cv': 'Резюме', 'nav.auto': 'Автоотклик', 'nav.history': 'История',
      'nav.login': 'Войти', 'nav.dashboard': 'Кабинет', 'lang.label': 'Язык',

      'hero.tag': 'Платформа откликов на вакансии с ИИ',
      'hero.title1': 'Создано, чтобы приносить собеседования,', 'hero.title2': 'а не просто отклики.',
      'hero.text': 'Мы находим вакансии под ваш опыт, откликаемся, пока они свежие, и адаптируем каждое резюме, чтобы ваша ценность была очевидна.',
      'hero.cta': '3 дня бесплатно', 'hero.note': 'Нужна карта · Отмена в любой момент',

      'adv.kicker': 'Преимущества JobLevel', 'adv.title': 'Нужная работа. Нужный момент. Нужная история.',
      'f1.t': 'Найдите своё', 'f1.p': 'Мы смотрим дальше названий и ключевых слов и выбираем должности, отрасли и компании, где ваш опыт действительно ценен.',
      'f2.t': 'Будьте первыми', 'f2.p': 'Мы отдаём приоритет новым вакансиям, чтобы ваш отклик попал в очередь до того, как она заполнится.',
      'f3.t': 'Пусть опыт работает на вас', 'f3.p': 'Каждое резюме подчёркивает нужный опыт и измеримые результаты для желаемой должности.',

      'how.kicker': 'Как это работает', 'how.title': 'Настройте один раз. Остальное сделаем мы.',
      's1.t': 'Расскажите, что вы ищете', 's1.p': 'Загрузите резюме и выберите желаемые должности, города и предпочтения.',
      's2.t': 'Мы готовим каждый отклик', 's2.p': 'Мы находим подходящие вакансии и адаптируем отклик под каждую из них.',
      's3.t': 'Следите за каждым шагом', 's3.p': 'Смотрите, что отправлено, и следите за поиском работы в одном кабинете.',

      'price.kicker': 'Тарифы', 'price.title': 'Выберите подходящий тариф', 'price.sub': 'Отмена в любой момент.',
      'plan.popular': 'Самый популярный', 'plan.trial': '3 дня бесплатно', 'plan.month': ' / мес.', 'plan.soon': 'Скоро',
      'plan.cta': '3 дня бесплатно →',
      'std.day': 'До 10 откликов в день', 'std.l1': 'До 300 откликов в месяц',
      'std.l2': 'Целевые должности, отрасли и типы компаний', 'std.l3': 'Адаптированное резюме и сопроводительное письмо для каждой вакансии',
      'std.l4': 'Приоритет новым вакансиям',
      'pro.day': 'До 25 откликов в день', 'pro.l1': 'До 750 автоматических откликов в месяц',
      'prem.day': 'До 50 откликов в день', 'prem.l1': 'До 1 500 автоматических откликов в месяц',
      'plan.allStd': 'Все возможности Standard', 'plan.support': 'Приоритетная поддержка',

      'faq.kicker': "Ответы", 'faq.title': "Что чаще всего спрашивают",
      'q1': "Что делает JobLevel?", 'a1': "Добавьте резюме и укажите, какую работу и где вы ищете. JobLevel находит подходящие вакансии, по возможности откликается по почте и показывает всё в панели.",
      'q2': "С какими сайтами вы работаете?", 'a2': "Мы собираем вакансии с сайтов, которые это официально разрешают. Если в вакансии есть почта, резюме отправляется туда. Для остальных даём прямую ссылку, и вы откликаетесь сами.",
      'q3': "В каких сферах больше всего работы?", 'a3': "Больше всего вакансий в бизнесе, ИТ, маркетинге, продажах, операциях, финансах и дизайне. Подходящую сферу вы выбираете сами.",
      'q4': "Меняется ли моё резюме для каждой вакансии?", 'a4': "Нет. Ваш исходный PDF отправляется без изменений.",
      'q5': "Какой файл резюме нужен?", 'a5': "PDF размером до 10 МБ.",
      'q6': "На каком языке писать резюме?", 'a6': "Для большинства вакансий хватит английского. Если вы хотите работать в одной стране, поможет резюме на её языке.",
      'q7': "В каких странах можно искать работу?", 'a7': "Можно искать по всему миру или выбрать только нужные страны. Количество вакансий в странах разное.",
      'q8': "JobLevel сам нанимает людей?", 'a8': "Нет. Мы не кадровое агентство. Мы только помогаем искать работу и откликаться.",
      'q9': "Что значит 3 бесплатных дня?", 'a9': "Тариф Standard можно бесплатно попробовать 3 дня. Оплата ещё не подключена, поэтому сейчас деньги ни с кого не списываются.",
      'q10': "Легко ли остановить подписку?", 'a10': "Да, так задумано. Когда оплата будет подключена, вы сможете остановить подписку в своём аккаунте.",
      'q11': "Что делать, если вакансия мне не подходит?", 'a11': "В любой момент измените должность, страны или слова-исключения. Все отклики видны в панели.",
      'q12': "Как вам написать?", 'a12': "Скоро мы добавим сюда контакты.",

      'foot.tag': 'Откликается от вашего имени.', 'foot.copy': '© 2026 JobLevel. Все права защищены.',

      'auth.close': 'Закрыть', 'auth.email': 'Email', 'auth.password': 'Пароль', 'auth.pwPh': 'Не менее 8 символов',
      'auth.signup.title': 'Создайте аккаунт', 'auth.signup.desc': 'Начните свой путь с JobLevel.', 'auth.signup.btn': 'Продолжить →',
      'auth.login.title': 'Вход', 'auth.login.desc': 'С возвращением в JobLevel.', 'auth.login.btn': 'Войти →',
      'auth.reset.title': 'Восстановление пароля', 'auth.reset.desc': 'Введите email, и мы отправим ссылку для восстановления.', 'auth.reset.btn': 'Отправить ссылку →',
      'auth.forgot': 'Забыли пароль?', 'auth.haveAcc': 'Уже есть аккаунт?', 'auth.loginLink': 'Войти',
      'auth.noAcc': 'Нет аккаунта?', 'auth.signupLink': 'Зарегистрироваться',

      'msg.invalidEmail': 'Введите корректный email.', 'msg.shortPw': 'Пароль должен содержать не менее 8 символов.',
      'msg.wait': 'Подождите…',
      'msg.confirmSent': 'Почти готово! Мы отправили ссылку для подтверждения на {email}. Откройте её, чтобы активировать аккаунт.',
      'msg.resetSent': 'Если аккаунт с адресом {email} существует, ссылка для восстановления уже отправлена.',

      'err.notConfigured': 'Бэкенд ещё не подключён: добавьте Supabase URL и anon-ключ в config.js.',
      'err.libFail': 'Не удалось загрузить библиотеку Supabase. Проверьте подключение к интернету.',
      'err.badLogin': 'Неверный email или пароль.', 'err.notConfirmed': 'Сначала подтвердите email. Проверьте почту.',
      'err.exists': 'Аккаунт с этим email уже существует. Попробуйте войти.',
      'err.rate': 'Слишком много попыток. Подождите минуту и попробуйте снова.',
      'err.network': 'Ошибка сети. Проверьте подключение и попробуйте снова.',

      'dash.title': 'Кабинет — JobLevel', 'dash.loading': 'Загрузка аккаунта…', 'dash.logout': 'Выйти',
      'dash.welcome': 'С возвращением 👋', 'dash.sub': 'Обзор вашего аккаунта JobLevel.',
      'dash.account': 'Аккаунт', 'dash.email': 'Email', 'dash.since': 'Участник с', 'dash.confirmed': 'Email подтверждён',
      'yes': 'Да', 'no': 'Нет',
      'dash.subscription': 'Подписка', 'dash.status': 'Статус', 'dash.plan': 'Тариф', 'dash.trialEnds': 'Пробный период до',
      'st.none': 'Нет подписки', 'st.trialing': 'Пробный период', 'st.active': 'Активна', 'st.canceled': 'Отменена',
      'dash.ctaTitle': 'Начните 3-дневный бесплатный период',
      'dash.ctaText': 'Тариф Standard · 10 AZN / мес. после пробного периода · До 10 откликов в день · Отмена в любой момент.',
      'dash.ctaNote': 'Платежи подключаются. Скоро эта кнопка откроет безопасную страницу оплаты.',
      'dash.profileErr': 'Не удалось загрузить подписку: {err} (Вы запустили supabase/schema.sql?)',

      'reset.pageTitle': 'Новый пароль — JobLevel', 'reset.title': 'Задайте новый пароль',
      'reset.desc': 'Придумайте новый пароль для аккаунта.', 'reset.pw1': 'Новый пароль', 'reset.pw2': 'Повторите новый пароль',
      'reset.pw2Ph': 'Повторите пароль', 'reset.btn': 'Сохранить пароль →',
      'reset.invalid': 'Ссылка недействительна или устарела. Запросите новую в окне входа.',
      'reset.mismatch': 'Пароли не совпадают.', 'reset.done': 'Пароль обновлён. Переходим в кабинет…'
    }
  };

  const LANGS = [['az', 'AZ'], ['en', 'EN'], ['ru', 'RU']];
  const LOCALES = { az: 'az-Latn-AZ', en: 'en-GB', ru: 'ru-RU' };
  const KEY = 'joblevel.lang';

  function pick() {
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch (e) {}
    if (DICT[saved]) return saved;
    const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
    return DICT[nav] ? nav : 'en';
  }

  let lang = pick();

  function t(key, vars) {
    let s = (DICT[lang] && DICT[lang][key]) ?? DICT.en[key] ?? key;
    if (vars) for (const k in vars) s = s.split('{' + k + '}').join(vars[k]);
    return s;
  }

  function apply(root) {
    root = root || document;
    root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.dataset.i18nHtml); });
    root.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    root.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
    document.documentElement.lang = lang;
    const titleKey = document.documentElement.dataset.i18nTitle;
    if (titleKey) document.title = t(titleKey);
    document.querySelectorAll('.lang-switch button').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
    });
  }

  function set(l) {
    if (!DICT[l] || l === lang) return;
    lang = l;
    try { localStorage.setItem(KEY, l); } catch (e) {}
    apply();
    document.dispatchEvent(new CustomEvent('langchange', { detail: { lang } }));
  }

  // Dil duymeleri: <div class="lang-switch"></div> olan her yere
  function renderSwitchers() {
    document.querySelectorAll('.lang-switch').forEach(box => {
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', t('lang.label'));
      box.innerHTML = LANGS.map(([code, label]) =>
        `<button type="button" data-lang="${code}" aria-pressed="${code === lang}">${label}</button>`).join('');
      box.addEventListener('click', e => {
        const b = e.target.closest('button[data-lang]');
        if (b) set(b.dataset.lang);
      });
    });
  }

  const css = document.createElement('style');
  css.textContent =
    '.lang-switch{display:inline-flex;background:#f1f5f9;border-radius:10px;padding:3px;gap:2px}' +
    '.lang-switch button{border:0;background:none;font:600 12px Inter,system-ui,sans-serif;color:#64748b;padding:6px 10px;border-radius:8px;cursor:pointer;transition:background .15s,color .15s}' +
    '.lang-switch button:hover{color:#6366f1}' +
    '.lang-switch button[aria-pressed="true"]{background:#fff;color:#6366f1;box-shadow:0 1px 4px rgba(15,23,42,.1)}';
  document.head.appendChild(css);

  // Tarix: "22 dek 2026" / "22 Dec 2026" / "22 дек. 2026 г."
  // (Brauzerlerin coxunda Azerbaycan ay adlari yoxdur, ona gore ozumuz yaziriq)
  const AZ_MONTHS = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avq', 'sen', 'okt', 'noy', 'dek'];
  function formatDate(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (lang === 'az') return `${d.getDate()} ${AZ_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    return d.toLocaleDateString(LOCALES[lang], { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // Elave tercume fayllari (meselen i18n-jobs.js) oz acarlarini bura elave edir
  function add(more) {
    for (const l in more) DICT[l] = Object.assign(DICT[l] || {}, more[l]);
  }

  window.I18N = {
    t, apply, set, formatDate, add,
    get lang() { return lang; },
    get locale() { return LOCALES[lang]; }
  };

  function init() { renderSwitchers(); apply(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
