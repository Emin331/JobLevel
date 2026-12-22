// Admin paneli: mənbələrin idarəsi. Bütün dəyişikliklər sync-sources funksiyasından keçir (orada admin yoxlanır).
(function () {
  const $ = id => document.getElementById(id);
  const t = (k, v) => I18N.t(k, v);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUSES = ['automatic', 'manual', 'pending_review', 'unavailable'];
  let rows = [], runs = [], stats = [], busy = null;
  const name = c => window.jlCountryName(c);
  const when = d => d ? I18N.formatDate(d) + ' ' + new Date(d).toTimeString().slice(0, 5) : t('adm.never');
  const failing = r => r.enabled && (r.health === 'degraded' || r.health === 'down');
  function msg(text, kind) { $('msg').textContent = text || ''; $('msg').className = 'msg ' + (kind || ''); }

  async function load() {
    const [a, b, c] = await Promise.all([
      BL.client.from('job_sources').select('*').order('name').limit(1000),
      BL.client.from('source_sync_runs').select('*').order('started_at', { ascending: false }).limit(25),
      BL.client.rpc('source_country_stats'),
    ]);
    const err = a.error || b.error || c.error;
    if (err) { msg(t('adm.err', { e: err.message }), 'error'); return; }
    rows = a.data; runs = b.data; stats = c.data; render();
  }

  function visible() {
    const q = $('q').value.trim().toLowerCase(), c = $('fCountry').value, s = $('fStatus').value;
    return rows.filter(r => (!q || r.domain.includes(q) || r.name.toLowerCase().includes(q)) && (!c || (c === '*' ? !r.countries.length : r.countries.includes(c)))
      && (!s || (s === 'new' ? r.discovered : s === 'failing' ? failing(r) : r.status === s)))
      .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || b.jobs_active - a.jobs_active || a.name.localeCompare(b.name));
  }
  function actions(r) {
    const b = (act, primary) => `<button type="button" class="button sm${primary ? '' : ' ghost'}" data-act="${act}" data-id="${r.id}"${busy ? ' disabled' : ''}>${esc(t('adm.' + act))}</button>`;
    if (r.enabled) return b('sync', true) + b('disable');
    if (r.status === 'automatic' && r.feed_url && r.adapter) return b('enable', true) + b('probe');
    return (r.status === 'pending_review' && r.feed_url && r.adapter ? b('approve', true) : '') + b('probe');
  }
  function render() {
    if ($('app').hidden) return;
    const n = f => rows.filter(f).length;
    $('stats').innerHTML = [['sources', rows.length], ['auto', n(r => r.enabled)], ['jobs', rows.reduce((s, r) => s + r.jobs_active, 0)], ['failing', n(failing)], ['pending', n(r => r.status === 'pending_review')]]
      .map(([k, v]) => `<div class="card"><b>${v}</b>${esc(t('adm.' + k))}</div>`).join('');
    const keepC = $('fCountry').value, keepS = $('fStatus').value;
    const codes = [...new Set(rows.flatMap(r => r.countries))].map(c => [c, name(c)]).sort((a, b) => a[1].localeCompare(b[1], I18N.lang));
    $('fCountry').innerHTML = `<option value="">${esc(t('adm.allCountries'))}</option><option value="*">${esc(t('src.global'))}</option>` + codes.map(([c, x]) => `<option value="${c}">${esc(x)} (${c})</option>`).join('');
    $('fStatus').innerHTML = `<option value="">${esc(t('adm.allStatuses'))}</option>` + STATUSES.map(s => `<option value="${s}">${esc(t('src.st.' + s))}</option>`).join('')
      + `<option value="new">${esc(t('adm.discovered'))}</option><option value="failing">${esc(t('adm.health'))}</option>`;
    $('fCountry').value = keepC; $('fStatus').value = keepS;
    const list = visible();
    $('shown').textContent = t('adm.shown', { n: list.length });
    $('rows').innerHTML = list.map(r => `<tr>
      <td><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer"><b>${esc(r.name)}</b></a><span class="note">${esc(r.domain)} · ${esc(r.countries.length ? r.countries.join(', ') : '🌍')}</span></td>
      <td><span class="pill ${r.enabled ? 'active' : r.status === 'unavailable' ? 'canceled' : ''}">${esc(t('src.st.' + r.status))}</span>${r.verified ? ` <span class="pill">${esc(t('adm.verified'))}</span>` : ''}${r.discovered ? ` <span class="pill">${esc(t('adm.new'))}</span>` : ''}<span class="note">${esc(r.note)}</span></td>
      <td>${r.feed_type ? esc(r.feed_type.toUpperCase()) : '—'}</td>
      <td>${r.enabled ? `${esc(when(r.last_sync_at))}<span class="note">${esc(t('adm.h.' + r.health))}${r.last_error ? ': ' + esc(r.last_error) : ''}</span>` : r.status === 'automatic' && r.adapter ? esc(t('adm.off')) : '—'}</td>
      <td>${r.jobs_active || '—'}</td><td><div class="acts">${actions(r)}</div></td></tr>`).join('');
    $('byCountry').innerHTML = stats.filter(s => s.jobs > 0).map(s => `<button type="button" data-c="${esc(s.country_code)}">${esc(name(s.country_code))} <b>${s.jobs}</b></button>`).join('') || '—';
    const byId = new Map(rows.map(r => [r.id, r]));
    $('runs').innerHTML = runs.map(r => `<div class="row"><span>${r.ok ? '✅' : '❌'} <b>${esc(byId.get(r.source_id)?.name || '')}</b> ${esc(r.ok ? t('adm.runOk', { f: r.fetched, a: r.added }) : t('adm.runFail', { n: r.attempts, e: r.error }))}</span><span class="note">${esc(when(r.started_at))}</span></div>`).join('') || '—';
  }

  async function call(body) {
    busy = true; msg(t('adm.busy')); render();
    let out;
    const { data, error } = await BL.client.functions.invoke('sync-sources', { body });
    if (error) {
      const j = await error.context?.json?.().catch(() => null);
      out = { error: (j && j.error) || error.message };
    } else out = data;
    busy = null;
    await load();
    if (out.error) msg(t('adm.err', { e: out.error }), 'error');
    else if ('fetched' in out) msg(t('adm.syncOk', { s: out.source, f: out.fetched, a: out.added }), 'ok');
    else msg([t('adm.done'), out.probe && out.probe.note, out.probe && out.probe.sample && t('adm.sample', { s: out.probe.sample.join('; ') })].filter(Boolean).join(' '), 'ok');
    return out;
  }

  async function start() {
    I18N.apply && I18N.apply();
    if (!BL.ready) { $('gate').textContent = BL.notReadyMessage(); return; }
    const { data: { session } } = await BL.client.auth.getSession();
    if (!session) { $('gate').textContent = t('adm.login'); return; }
    const { data: ok } = await BL.client.rpc('is_admin');
    if (ok !== true) { $('gate').textContent = t('adm.denied'); return; }
    $('app').hidden = false;
    $('rows').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) call({ action: b.dataset.act, id: Number(b.dataset.id) }); });
    $('byCountry').addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (b) { $('fCountry').value = b.dataset.c; render(); $('q').scrollIntoView({ behavior: 'smooth', block: 'center' }); } });
    for (const id of ['fCountry', 'fStatus']) $(id).addEventListener('change', render);
    $('q').addEventListener('input', render);
    $('addForm').addEventListener('submit', async e => {
      e.preventDefault();
      if (!$('nUrl').value.trim() || busy) return;
      const r = await call({ action: 'add', url: $('nUrl').value.trim(), name: $('nName').value.trim(), countries: $('nCountries').value.split(/[,;\s]+/).filter(Boolean) });
      if (!r.error) { $('addForm').reset(); $('q').value = r.source.domain; render(); }
      $('msg').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    await load();
  }
  document.addEventListener('langchange', render);
  start();
})();
