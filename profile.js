// JobLevel: paneldə CV (orijinal PDF), axtarış filtrləri, avtomatik müraciət və Gmail.
// dashboard.html bunu yükləyir və istifadəçi daxil olandan sonra Profile.init(user) çağırır.
(function () {
  const $ = id => document.getElementById(id);
  const t = (k, v) => I18N.t(k, v);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const BUCKET = 'candidate-cvs';
  const MAX_PDF = 10 * 1024 * 1024;
  const LANGS = ['en', 'pl', 'de', 'fr', 'es', 'pt', 'it', 'nl', 'ru', 'uk', 'az'];
  const CURRENCIES = ['EUR', 'PLN', 'USD', 'GBP', 'CHF', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK', 'CZK', 'AZN'];

  let user = null;
  let prof = {};                 // job_profiles sətri
  let selCountries = new Set();
  let selContinents = new Set();
  let gmail = null;              // { google_email, connected_at, last_error } | null
  let ws = null;                 // worker_status sətri (worker yazır) | null
  const msgs = {};               // dil dəyişəndə mesajı yenidən tərcümə etmək üçün

  function setMsg(id, key, vars, kind) {
    msgs[id] = key ? { key, vars, kind } : null;
    const el = $(id);
    el.className = 'msg ' + (kind || '');
    let text = key ? t(key, vars) : '';
    if (key && text === key) text = t('jobs.err.unknown');   // tanımadığımız xəta kodu
    el.textContent = text;
  }

  const missingCol = e => e && (e.code === '42703' || e.code === 'PGRST204' || /column .* does not exist|schema cache/i.test(e.message || ''));
  const dbErr = (id, e) => setMsg(id, missingCol(e) ? 'auto.err.migration' : 'jobs.err.generic', { err: BL.friendlyError(e) }, 'error');

  // ---------- Ölkə adları: brauzerin öz tərcüməsi (Intl), olmasa ingiliscə ----------
  function regionName(code) {
    try {
      const dn = new Intl.DisplayNames([I18N.locale, 'en'], { type: 'region' });
      const n = dn.of(code);
      if (n && n !== code) return n;
    } catch (e) {}
    const row = JL_COUNTRIES.find(c => c[0] === code);
    return row ? row[1] : code;
  }
  const langName = code => t('f.lang.' + code);
  const flag = code => code && code.length === 2
    ? String.fromCodePoint(...[...code.toUpperCase()].map(c => 0x1F1E6 + c.charCodeAt(0) - 65)) : '';

  // ---------- Yükləmə ----------
  async function load() {
    const { data, error } = await BL.client.from('job_profiles').select('*').eq('user_id', user.id).maybeSingle();
    if (error) { dbErr('prefsMsg', error); return; }
    prof = data || {};
    selCountries = new Set(prof.countries || []);
    selContinents = new Set(prof.continents || []);
    fillForm();
    renderCv();
    renderAuto();
  }

  async function loadGmail() {
    const { data, error } = await BL.client.rpc('gmail_status');
    gmail = !error && data && data.length ? data[0] : null;
    renderGmail();
  }

  async function loadWorker() {
    const { data, error } = await BL.client.from('worker_status').select('*').eq('user_id', user.id).maybeSingle();
    ws = !error && data ? data : null;
    renderWorker(); renderGmail(); renderAuto();
  }

  // ---------- Worker vəziyyəti ----------
  const smtpMode = () => !!(ws && ws.send_mode === 'smtp' && ws.sender_email);
  function ago(iso) {
    const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (min < 1) return t('worker.justNow');
    if (min < 60) return t('worker.minAgo', { n: min });
    if (min < 48 * 60) return t('worker.hAgo', { n: Math.round(min / 60) });
    return I18N.formatDate(iso);
  }
  function renderWorker() {
    const el = $('workerState');
    if (!ws || !ws.last_run_at) { el.innerHTML = `<span class="pill">${esc(t('worker.never'))}</span> <span class="hint">${esc(t('worker.neverHint'))}</span>`; return; }
    const alive = Date.now() - Date.parse(ws.last_run_at) < 90 * 60000;
    const parts = [`<span class="pill ${alive ? 'active' : 'canceled'}">${esc(t(alive ? 'worker.running' : 'worker.stopped'))}</span>`];
    if (ws.dry_run) parts.push(`<span class="pill">${esc(t('worker.dryRun'))}</span>`);
    parts.push(`<span>${esc(t('worker.lastRun', { t: ago(ws.last_run_at) }))}</span>`);
    if (ws.last_search_at) parts.push(`<span>${esc(t('worker.lastSearch', { t: ago(ws.last_search_at), n: ws.last_search_added ?? 0 }))}</span>`);
    let html = parts.join(' · ');
    if (ws.last_error) {
      const k = 'worker.err.' + ws.last_error;
      const txt = t(k);
      html += `<div class="msg error">${esc(txt === k ? ws.last_error : txt)}</div>`;
    }
    el.innerHTML = html;
  }

  // ---------- CV ----------
  function renderCv() {
    const has = !!prof.cv_storage_path;
    $('cvState').innerHTML = has
      ? `<span class="pill active">${esc(t('cv.uploaded'))}</span> <b>${esc(prof.cv_file_name || 'CV.pdf')}</b> · ${esc(I18N.formatDate(prof.cv_uploaded_at))}`
      : `<span class="pill">${esc(t('cv.none'))}</span>`;
    $('cvView').hidden = !has;
    $('cvUploadLabel').textContent = t(has ? 'cv.replace' : 'cv.upload');
    const n = ($('pCv').value || '').trim().length;
    $('cvInfo').textContent = n ? t('jobs.cvChars', { n }) : '';
  }

  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.onload = () => {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        resolve(window.pdfjsLib);
      };
      s.onerror = () => reject(new Error('pdf.js'));
      document.head.appendChild(s);
    });
  }

  async function pdfText(bytes) {
    const pdfjs = await loadPdfJs();
    // pdf.js massivi "götürür": orijinal baytları qorumaq üçün surətini veririk
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    let text = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      text += content.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('') + '\n\n';
    }
    return text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  }

  // Yeni PDF: 1) yoxla  2) Storage-a yeni adla yüklə  3) profili yenilə  4) yalnız sonra köhnəni sil.
  // Hər hansı addım alınmasa köhnə CV toxunulmaz qalır.
  async function uploadCv(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) { setMsg('cvMsg', 'cv.onlyPdf', null, 'error'); return; }
    if (file.size > MAX_PDF) { setMsg('cvMsg', 'cv.tooBig', null, 'error'); return; }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') { setMsg('cvMsg', 'cv.onlyPdf', null, 'error'); return; }

    setMsg('cvMsg', 'cv.uploading', null, '');
    let text = '';
    try { text = await pdfText(bytes); } catch (err) { text = ''; }

    const oldPath = prof.cv_storage_path || null;
    const path = `${user.id}/${Date.now()}.pdf`;
    // Blob birbaşa orijinal baytlardan: fayl dəyişdirilmir
    const { error: upErr } = await BL.client.storage.from(BUCKET)
      .upload(path, new Blob([bytes], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: false });
    if (upErr) { setMsg('cvMsg', 'cv.uploadFail', { err: BL.friendlyError(upErr) }, 'error'); return; }

    const patch = {
      user_id: user.id,
      cv_storage_path: path,
      cv_file_name: file.name.slice(0, 200),
      cv_uploaded_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (text.length >= 200) patch.cv_text = text;
    const { error: dbe } = await BL.client.from('job_profiles').upsert(patch, { onConflict: 'user_id' });
    if (dbe) {
      await BL.client.storage.from(BUCKET).remove([path]);   // yeni fayl lazımsız qaldı, köhnə qalır
      dbErr('cvMsg', dbe);
      return;
    }
    if (oldPath && oldPath !== path) await BL.client.storage.from(BUCKET).remove([oldPath]);
    Object.assign(prof, patch);
    if (patch.cv_text) $('pCv').value = patch.cv_text;
    renderCv(); renderAuto();
    setMsg('cvMsg', text.length >= 200 ? 'cv.done' : 'cv.doneNoText', null, text.length >= 200 ? 'ok' : 'error');
  }

  async function viewCv() {
    const { data, error } = await BL.client.storage.from(BUCKET).createSignedUrl(prof.cv_storage_path, 60);
    if (error || !data) { setMsg('cvMsg', 'cv.uploadFail', { err: BL.friendlyError(error || 'not found') }, 'error'); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  }

  async function saveCvText() {
    const { error } = await BL.client.from('job_profiles').upsert(
      { user_id: user.id, cv_text: $('pCv').value.trim(), updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) dbErr('cvMsg', error); else setMsg('cvMsg', 'jobs.saved', null, 'ok');
  }

  // ---------- Filtrlər ----------
  function checks(boxId, name, values, labelFn) {
    $(boxId).innerHTML = values.map(v =>
      `<label class="chip"><input type="checkbox" name="${name}" value="${v}"> <span>${esc(labelFn(v))}</span></label>`).join('');
  }
  const checked = name => [...document.querySelectorAll(`input[name="${name}"]:checked`)].map(i => i.value);
  const setChecked = (name, vals) => document.querySelectorAll(`input[name="${name}"]`)
    .forEach(i => { i.checked = (vals || []).includes(i.value); });

  function buildStatic() {
    checks('fModes', 'mode', ['remote', 'hybrid', 'onsite'], v => t('f.mode.' + v));
    checks('fSeniority', 'sen', ['junior', 'middle', 'senior'], v => t('f.sen.' + v));
    checks('fEmployment', 'emp', ['full_time', 'part_time'], v => t('f.emp.' + v));
    checks('fLangs', 'lang', LANGS, langName);
    $('fCurrency').innerHTML = `<option value="">—</option>` + CURRENCIES.map(c => `<option>${c}</option>`).join('');
    $('fPeriod').innerHTML = ['year', 'month'].map(p => `<option value="${p}">${esc(t('f.period.' + p))}</option>`).join('');
  }

  function renderContinents() {
    $('fContinents').innerHTML = JL_CONTINENTS.map(c =>
      `<button type="button" class="chipbtn" data-cont="${c}" aria-pressed="${selContinents.has(c)}">${esc(t('cont.' + c))}</button>`).join('');
  }

  function renderCountries() {
    const q = ($('fCountrySearch').value || '').trim().toLowerCase();
    const list = JL_COUNTRIES
      .map(([code, name, cont, aliases]) => ({ code, cont, name: regionName(code), en: name, aliases }))
      .filter(c => !q || c.name.toLowerCase().includes(q) || c.en.toLowerCase().includes(q) || c.code.toLowerCase() === q
        || (c.aliases || '').toLowerCase().split(',').includes(q))   // dəqiq qısaltma: usa, uk, polska
      .sort((a, b) => a.name.localeCompare(b.name, I18N.locale));
    $('fCountryList').innerHTML = list.map(c =>
      `<label class="crow"><input type="checkbox" data-code="${c.code}"${selCountries.has(c.code) ? ' checked' : ''}> ${flag(c.code)} ${esc(c.name)}${selContinents.has(c.cont) ? ` <small>(${esc(t('cont.' + c.cont))})</small>` : ''}</label>`).join('')
      || `<p class="empty">${esc(t('f.noCountry'))}</p>`;
    $('fSelected').innerHTML = [...selCountries].sort().map(c =>
      `<button type="button" class="tag" data-rm="${c}" title="${esc(t('jobs.delete'))}">${flag(c)} ${esc(regionName(c))} ✕</button>`).join('');
    renderWorld();
  }

  function renderWorld() {
    const ww = $('fWorldwide').checked;
    $('fWhere').hidden = ww;
    $('fWhereSummary').textContent = ww ? t('f.worldwideOn')
      : t('f.summary', { c: selCountries.size, k: selContinents.size });
  }

  // "Yalnız remote": iş rejimi qutularında yalnız Remote qalır və onlar kilidlənir
  function syncRemote() {
    const on = $('fRemoteOnly').checked;
    document.querySelectorAll('input[name="mode"]').forEach(i => {
      if (on) i.checked = i.value === 'remote';
      i.disabled = on;
    });
    $('fModesRow').hidden = on;   // "Yalnız remote" açıqdırsa, ikinci Remote seçimi göstərilmir
  }

  function fillForm() {
    $('pRole').value = prof.target_role || '';
    $('pKeywords').value = prof.keywords || '';
    $('pCv').value = prof.cv_text || '';
    $('fWorldwide').checked = prof.worldwide !== false && !(prof.countries || []).length && !(prof.continents || []).length;
    $('fCities').value = prof.cities || '';
    setChecked('mode', prof.work_modes && prof.work_modes.length ? prof.work_modes : (prof.remote_only ? ['remote'] : []));
    $('fRemoteOnly').checked = !!prof.remote_only;
    syncRemote();
    setChecked('sen', prof.seniority);
    setChecked('emp', prof.employment_types);
    setChecked('lang', prof.languages);
    $('fSalMin').value = prof.salary_min ?? '';
    $('fSalMax').value = prof.salary_max ?? '';
    $('fCurrency').value = prof.salary_currency || '';
    $('fPeriod').value = prof.salary_period || 'year';
    renderContinents();
    renderCountries();
  }

  async function savePrefs(e) {
    e.preventDefault();
    const int = v => (v === '' || v == null ? null : Math.max(0, Math.round(Number(v))));
    const ww = $('fWorldwide').checked;
    const row = {
      user_id: user.id,
      target_role: $('pRole').value.trim(),
      keywords: $('pKeywords').value.trim(),
      worldwide: ww,
      countries: ww ? [] : [...selCountries],
      continents: ww ? [] : [...selContinents],
      cities: $('fCities').value.trim() || null,
      work_modes: $('fRemoteOnly').checked ? ['remote'] : checked('mode'),
      remote_only: $('fRemoteOnly').checked,
      seniority: checked('sen'),
      employment_types: checked('emp'),
      languages: checked('lang'),
      salary_min: int($('fSalMin').value),
      salary_max: int($('fSalMax').value),
      salary_currency: $('fCurrency').value || null,
      salary_period: $('fPeriod').value || 'year',
      updated_at: new Date().toISOString(),
    };
    if (!row.target_role && !row.keywords) { setMsg('prefsMsg', 'jobs.err.noPrefs', null, 'error'); return; }
    if (!ww && !row.countries.length && !row.continents.length) { setMsg('prefsMsg', 'f.err.noWhere', null, 'error'); return; }
    if (row.salary_min != null && row.salary_max != null && row.salary_min > row.salary_max) { setMsg('prefsMsg', 'f.err.salary', null, 'error'); return; }
    const btn = $('savePrefs'); btn.disabled = true;
    const { error } = await BL.client.from('job_profiles').upsert(row, { onConflict: 'user_id' });
    btn.disabled = false;
    if (error) { dbErr('prefsMsg', error); return; }
    Object.assign(prof, row);
    renderAuto();
    setMsg('prefsMsg', 'jobs.saved', null, 'ok');
  }

  // ---------- Avtomatik müraciət ----------
  function renderAuto() {
    $('aOn').checked = !!prof.auto_apply_enabled;
    $('aScore').value = prof.min_match_score ?? 70;
    $('aScoreVal').textContent = $('aScore').value + '%';
    $('aName').value = prof.applicant_name || '';
    $('aRole').textContent = prof.target_role || '—';
    const ready = [
      [!!prof.cv_storage_path, 'auto.req.cv'],
      [!!(prof.target_role || prof.keywords), 'auto.req.role'],
      [smtpMode() ? ws.last_error !== 'smtp_auth' : (!!gmail && !gmail.last_error), 'auto.req.gmail'],
    ];
    $('aReqs').innerHTML = ready.map(([ok, k]) => `<li class="${ok ? 'ok' : ''}">${ok ? '✓' : '○'} ${esc(t(k))}</li>`).join('');
    $('aState').textContent = t(prof.auto_apply_enabled ? 'auto.stateOn' : 'auto.stateOff');
    $('aState').className = 'pill ' + (prof.auto_apply_enabled ? 'active' : '');
  }

  async function saveAuto(enable) {
    if (enable && !prof.cv_storage_path) { $('aOn').checked = false; setMsg('autoMsg', 'auto.err.noCv', null, 'error'); return; }
    if (enable && !(prof.target_role || prof.keywords)) { $('aOn').checked = false; setMsg('autoMsg', 'jobs.err.no_preferences', null, 'error'); return; }
    if (enable && !prof.auto_apply_enabled && !confirm(t('auto.confirm', { n: $('aScore').value }))) { $('aOn').checked = false; return; }
    const row = {
      user_id: user.id,
      auto_apply_enabled: !!enable,
      min_match_score: Math.min(100, Math.max(0, Number($('aScore').value) || 70)),
      applicant_name: $('aName').value.trim() || null,
      updated_at: new Date().toISOString(),
    };
    const { error } = await BL.client.from('job_profiles').upsert(row, { onConflict: 'user_id' });
    if (error) { $('aOn').checked = !!prof.auto_apply_enabled; dbErr('autoMsg', error); return; }
    Object.assign(prof, row);
    renderAuto();
    setMsg('autoMsg', enable ? 'auto.savedOn' : 'auto.savedOff', null, 'ok');
  }

  // ---------- Gmail ----------
  function renderGmail() {
    const box = $('gmailState');
    // App Password (SMTP) rejimi: göndərən ünvan worker-in .env faylındadır, "Gmail-i qoş" lazım deyil
    $('gmailBtn').hidden = smtpMode();
    if (smtpMode()) {
      const bad = ws.last_error === 'smtp_auth';
      box.innerHTML = `<span class="pill ${bad ? 'canceled' : 'active'}">${esc(t(bad ? 'gmail.smtpBad' : 'gmail.smtp'))}</span> <b>${esc(ws.sender_email)}</b>`;
      return;
    }
    if (gmail && !gmail.last_error) {
      box.innerHTML = `<span class="pill active">${esc(t('gmail.connected'))}</span> <b>${esc(gmail.google_email)}</b>`;
      $('gmailBtn').textContent = t('gmail.disconnect'); $('gmailBtn').dataset.act = 'disconnect';
      $('gmailBtn').classList.add('ghost');
    } else {
      box.innerHTML = gmail && gmail.last_error
        ? `<span class="pill canceled">${esc(t('gmail.reconnect'))}</span> ${esc(gmail.google_email)}`
        : `<span class="pill">${esc(t('gmail.notConnected'))}</span>`;
      $('gmailBtn').textContent = t('gmail.connect'); $('gmailBtn').dataset.act = 'start';
      $('gmailBtn').classList.remove('ghost');
    }
    renderAuto();
  }

  async function gmailAction() {
    const act = $('gmailBtn').dataset.act;
    if (act === 'disconnect' && !confirm(t('gmail.confirmDisconnect'))) return;
    $('gmailBtn').disabled = true;
    const { data, error } = await BL.client.functions.invoke('gmail-connect', { body: { action: act } });
    $('gmailBtn').disabled = false;
    if (error) {
      let code = 'notDeployed';
      try { const j = await error.context.clone().json(); if (j && j.error) code = j.error; } catch (e) {}
      setMsg('gmailMsg', 'gmail.err.' + code, null, 'error');
      return;
    }
    if (act === 'start' && data && data.url) { location.href = data.url; return; }
    gmail = null; renderGmail();
    setMsg('gmailMsg', 'gmail.disconnected', null, 'ok');
  }

  // Google-dan qayıdanda: ?gmail=connected | denied | error | expired | scope
  function gmailReturn() {
    const p = new URLSearchParams(location.search);
    const r = p.get('gmail');
    if (!r) return;
    setMsg('gmailMsg', 'gmail.ret.' + (['connected', 'denied', 'expired', 'scope'].includes(r) ? r : 'error'), null, r === 'connected' ? 'ok' : 'error');
    p.delete('gmail');
    history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : '') + location.hash);
    $('autoCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Dil dəyişəndə: yadda saxlanmamış seçimləri itirmədən yalnız yazıları yenilə
  function relabel() {
    const keep = { mode: checked('mode'), sen: checked('sen'), emp: checked('emp'), lang: checked('lang'), cur: $('fCurrency').value, per: $('fPeriod').value };
    buildStatic();
    Object.entries(keep).forEach(([k, v]) => { if (k !== 'cur' && k !== 'per') setChecked(k, v); });
    $('fCurrency').value = keep.cur;
    $('fPeriod').value = keep.per;
    syncRemote();
    renderContinents(); renderCountries(); renderCv(); renderGmail(); renderWorker(); renderAuto();
    Object.entries(msgs).forEach(([id, m]) => { if (m) setMsg(id, m.key, m.vars, m.kind); });
  }

  function init(u) {
    user = u;
    buildStatic();
    $('cvFile').addEventListener('change', uploadCv);
    $('cvView').addEventListener('click', viewCv);
    $('saveCvText').addEventListener('click', saveCvText);
    $('pCv').addEventListener('input', renderCv);
    $('prefs').addEventListener('submit', savePrefs);
    $('fWorldwide').addEventListener('change', renderWorld);
    $('fRemoteOnly').addEventListener('change', syncRemote);
    $('fCountrySearch').addEventListener('input', renderCountries);
    $('fContinents').addEventListener('click', e => {
      const b = e.target.closest('[data-cont]'); if (!b) return;
      const c = b.dataset.cont;
      selContinents.has(c) ? selContinents.delete(c) : selContinents.add(c);
      renderContinents(); renderCountries();
    });
    $('fCountryList').addEventListener('change', e => {
      const i = e.target.closest('input[data-code]'); if (!i) return;
      i.checked ? selCountries.add(i.dataset.code) : selCountries.delete(i.dataset.code);
      renderCountries();
    });
    $('fSelected').addEventListener('click', e => {
      const b = e.target.closest('[data-rm]'); if (!b) return;
      selCountries.delete(b.dataset.rm); renderCountries();
    });
    $('aOn').addEventListener('change', e => saveAuto(e.target.checked));
    $('aScore').addEventListener('input', () => { $('aScoreVal').textContent = $('aScore').value + '%'; });
    $('saveAuto').addEventListener('click', () => saveAuto($('aOn').checked));
    $('gmailBtn').addEventListener('click', gmailAction);
    document.addEventListener('langchange', relabel);
    gmailReturn();
    setInterval(loadWorker, 5 * 60000);   // panel açıq qalsa vəziyyət yenilənsin
    return Promise.all([load(), loadGmail()]).then(loadWorker);
  }

  window.Profile = { init, get cvText() { return ($('pCv').value || '').trim(); } };
})();
