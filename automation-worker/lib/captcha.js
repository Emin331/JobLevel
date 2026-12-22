// CAPTCHA / bot yoxlaması aşkarlama. Səhifə açan HƏR adapter müraciətdən əvvəl bunu çağırmalıdır.
// CAPTCHA tapılsa: həll etmirik, yan keçmirik -> "captcha_skipped" və növbəti vakansiyaya keçirik.

export const CAPTCHA_TEXT = /captcha|verify you are human|are you a robot|robot check|i'm not a robot|nie jestem robotem|potwierdź, że nie jesteś robotem|bestätigen sie, dass sie ein mensch sind|security check|unusual traffic/i;
export const CAPTCHA_URL = /captcha|challenge|recaptcha|hcaptcha|turnstile|\/checkpoint\//i;
export const CAPTCHA_SELECTOR = 'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], [data-sitekey], .cf-turnstile';

// Təmiz yoxlama (test üçün): səhifə mətni, URL və tapılan element sayı
export function looksLikeCaptcha({ text = "", url = "", widgetCount = 0 }) {
  return CAPTCHA_TEXT.test(text) || CAPTCHA_URL.test(url) || widgetCount > 0;
}

export async function detectCaptcha(page) {
  const text = await page.locator("body").innerText().catch(() => "");
  const widgetCount = await page.locator(CAPTCHA_SELECTOR).count().catch(() => 0);
  return looksLikeCaptcha({ text, url: page.url(), widgetCount });
}
