// Paneldə "Ölkələr üzrə iş saytları": seçilmiş ölkənin mənbələri, statusu və linki.
(function () {
  const $ = id => document.getElementById(id);
  const t = (k, v) => I18N.t(k, v);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let rows = [], picked = null;

  const countryName = code => window.jlCountryName(code);
  const ORDER = { automatic: 0, manual: 1, pending_review: 2, unavailable: 3 };

  function rowHtml(s) {
    const st = s.enabled || s.status !== 'automatic' ? s.status : 'automatic';
    return `<div class="row"><span><b>${esc(s.name)}</b> <span class="pill ${st === 'automatic' ? 'active' : st === 'unavailable' ? 'canceled' : ''}">${esc(t('src.st.' + st))}</span>`
      + `${s.jobs_active ? ` <span class="note">${esc(t('src.jobs', { n: s.jobs_active }))}</span>` : ''}</span>`
      + `${st === 'unavailable' ? '' : `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(t('src.open'))}</a>`}</div>`;
  }

  function render() {
    if (!rows.length) return;
    const codes = [...new Set(rows.flatMap(r => r.countries))];
    $('srcSummary').textContent = t('src.summary', { total: rows.length, countries: codes.length, auto: rows.filter(r => r.status === 'automatic').length });
    const opts = codes.map(c => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1], I18N.lang));
    $('srcCountry').innerHTML = `<option value="">${esc(t('src.global'))}</option>` + opts.map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join('');
    $('srcCountry').value = picked || '';
    const list = rows.filter(r => picked ? r.countries.includes(picked) : !r.countries.length)
      .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.jobs_active - a.jobs_active || a.name.localeCompare(b.name));
    $('srcList').innerHTML = list.length ? list.map(rowHtml).join('') : `<p class="empty">${esc(t('src.none'))}</p>`;
  }

  async function init() {
    const { data, error } = await BL.client.from('job_sources').select('name,url,countries,status,enabled,jobs_active').limit(1000);
    if (error || !data || !data.length) return;            // sources.sql hələ işlədilməyib: bölmə gizli qalır
    rows = data;
    const { data: prof } = await BL.client.from('job_profiles').select('countries').maybeSingle();
    picked = (prof && prof.countries && prof.countries[0]) || null;
    $('sourcesCard').hidden = false;
    $('srcCountry').addEventListener('change', e => { picked = e.target.value || null; render(); });
    render();
    const { data: admin } = await BL.client.rpc('is_admin');
    $('adminLink').hidden = admin !== true;
  }
  document.addEventListener('langchange', render);
  window.SourcesUI = { init, render };
})();
