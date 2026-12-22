// JobLevel: müraciət tarixçəsi (application_history görünüşü). Şirkət, vakansiya, ölkə, tarix, status.
(function () {
  const $ = id => document.getElementById(id);
  const t = (k, v) => I18N.t(k, v);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUSES = ['applied', 'pending', 'needs_review', 'captcha_skipped', 'failed', 'interview', 'rejected'];

  let rows = [];
  // Əsas görünüş: həqiqətən müraciət edilənlər. Sınaq, uğursuz və "özünüz edin" qeydləri "Hamısı"-ndadır
  const SENT = ['applied', 'pending', 'interview', 'rejected'];
  let filter = 'sent';
  let errKey = null;

  const flag = code => code && code.length === 2
    ? String.fromCodePoint(...[...code.toUpperCase()].map(c => 0x1F1E6 + c.charCodeAt(0) - 65)) : '';
  function country(code) {
    if (!code) return '';
    try { return new Intl.DisplayNames([I18N.locale, 'en'], { type: 'region' }).of(code); } catch (e) { return code; }
  }

  // Elanın tapıldığı sayt
  function site(r) { try { return new URL(r.url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }

  // Worker kod yazıbsa istifadəçinin dilində göstər; "error" və köhnə qeydlər üçün xam mətn
  function detailText(r) {
    if (r.detail_code && r.detail_code !== 'error') {
      const key = 'h.d.' + r.detail_code;
      const s = t(key, r.detail_args || {});
      if (s !== key) return s;
    }
    return r.detail || '';
  }

  async function load() {
    const { data, error } = await BL.client.from('application_history').select('*')
      .order('attempted_at', { ascending: false }).limit(500);
    errKey = error ? 'auto.err.migration' : null;
    rows = data || [];
    render();
  }

  async function setOutcome(id, status) {
    const { error } = await BL.client.rpc('set_application_outcome', { attempt_id: id, new_status: status });
    if (error) { $('histMsg').className = 'msg error'; $('histMsg').textContent = t('jobs.err.generic', { err: BL.friendlyError(error) }); return; }
    const r = rows.find(x => x.id === id); if (r) r.status = status;
    render();
  }

  function render() {
    $('histMsg').className = 'msg error';
    $('histMsg').textContent = errKey ? t(errKey) : '';
    const count = s => rows.filter(r => r.status === s).length;
    $('histFilters').innerHTML = ['sent', 'all'].concat(STATUSES).map(f => {
      const n = f === 'all' ? rows.length : f === 'sent' ? rows.filter(r => SENT.includes(r.status)).length : count(f);
      if (f !== 'all' && f !== 'sent' && !n) return '';
      return `<button type="button" data-f="${f}" aria-pressed="${f === filter}">${esc(t(f === 'all' ? 'jobs.all' : f === 'sent' ? 'h.sent' : 'h.st.' + f))} <span>${n}</span></button>`;
    }).join('');
    const shown = filter === 'all' ? rows : filter === 'sent' ? rows.filter(r => SENT.includes(r.status)) : rows.filter(r => r.status === filter);
    if (!shown.length) { $('histBody').innerHTML = `<p class="empty">${esc(t('h.empty'))}</p>`; return; }
    $('histBody').innerHTML = `<div class="tablewrap"><table class="hist">
      <thead><tr><th>${esc(t('h.date'))}</th><th>${esc(t('h.job'))}</th><th>${esc(t('h.country'))}</th><th>${esc(t('h.whereTo'))}</th><th>${esc(t('h.status'))}</th></tr></thead>
      <tbody>${shown.map(r => {
        const canSet = ['applied', 'interview', 'rejected'].includes(r.status);
        const status = canSet
          ? `<select data-id="${r.id}" class="st ${r.status}">${['applied', 'interview', 'rejected'].map(s =>
              `<option value="${s}"${s === r.status ? ' selected' : ''}>${esc(t('h.st.' + s))}</option>`).join('')}</select>`
          : `<span class="st ${r.status}">${esc(t('h.st.' + r.status))}</span>`;
        const job = r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a>` : esc(r.title);
        return `<tr>
          <td class="nowrap">${esc(I18N.formatDate(r.attempted_at))}</td>
          <td><b>${job}</b><div class="meta">${esc(r.company || '')}</div>${detailText(r) ? `<div class="detail">${esc(detailText(r))}</div>` : ''}</td>
          <td class="nowrap">${flag(r.country_code)} ${esc(country(r.country_code) || r.location || '')}</td>
          <td>${esc(t('h.ch.' + r.channel))}${r.recipient ? `<div class="meta">${esc(r.recipient)}</div>` : ''}${site(r) ? `<div class="meta">${esc(site(r))}</div>` : ''}</td>
          <td>${status}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }

  function init() {
    $('histFilters').addEventListener('click', e => {
      const b = e.target.closest('button[data-f]'); if (!b) return;
      filter = b.dataset.f; render();
    });
    $('histBody').addEventListener('change', e => {
      const s = e.target.closest('select[data-id]'); if (s) setOutcome(s.dataset.id, s.value);
    });
    $('histRefresh').addEventListener('click', load);
    document.addEventListener('langchange', render);
    return load();
  }

  window.HistoryUI = { init, reload: load };
})();
