/* ==========================================================================
   TIL v6 - "2027 readiness" back-office screens

   Loaded after v5.js. Reuses $, $$, esc, api, state, toast, openModal,
   closeModal and renderBackoffice from app.js / v3.js / v4.js / v5.js.

   Four new views:
     intelligence  - tomorrow's forecast, risk score, prep list, live feed
     recipes       - bill of materials, variance (shrinkage), blind counts
     devices       - till registry with live heartbeats
     compliance    - audit hash chain, fiscal numbering, price rules, outbox

   Plus a live SSE subscription that drives the pulse pill and the feed.
   ========================================================================== */
'use strict';

(function () {
  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  const isAdmin = () => state.user && state.user.role === 'admin';
  const sym = () => (state.premises && state.premises.currency_symbol) || '$';
  const m2 = (n) => sym() + (Number(n) || 0).toFixed(2);
  const n2 = (n, d = 2) => (Number(n) || 0).toFixed(d);
  const pct = (n, d = 1) => (Number(n) || 0).toFixed(d) + '%';
  const qty = (n) => {
    const v = Number(n) || 0;
    return Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2).replace(/\.?0+$/, '');
  };
  const dt = (s) => {
    if (!s) return '\u2014';
    const d = new Date(s);
    if (isNaN(d)) return String(s);
    return d.toLocaleString(undefined, {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
    });
  };
  const ago = (s) => {
    if (!s) return 'never';
    const mins = Math.round((Date.now() - new Date(s).getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + 'm ago';
    const h = Math.round(mins / 60);
    if (h < 24) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  };
  const dayName = (d) => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][Number(d) % 7] || '';

  /* View state kept across re-renders. */
  const S = {
    prem: '',            // admin-selected premises
    rtab: 'recipes',     // recipes | variance | counts
    ctab: 'chain',       // chain | fiscal | pricing | outbox
    feed: [],
    es: null,
    live: false,
    seq: 0
  };

  let premCache = null;
  async function premisesList() {
    if (premCache) return premCache;
    premCache = await api('/api/manage/premises');
    return premCache;
  }

  /**
   * Resolve the premises the screen is looking at. Managers are pinned.
   * For an administrator the last choice is remembered; on a first visit the
   * busiest store today is picked, so the screen never opens on an empty store.
   */
  async function resolvePremises() {
    if (!isAdmin()) return state.user.premises_id;
    const list = await premisesList();
    if (!list.length) return null;
    const known = (id) => list.some((p) => String(p.id) === String(id));

    if (!S.prem) {
      try {
        const saved = localStorage.getItem('til6.prem');
        if (saved && known(saved)) S.prem = saved;
      } catch (e) { /* private mode */ }
    }

    if (!S.prem || !known(S.prem)) {
      let best = null;
      try {
        const day = state.boDate || new Date().toISOString().slice(0, 10);
        const ov = await api('/api/backoffice/overview?date=' + encodeURIComponent(day));
        const ranked = (ov.premises || []).slice().sort((a, b) => (Number(b.sales) || 0) - (Number(a.sales) || 0));
        if (ranked.length && Number(ranked[0].sales) > 0) best = String(ranked[0].id);
      } catch (e) { /* fall through to the first store */ }
      S.prem = best && known(best) ? best : String(list[0].id);
    }

    try { localStorage.setItem('til6.prem', S.prem); } catch (e) { /* ignore */ }
    return S.prem;
  }

  function withPrem(path, extra) {
    const parts = [];
    if (S.prem && isAdmin()) parts.push('premises_id=' + encodeURIComponent(S.prem));
    if (extra) parts.push(extra);
    return parts.length ? path + (path.includes('?') ? '&' : '?') + parts.join('&') : path;
  }

  /** Premises picker for administrators. */
  async function premPicker() {
    if (!isAdmin()) return '';
    const list = await premisesList();
    if (!list.length) return '';
    return `<select class="input" id="v6Prem">${list.map((p) =>
      `<option value="${p.id}" ${String(p.id) === String(S.prem) ? 'selected' : ''}>${esc(p.name)} \u00b7 ${esc(p.code)}</option>`
    ).join('')}</select>`;
  }

  function wirePremPicker(reload) {
    const el = $('#v6Prem');
    if (!el) return;
    el.addEventListener('change', () => {
      S.prem = el.value;
      try { localStorage.setItem('til6.prem', S.prem); } catch (e) { /* ignore */ }
      reload();
    });
  }

  function tile(label, value, foot, tone) {
    return `<div class="v6-tile ${tone || ''}">
      <div class="vt-label">${esc(label)}</div>
      <div class="vt-value">${esc(value)}</div>
      <div class="vt-foot">${foot || ''}</div>
    </div>`;
  }

  const confBadge = (c) => `<span class="conf ${esc(c || 'low')}"><i></i>${esc(c || 'low')}</span>`;
  const sevChip = (s) => `<span class="chip ${esc(s || 'low')}">${esc(s || 'low')}</span>`;

  /* ------------------------------------------------------------------ */
  /* Live SSE                                                            */
  /* ------------------------------------------------------------------ */

  const TOPICS = ['sale', 'refund', 'kitchen', 'shift', 'risk', 'device', 'stock', 'price', 'notice'];

  function startLive() {
    if (S.es || typeof EventSource === 'undefined') return;
    if (!state.user) return;
    const es = new EventSource('/api/live/stream');
    S.es = es;

    es.addEventListener('hello', () => {
      S.live = true;
      paintPulse();
    });
    TOPICS.forEach((t) => es.addEventListener(t, onEvent));
    es.onerror = () => {
      S.live = false;
      paintPulse();
    };
  }

  function stopLive() {
    if (S.es) { S.es.close(); S.es = null; }
    S.live = false;
    paintPulse();
  }

  function onEvent(e) {
    let evt;
    try { evt = JSON.parse(e.data); } catch (err) { return; }
    if (!evt || (evt.seq && evt.seq === S.seq)) return;
    S.seq = evt.seq || S.seq;
    S.feed.unshift(evt);
    if (S.feed.length > 80) S.feed.length = 80;
    paintPulse();
    paintFeed();
    alert(evt);
  }

  /** Critical risk findings and refunds are worth a toast. */
  function alert(evt) {
    if (evt.topic === 'risk' && evt.data && (evt.data.severity === 'critical' || evt.data.severity === 'high')) {
      toast(`Risk: ${evt.data.detail || evt.data.rule}`, 'error', 6000);
    } else if (evt.topic === 'refund' && evt.amount) {
      toast(`Refund ${m2(evt.amount)}${evt.ref ? ' on ' + evt.ref : ''}`, 'warn', 5000);
    }
  }

  function ensurePulse() {
    const bar = document.querySelector('.bo-topbar');
    if (!bar || $('#v6LivePill')) return;
    const pill = document.createElement('div');
    pill.className = 'live-pill';
    pill.id = 'v6LivePill';
    pill.innerHTML = '<span class="live-dot off"></span><span>live</span>';
    const anchor = $('#boRefresh');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(pill, anchor);
    else bar.appendChild(pill);
    paintPulse();
  }

  function paintPulse() {
    const pill = $('#v6LivePill');
    if (!pill) return;
    const dot = $('.live-dot', pill);
    if (dot) dot.classList.toggle('off', !S.live);
    const label = pill.querySelector('span:last-child');
    if (label) {
      label.innerHTML = S.live
        ? `<b>${S.feed.length ? S.feed.length + ' events' : 'live'}</b>`
        : 'offline';
    }
  }

  function feedRow(evt) {
    const d = evt.data || {};
    let text = '';
    switch (evt.topic) {
      case 'sale':
        text = `<b>${esc(d.ref || evt.ref || 'sale')}</b> ${m2(evt.amount || d.total || 0)}` +
          (d.items ? ` \u00b7 ${d.items} item(s)` : '') +
          (evt.actor ? ` \u00b7 ${esc(evt.actor)}` : '');
        break;
      case 'refund':
        text = `<b>${esc(evt.ref || 'refund')}</b> ${m2(evt.amount || 0)}` +
          (evt.actor ? ` \u00b7 ${esc(evt.actor)}` : '');
        break;
      case 'kitchen':
        text = `<b>${esc(d.ref || evt.ref || 'order')}</b> \u2192 ${esc(d.status || 'updated')}`;
        break;
      case 'risk':
        text = `<b>${esc(d.rule || 'finding')}</b> ${esc(d.detail || '')}`;
        break;
      case 'device':
        text = `<b>${esc(d.label || d.device_key || 'device')}</b> ${esc(d.event || 'heartbeat')}`;
        break;
      case 'stock':
        text = `<b>${esc(d.count_no || 'count')}</b> ${d.lines || 0} line(s), variance ${m2(d.value_variance || 0)}`;
        break;
      case 'price':
        text = `Price rule <b>${esc(d.rule || '')}</b> active`;
        break;
      case 'shift':
        text = `<b>${esc(d.event || 'shift')}</b>${d.by ? ' \u00b7 ' + esc(d.by) : ''}`;
        break;
      default:
        text = esc(JSON.stringify(d).slice(0, 90));
    }
    return `<div class="feed-row">
      <span class="fr-time">${esc(new Date(evt.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}</span>
      <span class="fr-topic ${esc(evt.topic)}">${esc(evt.topic)}</span>
      <span class="fr-text">${text}</span>
    </div>`;
  }

  function paintFeed() {
    const host = $('#v6Feed');
    if (!host) return;
    host.innerHTML = S.feed.length
      ? S.feed.slice(0, 40).map(feedRow).join('')
      : '<div class="feed-empty">Nothing yet \u2014 ring a sale and it lands here instantly.</div>';
  }

  /* ------------------------------------------------------------------ */
  /* 1. Intelligence                                                     */
  /* ------------------------------------------------------------------ */

  async function viewIntelligence(content) {
    const pid = await resolvePremises();
    if (!pid) { content.innerHTML = '<div class="v6-empty">Create a premises first.</div>'; return; }

    const [intel, rev, demand, prep] = await Promise.all([
      api(withPrem('/api/intelligence/overview')),
      api(withPrem('/api/forecast/revenue', 'days=7')),
      api(withPrem('/api/forecast/demand', 'days=7')),
      api(withPrem('/api/forecast/prep-list'))
    ]);

    const picker = await premPicker();
    const t = intel.tomorrow || {};
    const risk = intel.risk || {};
    const riskTone = risk.store_score >= (risk.threshold || 60) ? 'bad'
      : risk.store_score >= 30 ? 'warn' : 'good';
    const riskClass = riskTone === 'bad' ? 'bad' : riskTone === 'warn' ? 'warn' : '';

    const maxRev = Math.max(1, ...rev.days.map((d) => Number(d.high) || Number(d.revenue) || 0));
    const chart = rev.days.map((d) => {
      const h = Math.max(2, ((Number(d.high) || 0) / maxRev) * 100);
      const b = Math.max(1, ((Number(d.revenue) || 0) / maxRev) * 100);
      return `<div class="v6-col">
        <div class="vc-val">${esc(m2(d.revenue))}</div>
        <div class="vc-track">
          <div class="vc-band" style="height:${h}%"></div>
          <div class="vc-bar" style="height:${b}%"></div>
        </div>
        <div class="vc-day">${esc(d.weekday_name || dayName(new Date(d.date).getDay()))} ${esc(String(d.date).slice(8, 10))}</div>
      </div>`;
    }).join('');

    const movers = (intel.top_movers || []).map((m) => {
      const up = Number(m.trend) >= 0;
      return `<tr>
        <td class="strong">${esc(m.name)}</td>
        <td class="num">${qty(m.forecast_total)}</td>
        <td class="num ${up ? 'trend-up' : 'trend-down'}">${up ? '\u25b2' : '\u25bc'} ${qty(Math.abs(m.trend))}/day</td>
      </tr>`;
    }).join('') || '<tr><td colspan="3" class="muted">Not enough sales history yet.</td></tr>';

    const demandRows = (demand.items || []).slice(0, 12).map((i) => {
      const idx = i.weekday_index || [];
      const maxIdx = Math.max(1, ...idx.map((x) => Number(x) || 0));
      const heat = idx.map((v, k) => {
        const lvl = Math.min(4, Math.round((Number(v) || 0) / maxIdx * 4));
        return `<span class="l${lvl}"></span>`;
      }).join('');
      return `<tr>
        <td class="strong">${esc(i.name)}</td>
        <td class="muted">${esc(i.category || '')}</td>
        <td class="num">${qty(i.sold_window)}</td>
        <td class="num">${qty(i.avg_per_day)}</td>
        <td><span class="heat" title="Mon to Sun demand index">${heat}</span></td>
        <td class="num strong">${qty(i.forecast_total)}</td>
        <td class="num">${m2(i.forecast_revenue)}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="7" class="muted">No sellable history in the lookback window.</td></tr>';

    const comps = (prep.components || []).map((c) => `<tr>
      <td class="strong">${esc(c.name)}</td>
      <td class="num">${qty(c.qty)}</td>
      <td class="muted">${esc(c.unit || 'unit')}</td>
      <td class="muted">${(c.sources || []).map((s) => esc(s.item)).join(', ')}</td>
    </tr>`).join('') || '<tr><td colspan="4" class="muted">Add recipes to explode the forecast into ingredients.</td></tr>';

    content.innerHTML = `
      <div class="v6-bar">
        ${picker}
        <button class="btn btn-ghost btn-sm" id="v6Scan">Run risk scan</button>
        <button class="btn btn-ghost btn-sm" id="v6RefreshIntel">Refresh</button>
        <div class="v6-spacer"></div>
        <span class="conf ${esc(intel.forecast_confidence || 'low')}"><i></i>forecast ${esc(intel.forecast_confidence || 'low')}</span>
      </div>

      <div class="v6-grid">
        ${tile('Tomorrow', m2(t.revenue), `range ${m2(t.low)} \u2013 ${m2(t.high)}`, 'cool')}
        ${tile('Tomorrow orders', qty(t.orders), `avg ticket ${m2(t.avg_ticket)}`)}
        ${tile('Next 7 days', m2(intel.week_projected), `projected take`, 'good')}
        ${tile('Risk score', String(risk.store_score || 0), `${risk.findings || 0} finding(s) \u00b7 limit ${risk.threshold || 60}`, riskTone)}
        ${tile('Open findings', String(risk.open_findings || 0), `${risk.critical || 0} critical \u00b7 ${risk.high || 0} high`, (risk.open_findings ? 'warn' : ''))}
        ${tile('Devices', `${intel.devices.online}/${intel.devices.registered}`, 'online now', intel.devices.online ? 'good' : 'warn')}
      </div>

      <p class="v6-note">
        <strong>How this is built.</strong> The revenue and demand curves are a weekday-seasonal
        model with a damped trend, refit every time you open this screen. The accuracy figure
        below is measured, not claimed: the model is refit without the last 14 days and scored
        against what actually happened.
        ${rev.accuracy ? `Measured WAPE <strong>${pct(rev.accuracy.wape)}</strong> on a 14-day hold-out.` : ''}
        Confidence bands are the shaded columns behind each bar.
      </p>

      <div class="v6-split">
        <div class="panel">
          <div class="panel-head"><h2>Seven-day revenue projection</h2>
            <span class="ph-sub">${esc(rev.method || '')}</span></div>
          <div class="panel-body">
            <div class="v6-chart">${chart || '<div class="v6-empty">No history yet.</div>'}</div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>Store risk</h2><span class="ph-sub">last 30 days</span></div>
          <div class="panel-body">
            <div class="risk-gauge">
              <div class="rg-num">${esc(String(risk.store_score || 0))}</div>
              <div class="rg-meter"><div class="rg-fill ${riskClass}" style="width:${Math.min(100, Number(risk.store_score) || 0)}%"></div></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
              <span class="chip critical">${risk.critical || 0} critical</span>
              <span class="chip high">${risk.high || 0} high</span>
              <span class="chip">${risk.findings || 0} total</span>
            </div>
            <div class="vt-foot" style="margin-top:12px">
              Value at risk <b>${m2(risk.value_at_risk)}</b> across the window.
            </div>
          </div>
        </div>
      </div>

      <div class="v6-split" style="margin-top:14px">
        <div class="panel">
          <div class="panel-head"><h2>Demand by item</h2>
            <span class="ph-sub">heat bar = weekday index, Mon to Sun</span></div>
          <div class="panel-body tight v6-scroll">
            <table class="v6-table">
              <thead><tr>
                <th>Item</th><th>Category</th><th class="num">Sold</th>
                <th class="num">Per day</th><th>Week shape</th>
                <th class="num">7-day</th><th class="num">Value</th>
              </tr></thead>
              <tbody>${demandRows}</tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>Live floor</h2>
            <span class="ph-sub">server-sent, no polling</span></div>
          <div class="panel-body">
            <div class="feed" id="v6Feed"></div>
          </div>
        </div>
      </div>

      <div class="v6-split" style="margin-top:14px">
        <div class="panel">
          <div class="panel-head"><h2>Prep list for ${esc(prep.for_date || 'tomorrow')}</h2>
            <span class="ph-sub">forecast exploded through the recipe book</span></div>
          <div class="panel-body tight">
            <table class="v6-table">
              <thead><tr><th>Component</th><th class="num">Pull</th><th>Unit</th><th>Driven by</th></tr></thead>
              <tbody>${comps}</tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>Top movers</h2><span class="ph-sub">next 7 days</span></div>
          <div class="panel-body tight">
            <table class="v6-table">
              <thead><tr><th>Item</th><th class="num">Units</th><th class="num">Trend</th></tr></thead>
              <tbody>${movers}</tbody>
            </table>
          </div>
        </div>
      </div>`;

    wirePremPicker(() => viewIntelligence(content));
    paintFeed();
    const scan = $('#v6Scan');
    if (scan) {
      scan.addEventListener('click', async () => {
        scan.disabled = true;
        try {
          const r = await api('/api/risk/scan', {
            method: 'POST', body: { premises_id: pid, days: 30 }
          });
          toast(`${r.inserted} new finding(s) recorded`, 'success');
          await viewIntelligence(content);
        } catch (e) { toast(e.message, 'error'); scan.disabled = false; }
      });
    }
    const rf = $('#v6RefreshIntel');
    if (rf) rf.addEventListener('click', () => viewIntelligence(content));
  }

  /* ------------------------------------------------------------------ */
  /* 2. Recipes, variance and blind counts                               */
  /* ------------------------------------------------------------------ */

  async function viewRecipes(content) {
    const pid = await resolvePremises();
    if (!pid) { content.innerHTML = '<div class="v6-empty">Create a premises first.</div>'; return; }

    const picker = await premPicker();
    content.innerHTML = `
      <div class="v6-bar">
        ${picker}
        <div class="v6-tabs" style="margin:0">
          <button data-rt="recipes" class="${S.rtab === 'recipes' ? 'on' : ''}">Recipe book</button>
          <button data-rt="variance" class="${S.rtab === 'variance' ? 'on' : ''}">Variance</button>
          <button data-rt="counts" class="${S.rtab === 'counts' ? 'on' : ''}">Blind counts</button>
        </div>
        <div class="v6-spacer"></div>
        <button class="btn btn-ghost btn-sm" id="v6CompManage">Components</button>
        <button class="btn btn-ghost btn-sm" id="v6RecipeNew">New recipe</button>
        <button class="btn btn-ghost btn-sm" id="v6CountNew">New blind count</button>
      </div>
      <div id="v6RecipeBody"><div class="v6-empty">Loading\u2026</div></div>`;

    wirePremPicker(() => viewRecipes(content));
    $$('[data-rt]').forEach((b) => b.addEventListener('click', () => {
      S.rtab = b.dataset.rt;
      viewRecipes(content);
    }));
    $('#v6CompManage').addEventListener('click', () => componentForm(pid, () => viewRecipes(content)));
    $('#v6RecipeNew').addEventListener('click', () => recipeForm(null, pid, () => viewRecipes(content)));
    $('#v6CountNew').addEventListener('click', () => countForm(pid, () => viewRecipes(content)));

    const body = $('#v6RecipeBody');
    if (S.rtab === 'variance') return renderVariance(body, pid);
    if (S.rtab === 'counts') return renderCounts(body, pid);
    return renderRecipeBook(body, pid);
  }

  async function renderRecipeBook(host, pid) {
    const rows = await api('/api/recipes');
    if (!rows.length) {
      host.innerHTML = `<div class="panel"><div class="v6-empty">
        No recipes yet. A recipe turns sales into ingredient usage, which is what makes
        variance and the prep list possible. Add one to start.
      </div></div>`;
      return;
    }
    const body = rows.map((r) => {
      const foodTone = Number(r.food_cost_pct) > 40 ? 'bad' : Number(r.food_cost_pct) > 30 ? 'warn' : 'ok';
      const marginTone = Number(r.margin) < 0 ? 'bad' : 'ok';
      return `<tr>
        <td class="strong">${esc(r.item_name)}<div class="muted" style="font-size:11px">${esc(r.name)}</div></td>
        <td class="muted">${esc(r.category || '')}</td>
        <td class="num">${m2(r.price)}</td>
        <td class="num">${m2(r.component_cost)}</td>
        <td class="num"><span class="v6-flag ${marginTone}">${m2(r.margin)}</span></td>
        <td class="num"><span class="v6-flag ${foodTone}">${pct(r.food_cost_pct)}</span></td>
        <td class="num">${qty(r.yield_qty)}</td>
        <td class="num">${pct(r.wastage_pct, 0)}</td>
        <td class="muted">${(r.lines || []).length} line(s)</td>
        <td class="v6-actions">
          <button class="btn btn-ghost btn-sm" data-edit="${r.id}">Edit</button>
          <button class="btn btn-ghost btn-sm" data-del="${r.id}">Delete</button>
        </td>
      </tr>`;
    }).join('');

    host.innerHTML = `<div class="panel">
      <div class="panel-head"><h2>Bill of materials</h2>
        <span class="ph-sub">food cost and margin per sellable unit</span></div>
      <div class="panel-body tight v6-scroll">
        <table class="v6-table">
          <thead><tr>
            <th>Item</th><th>Category</th><th class="num">Price</th><th class="num">Cost</th>
            <th class="num">Margin</th><th class="num">Food cost</th><th class="num">Yield</th>
            <th class="num">Wastage</th><th>Lines</th><th></th>
          </tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    </div>`;

    $$('[data-edit]', host).forEach((b) => b.addEventListener('click', () => {
      const r = rows.find((x) => String(x.id) === String(b.dataset.edit));
      recipeForm(r, pid, () => viewRecipes($('#boContent')));
    }));
    $$('[data-del]', host).forEach((b) => b.addEventListener('click', async () => {
      const r = rows.find((x) => String(x.id) === String(b.dataset.del));
      if (!confirm(`Delete the recipe for ${r.item_name}?`)) return;
      try {
        await api('/api/recipes/' + r.id, { method: 'DELETE' });
        toast('Recipe deleted', 'success');
        viewRecipes($('#boContent'));
      } catch (e) { toast(e.message, 'error'); }
    }));
  }

  /**
   * Components are menu items with a cost that never get sold directly:
   * a raw chicken portion, a dough ball, a litre of sauce. Flagging them
   * is what lets the prep list and variance talk in ingredients.
   */
  async function componentForm(pid, done) {
    const menu = await menuFor(pid);
    if (!menu.length) { toast('Add menu items first', 'error'); return; }
    openModal({
      title: 'Components and costs',
      subtitle: 'Tick anything the kitchen consumes but never sells on its own.',
      wide: true,
      body: `<p class="v6-note">Set a unit cost on every component — without it the
          recipe book cannot compute food cost, and variance cannot value shrinkage.</p>
        <div class="v6-scroll" style="max-height:56vh">
          <table class="v6-table">
            <thead><tr><th>Item</th><th>Category</th><th class="num">Sell price</th>
              <th class="num">Unit cost</th><th>Component</th><th>Tracked</th></tr></thead>
            <tbody>${menu.map((m) => `<tr>
              <td class="strong">${esc(m.name)}</td>
              <td class="muted">${esc(m.category || '')}</td>
              <td class="num muted">${m2(m.price)}</td>
              <td class="num"><input class="input" style="width:100px;text-align:right"
                type="number" min="0" step="0.01" data-cost="${m.id}" value="${Number(m.cost) || 0}" /></td>
              <td><input type="checkbox" data-comp="${m.id}" ${m.is_component ? 'checked' : ''} /></td>
              <td><input type="checkbox" data-track="${m.id}" ${m.track_stock ? 'checked' : ''} /></td>
            </tr>`).join('')}</tbody>
          </table>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-primary" id="cmpSave">Save</button>`
    });

    $('#cmpSave').addEventListener('click', async () => {
      const btn = $('#cmpSave');
      btn.disabled = true;
      let changed = 0;
      try {
        for (const m of menu) {
          const costEl = document.querySelector(`[data-cost="${m.id}"]`);
          const compEl = document.querySelector(`[data-comp="${m.id}"]`);
          const trackEl = document.querySelector(`[data-track="${m.id}"]`);
          const cost = Number(costEl.value) || 0;
          const isComp = compEl.checked ? 1 : 0;
          const track = trackEl.checked ? 1 : 0;
          if (cost === Number(m.cost || 0) && isComp === Number(m.is_component || 0) &&
              track === Number(m.track_stock || 0)) continue;
          await api('/api/manage/menu/' + m.id, {
            method: 'PATCH', body: { cost, is_component: isComp, track_stock: track }
          });
          changed += 1;
        }
        closeModal();
        toast(changed ? `${changed} item(s) updated` : 'Nothing changed', changed ? 'success' : 'info');
        done();
      } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
    });
  }

  const menuFor = (pid) => api('/api/manage/menu' + (isAdmin() ? '?premises_id=' + encodeURIComponent(pid) : ''));

  async function recipeForm(rec, pid, done) {
    const [menu, existing] = await Promise.all([menuFor(pid), api('/api/recipes')]);
    const taken = new Set(existing.map((r) => String(r.menu_item_id)));
    const items = menu.filter((m) => !m.is_component && (rec ? true : !taken.has(String(m.id))));
    const comps = menu.filter((m) => m.is_component || Number(m.cost) > 0);
    if (!items.length) {
      toast(rec ? 'Add a menu item first' : 'Every menu item already has a recipe', 'info');
      return;
    }
    if (!comps.length) { toast('Mark at least one item as a component (with a cost)', 'error'); return; }

    const lineRow = (l) => `<div class="rl-row">
      <select class="input rl-comp">
        ${comps.map((c) => `<option value="${c.id}" ${l && String(l.component_item_id) === String(c.id) ? 'selected' : ''}>${esc(c.name)} (${m2(c.cost)})</option>`).join('')}
      </select>
      <input class="input rl-qty" type="number" min="0" step="0.001" value="${l ? l.qty : 1}" />
      <input class="input rl-unit" value="${esc(l ? l.unit || 'unit' : 'unit')}" />
      <button class="rl-del" type="button">\u2715</button>
    </div>`;

    openModal({
      title: rec ? 'Edit recipe' : 'New recipe',
      subtitle: 'A recipe is what the sale actually consumes, not what you bought.',
      wide: true,
      body: `
        <div class="field">
          <label>Menu item</label>
          <select class="input" id="rcItem" ${rec ? 'disabled' : ''}>
            ${items.map((m) => `<option value="${m.id}" ${rec && String(rec.menu_item_id) === String(m.id) ? 'selected' : ''}>${esc(m.name)} \u00b7 ${m2(m.price)}</option>`).join('')}
          </select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">
          <div class="field"><label>Name</label>
            <input class="input" id="rcName" value="${esc(rec ? rec.name : '')}" placeholder="e.g. Quarter chicken" /></div>
          <div class="field"><label>Yield (units per batch)</label>
            <input class="input" id="rcYield" type="number" min="0.0001" step="0.01" value="${rec ? rec.yield_qty : 1}" /></div>
          <div class="field"><label>Wastage %</label>
            <input class="input" id="rcWaste" type="number" min="0" max="50" step="0.5" value="${rec ? rec.wastage_pct : 0}" /></div>
        </div>
        <div class="field"><label>Components</label>
          <div id="rcLines">${(rec && rec.lines && rec.lines.length ? rec.lines : [null]).map(lineRow).join('')}</div>
          <button class="btn btn-ghost btn-sm" id="rcAddLine" type="button">+ Add component</button>
        </div>
        <div class="field"><label>Notes</label>
          <input class="input" id="rcNotes" value="${esc(rec ? rec.notes || '' : '')}" /></div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-primary" id="rcSave">${rec ? 'Save recipe' : 'Create recipe'}</button>`
    });

    const wire = () => {
      $$('.rl-del', $('#rcLines')).forEach((b) => b.addEventListener('click', () => {
        if ($$('.rl-row', $('#rcLines')).length > 1) b.closest('.rl-row').remove();
      }));
    };
    wire();
    $('#rcAddLine').addEventListener('click', () => {
      $('#rcLines').insertAdjacentHTML('beforeend', lineRow(null));
      wire();
    });

    $('#rcSave').addEventListener('click', async () => {
      const lines = $$('.rl-row', $('#rcLines')).map((row) => ({
        component_item_id: Number($('.rl-comp', row).value),
        qty: Number($('.rl-qty', row).value),
        unit: $('.rl-unit', row).value.trim() || 'unit'
      })).filter((l) => l.qty > 0);
      if (!lines.length) { toast('Add at least one component with a quantity', 'error'); return; }
      const payload = {
        premises_id: pid,
        menu_item_id: Number($('#rcItem').value),
        name: $('#rcName').value.trim() || undefined,
        yield_qty: Number($('#rcYield').value) || 1,
        wastage_pct: Number($('#rcWaste').value) || 0,
        notes: $('#rcNotes').value.trim(),
        lines
      };
      try {
        if (rec) await api('/api/recipes/' + rec.id, { method: 'PATCH', body: payload });
        else await api('/api/recipes', { method: 'POST', body: payload });
        closeModal();
        toast(rec ? 'Recipe updated' : 'Recipe created', 'success');
        done();
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  async function renderVariance(host, pid) {
    const to = state.boDate || new Date().toISOString().slice(0, 10);
    const from = new Date(new Date(to + 'T12:00:00').getTime() - 29 * 86400000).toISOString().slice(0, 10);
    const v = await api(withPrem('/api/variance', `from=${from}&to=${to}`));

    const rows = (v.rows || []).map((r) => {
      const tone = r.flag === 'bad' ? 'bad' : r.flag === 'warn' ? 'warn' : 'ok';
      return `<tr>
        <td class="strong">${esc(r.name)}</td>
        <td class="num">${qty(r.theoretical_qty)}</td>
        <td class="num">${qty(r.actual_qty)}</td>
        <td class="num"><span class="v6-flag ${tone}">${Number(r.variance_qty) > 0 ? '+' : ''}${qty(r.variance_qty)}</span></td>
        <td class="num">${pct(r.variance_pct)}</td>
        <td class="num">${m2(r.unit_cost)}</td>
        <td class="num">${m2(r.variance_value)}</td>
        <td class="num muted">${r.on_hand == null ? '\u2014' : qty(r.on_hand)}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="8" class="muted">No recipe-linked sales in this window.</td></tr>';

    const tt = v.totals || {};
    host.innerHTML = `
      <div class="v6-grid">
        ${tile('Theoretical', m2(tt.theoretical_value), 'what the recipe book says', 'cool')}
        ${tile('Actual', m2(tt.actual_value), 'counts, or theory + waste', '')}
        ${tile('Variance', m2(tt.variance_value), 'positive means extra stock on hand', Number(tt.variance_value) < 0 ? 'bad' : 'good')}
        ${tile('Counts in period', String(v.counts_in_period || 0), v.basis === 'counts' ? 'count-based' : 'movement-based', v.basis === 'counts' ? 'good' : 'warn')}
      </div>
      <p class="v6-note"><strong>Basis.</strong> ${esc(v.basis_note || '')}
        ${v.items_sold_without_recipe ? `<br />${v.items_sold_without_recipe} item(s) sold in this window have no recipe, so their usage cannot be explained.` : ''}</p>
      <div class="panel">
        <div class="panel-head"><h2>Shrinkage by component</h2>
          <span class="ph-sub">${esc(v.from)} to ${esc(v.to)}</span></div>
        <div class="panel-body tight v6-scroll">
          <table class="v6-table">
            <thead><tr>
              <th>Component</th><th class="num">Theoretical</th><th class="num">Actual</th>
              <th class="num">Variance</th><th class="num">%</th><th class="num">Unit cost</th>
              <th class="num">Value</th><th class="num">On hand</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }

  async function renderCounts(host, pid) {
    const counts = await api('/api/stock-counts');
    const rows = counts.map((c) => {
      const tone = Math.abs(Number(c.value_variance)) < 0.01 ? 'ok'
        : Number(c.value_variance) < 0 ? 'bad' : 'warn';
      return `<tr>
        <td class="strong mono">${esc(c.count_no)}</td>
        <td>${esc(c.biz_date)}</td>
        <td class="muted">${esc(c.counted_name || '')}</td>
        <td class="num">${c.lines_counted}</td>
        <td class="num">${m2(c.value_expected)}</td>
        <td class="num">${m2(c.value_counted)}</td>
        <td class="num"><span class="v6-flag ${tone}">${m2(c.value_variance)}</span></td>
        <td><span class="chip ${c.status === 'posted' ? 'ok' : ''}">${esc(c.status)}</span></td>
      </tr>`;
    }).join('') || '<tr><td colspan="8" class="muted">No counts posted yet.</td></tr>';

    host.innerHTML = `
      <p class="v6-note"><strong>Blind counts.</strong> The counter is never shown the expected
        quantity, so the number they type is what is actually on the shelf. Variance is only
        computed after posting, and every posting writes a stock movement and an audit row.</p>
      <div class="panel">
        <div class="panel-head"><h2>Posted counts</h2>
          <span class="ph-sub">two counts in a period give true shrinkage</span></div>
        <div class="panel-body tight v6-scroll">
          <table class="v6-table">
            <thead><tr>
              <th>Count</th><th>Date</th><th>By</th><th class="num">Lines</th>
              <th class="num">Expected</th><th class="num">Counted</th>
              <th class="num">Variance</th><th>Status</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }

  async function countForm(pid, done) {
    const menu = await menuFor(pid);
    const items = menu.filter((m) => m.track_stock || Number(m.cost) > 0);
    if (!items.length) {
      toast('No stocked items to count \u2014 set stock tracking on a menu item first', 'error');
      return;
    }
    openModal({
      title: 'Blind stock count',
      subtitle: 'Expected quantities are hidden on purpose. Type what is on the shelf.',
      wide: true,
      body: `
        <p class="v6-note">Every line you leave blank is skipped. Items you do enter are
          written back to stock on hand and a movement is recorded.</p>
        <div class="v6-scroll" style="max-height:52vh">
          <table class="v6-table">
            <thead><tr><th>Item</th><th>Unit cost</th><th class="num">Counted qty</th></tr></thead>
            <tbody>${items.map((m) => `<tr>
              <td class="strong">${esc(m.name)}</td>
              <td class="muted">${m2(m.cost)}</td>
              <td class="num"><input class="input" style="width:110px;text-align:right"
                type="number" min="0" step="0.001" data-item="${m.id}" placeholder="\u2014" /></td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
        <div class="field" style="margin-top:12px"><label>Notes</label>
          <input class="input" id="cntNotes" placeholder="e.g. Friday close, freezer 2" /></div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-primary" id="cntSave">Post count</button>`
    });

    $('#cntSave').addEventListener('click', async () => {
      const lines = $$('[data-item]').filter((i) => i.value !== '')
        .map((i) => ({ menu_item_id: Number(i.dataset.item), counted_qty: Number(i.value) }));
      if (!lines.length) { toast('Enter at least one counted quantity', 'error'); return; }
      try {
        const r = await api('/api/stock-counts', {
          method: 'POST',
          body: { premises_id: pid, notes: $('#cntNotes').value.trim(), items: lines }
        });
        closeModal();
        toast(`${r.count_no} posted \u00b7 variance ${m2(r.value_variance)}`, 'success', 5000);
        done();
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  /* ------------------------------------------------------------------ */
  /* 3. Devices                                                          */
  /* ------------------------------------------------------------------ */

  async function viewDevices(content) {
    await resolvePremises();
    const picker = await premPicker();
    const list = await api('/api/devices');
    const online = list.filter((d) => d.online).length;

    const rows = list.map((d) => `<tr>
      <td><span class="dev-dot ${d.online ? 'on' : 'stale'}"></span>
        <span class="strong" style="margin-left:8px">${esc(d.label)}</span>
        <div class="dev-key">${esc(d.device_key)}</div></td>
      <td><span class="chip">${esc(d.kind)}</span></td>
      <td class="muted">${esc(d.premises_code || '')} ${esc(d.premises_name || '')}</td>
      <td class="muted">${esc(d.app_version || '\u2014')} \u00b7 ${esc(d.platform || '\u2014')}</td>
      <td class="muted">${esc(d.last_user || '\u2014')}</td>
      <td class="muted">${esc(ago(d.last_seen))}</td>
      <td class="muted">${esc(d.ip || '\u2014')}</td>
      <td class="v6-actions">
        <button class="btn btn-ghost btn-sm" data-rename="${d.id}">Rename</button>
        <button class="btn btn-ghost btn-sm" data-toggle="${d.id}">${d.active ? 'Retire' : 'Restore'}</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="8" class="muted">No tills have checked in yet.</td></tr>';

    content.innerHTML = `
      <div class="v6-bar">${picker}
        <div class="v6-spacer"></div>
        <button class="btn btn-ghost btn-sm" id="v6DevRefresh">Refresh</button>
      </div>
      <div class="v6-grid">
        ${tile('Registered', String(list.length), 'all tills, boards and back offices')}
        ${tile('Online', String(online), 'heartbeat within 5 minutes', online ? 'good' : 'warn')}
        ${tile('Silent', String(list.length - online), 'no heartbeat in 5 minutes', (list.length - online) ? 'warn' : 'good')}
      </div>
      <p class="v6-note"><strong>Why this matters.</strong> A till that stops heartbeating is
        either broken or someone is ringing sales off-system. Every sale carries the device it
        came from, so a silent device with sales attached is visible immediately.</p>
      <div class="panel">
        <div class="panel-head"><h2>Device registry</h2>
          <span class="ph-sub">last seen, version and operator</span></div>
        <div class="panel-body tight v6-scroll">
          <table class="v6-table">
            <thead><tr><th>Device</th><th>Kind</th><th>Premises</th><th>Version</th>
              <th>Last user</th><th>Last seen</th><th>IP</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;

    wirePremPicker(() => viewDevices(content));
    $('#v6DevRefresh').addEventListener('click', () => viewDevices(content));

    $$('[data-rename]', content).forEach((b) => b.addEventListener('click', async () => {
      const d = list.find((x) => String(x.id) === String(b.dataset.rename));
      const label = prompt('Device label', d.label);
      if (!label) return;
      try {
        await api('/api/devices/' + d.id, { method: 'PATCH', body: { label } });
        toast('Device renamed', 'success');
        viewDevices(content);
      } catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-toggle]', content).forEach((b) => b.addEventListener('click', async () => {
      const d = list.find((x) => String(x.id) === String(b.dataset.toggle));
      try {
        await api('/api/devices/' + d.id, { method: 'PATCH', body: { active: !d.active } });
        toast(d.active ? 'Device retired' : 'Device restored', 'success');
        viewDevices(content);
      } catch (e) { toast(e.message, 'error'); }
    }));
  }

  /* ------------------------------------------------------------------ */
  /* 4. Compliance                                                       */
  /* ------------------------------------------------------------------ */

  async function viewCompliance(content) {
    const pid = await resolvePremises();
    if (!pid) { content.innerHTML = '<div class="v6-empty">Create a premises first.</div>'; return; }
    const picker = await premPicker();

    content.innerHTML = `
      <div class="v6-bar">${picker}
        <div class="v6-tabs" style="margin:0">
          <button data-ct="chain" class="${S.ctab === 'chain' ? 'on' : ''}">Audit chain</button>
          <button data-ct="fiscal" class="${S.ctab === 'fiscal' ? 'on' : ''}">Fiscal numbering</button>
          <button data-ct="pricing" class="${S.ctab === 'pricing' ? 'on' : ''}">Price rules</button>
          <button data-ct="outbox" class="${S.ctab === 'outbox' ? 'on' : ''}">Outbox</button>
        </div>
      </div>
      <div id="v6CompBody"><div class="v6-empty">Loading\u2026</div></div>`;

    wirePremPicker(() => viewCompliance(content));
    $$('[data-ct]').forEach((b) => b.addEventListener('click', () => {
      S.ctab = b.dataset.ct;
      viewCompliance(content);
    }));

    const host = $('#v6CompBody');
    if (S.ctab === 'fiscal') return renderFiscal(host, pid);
    if (S.ctab === 'pricing') return renderPricing(host, pid);
    if (S.ctab === 'outbox') return renderOutbox(host, pid);
    return renderChain(host, pid);
  }

  async function renderChain(host, pid) {
    const [v, summary] = await Promise.all([
      api('/api/compliance/audit-verify'),
      api(withPrem('/api/compliance/summary'))
    ]);
    const ok = v.ok;
    const sealed = v.sealed;

    host.innerHTML = `
      <div class="chain-head ${ok ? 'ok' : 'bad'}">
        <span class="chip ${ok ? 'ok' : 'bad'}">${ok ? 'chain intact' : 'chain broken'}</span>
        <span class="ch-seal">${v.chained} row(s) hashed</span>
        <span class="muted">${v.legacy ? v.legacy + ' legacy row(s) unchained \u00b7 ' : ''}sha256</span>
        <div class="v6-spacer" style="flex:1"></div>
        <button class="btn btn-ghost btn-sm" id="v6Verify">Verify again</button>
        ${isAdmin() ? '<button class="btn btn-ghost btn-sm" id="v6Seal">Seal checkpoint</button>' : ''}
      </div>

      ${v.first_break ? `<div class="panel" style="border-color:rgba(224,69,58,.5);margin-bottom:14px">
        <div class="panel-head"><h2>First break</h2></div>
        <div class="panel-body">
          <p class="v6-note" style="margin:0 0 8px">${esc(v.first_break.reason)}</p>
          <div class="hash">row #${esc(String(v.first_break.id))} \u00b7 ${esc(v.first_break.action || '')} \u00b7 ${esc(v.first_break.at || '')}</div>
        </div></div>` : ''}

      <div class="v6-split">
        <div class="panel">
          <div class="panel-head"><h2>Chain head</h2><span class="ph-sub">the last row written</span></div>
          <div class="panel-body">
            <div class="vt-label">Sequence</div>
            <div class="vt-value" style="font-size:20px">${v.head ? v.head.seq : '\u2014'}</div>
            <div class="vt-label" style="margin-top:12px">Hash</div>
            <div class="hash">${esc(v.head ? v.head.hash : '\u2014')}</div>
            <div class="vt-label" style="margin-top:12px">Written</div>
            <div class="muted">${esc(dt(v.head && v.head.at))}</div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>Seal</h2><span class="ph-sub">signed checkpoint</span></div>
          <div class="panel-body">
            ${sealed ? `
              <div class="vt-label">Sealed at sequence</div>
              <div class="vt-value" style="font-size:20px">${sealed.seq}</div>
              <div class="vt-label" style="margin-top:12px">By</div>
              <div class="muted">${esc(sealed.by_name || '\u2014')} \u00b7 ${esc(dt(sealed.at))}</div>
              <div class="vt-label" style="margin-top:12px">Seal still valid</div>
              <div><span class="chip ${v.seal_intact ? 'ok' : 'bad'}">${v.seal_intact ? 'yes' : 'no'}</span></div>
              ${sealed.note ? `<div class="vt-label" style="margin-top:12px">Note</div><div class="muted">${esc(sealed.note)}</div>` : ''}
            ` : '<div class="v6-empty">No checkpoint yet. Sealing writes a signed copy of the chain head you can hand to an auditor.</div>'}
          </div>
        </div>
      </div>

      <p class="v6-note" style="margin-top:14px"><strong>What this proves.</strong>
        Every audit row is hashed together with the hash of the row before it, starting from
        a fixed genesis value. Change one historical row and every hash after it stops
        matching \u2014 which is what <em>chain intact</em> above is checking, row by row.
        Open risk findings at this store: <strong>${summary.open_risk_findings || 0}</strong>.</p>`;

    $('#v6Verify').addEventListener('click', () => renderChain(host, pid));
    const seal = $('#v6Seal');
    if (seal) {
      seal.addEventListener('click', async () => {
        const note = prompt('Seal note (optional)', 'Month-end checkpoint');
        try {
          const r = await api('/api/compliance/seal', { method: 'POST', body: { note } });
          toast(`Sealed at sequence ${r.seq}`, 'success');
          renderChain(host, pid);
        } catch (e) { toast(e.message, 'error'); }
      });
    }
  }

  async function renderFiscal(host, pid) {
    const f = await api('/api/compliance/fiscal');
    const rows = (f.premises || []).map((p) => {
      if (!p.years.length) {
        return `<tr>
          <td class="strong">${esc(p.name)}</td><td class="muted mono">${esc(p.code)}</td>
          <td colspan="6" class="muted">No sales numbered yet.</td>
          <td><span class="chip ok">compliant</span></td></tr>`;
      }
      return p.years.map((y, i) => `<tr>
        ${i === 0 ? `<td class="strong" rowspan="${p.years.length}">${esc(p.name)}<div class="muted mono" style="font-size:11px">${esc(p.code)}</div></td>` : ''}
        <td>${esc(String(y.year))}</td>
        <td class="num">${y.issued}</td>
        <td class="num">${y.first == null ? '\u2014' : y.first}</td>
        <td class="num">${y.last == null ? '\u2014' : y.last}</td>
        <td class="num">${y.missing || 0}</td>
        <td class="num">${m2(y.value)}</td>
        <td><span class="chip ${y.gapless ? 'ok' : 'bad'}">${y.gapless ? 'gapless' : 'gap'}</span></td>
        ${i === 0 ? `<td rowspan="${p.years.length}"><span class="chip ${p.compliant ? 'ok' : 'bad'}">${p.compliant ? 'compliant' : 'attention'}</span></td>` : ''}
      </tr>`).join('');
    }).join('') || '<tr><td colspan="9" class="muted">Nothing to report.</td></tr>';

    host.innerHTML = `
      <p class="v6-note"><strong>Fiscal numbering.</strong> ${esc(f.note || '')}
        The number is allocated inside the same transaction that writes the sale, so a crash
        can never leave a gap and a reprint can never invent one.</p>
      <div class="panel">
        <div class="panel-head"><h2>Sequence by premises and fiscal year</h2>
          <span class="ph-sub">checked ${esc(dt(f.checked_at))}</span></div>
        <div class="panel-body tight v6-scroll">
          <table class="v6-table">
            <thead><tr>
              <th>Premises</th><th>Year</th><th class="num">Issued</th><th class="num">First</th>
              <th class="num">Last</th><th class="num">Missing</th><th class="num">Value</th>
              <th>Sequence</th><th>Status</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }

  async function renderPricing(host, pid) {
    const rules = await api('/api/price-rules');
    const rows = rules.map((r) => `<tr>
      <td class="strong">${esc(r.name)}<div class="muted" style="font-size:11px">${esc(r.kind)} \u00b7 ${esc(r.scope)}${r.item_name ? ' \u00b7 ' + esc(r.item_name) : ''}${r.category ? ' \u00b7 ' + esc(r.category) : ''}</div></td>
      <td class="muted">${(r.days || []).map(dayName).join(' ')}</td>
      <td class="muted mono">${esc(r.window || '')}</td>
      <td class="num strong">${r.adjust_kind === 'percent_off' ? '-' + pct(r.adjust_value, 0) : r.adjust_kind === 'amount_off' ? '-' + m2(r.adjust_value) : m2(r.adjust_value)}</td>
      <td class="num">${r.priority}</td>
      <td><span class="chip ${r.active ? 'ok' : ''}">${r.active ? 'active' : 'off'}</span></td>
      <td class="v6-actions">
        <button class="btn btn-ghost btn-sm" data-ptoggle="${r.id}">${r.active ? 'Disable' : 'Enable'}</button>
        <button class="btn btn-ghost btn-sm" data-pdel="${r.id}">Delete</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="7" class="muted">No price rules yet.</td></tr>';

    host.innerHTML = `
      <div class="v6-bar"><div class="v6-spacer"></div>
        <button class="btn btn-primary btn-sm" id="v6RuleNew">New price rule</button></div>
      <p class="v6-note"><strong>Dynamic pricing.</strong> Rules are resolved on the server
        against the business clock in the premises timezone, then applied to the basket before
        promotions. The saving is written onto the order, so the receipt and the P&amp;L agree
        with what the customer paid.</p>
      <div class="panel">
        <div class="panel-head"><h2>Price rules</h2>
          <span class="ph-sub">daypart, happy hour and member pricing</span></div>
        <div class="panel-body tight v6-scroll">
          <table class="v6-table">
            <thead><tr><th>Rule</th><th>Days</th><th>Window</th><th class="num">Adjust</th>
              <th class="num">Priority</th><th>State</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;

    $('#v6RuleNew').addEventListener('click', () => ruleForm(pid, () => renderPricing(host, pid)));
    $$('[data-ptoggle]', host).forEach((b) => b.addEventListener('click', async () => {
      const r = rules.find((x) => String(x.id) === String(b.dataset.ptoggle));
      try {
        await api('/api/price-rules/' + r.id, { method: 'PATCH', body: { active: !r.active } });
        renderPricing(host, pid);
      } catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-pdel]', host).forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Delete this price rule?')) return;
      try {
        await api('/api/price-rules/' + b.dataset.pdel, { method: 'DELETE' });
        toast('Rule deleted', 'success');
        renderPricing(host, pid);
      } catch (e) { toast(e.message, 'error'); }
    }));
  }

  function ruleForm(pid, done) {
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    openModal({
      title: 'New price rule',
      subtitle: 'Applied at the till when the business clock falls inside the window.',
      body: `
        <div class="field"><label>Name</label>
          <input class="input" id="prName" placeholder="e.g. Lunch special 12-2" /></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="field"><label>Adjustment</label>
            <select class="input" id="prKind">
              <option value="percent_off">Percent off</option>
              <option value="amount_off">Amount off</option>
              <option value="fixed">Fixed price</option>
            </select></div>
          <div class="field"><label>Value</label>
            <input class="input" id="prValue" type="number" min="0" step="0.5" value="10" /></div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="field"><label>From (minutes past midnight)</label>
            <input class="input" id="prStart" type="number" min="0" max="1439" value="720" /></div>
          <div class="field"><label>To</label>
            <input class="input" id="prEnd" type="number" min="0" max="1439" value="840" /></div>
        </div>
        <div class="field"><label>Days</label>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${days.map((d, i) => `<label class="chip" style="cursor:pointer">
              <input type="checkbox" class="prDay" value="${i}" checked style="margin-right:4px" />${d}</label>`).join('')}
          </div></div>
        <div class="field"><label>Scope</label>
          <select class="input" id="prScope">
            <option value="all">Whole basket</option>
            <option value="category">One category</option>
          </select></div>
        <div class="field"><label>Priority (higher wins)</label>
          <input class="input" id="prPrio" type="number" value="100" /></div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-primary" id="prSave">Create rule</button>`
    });

    $('#prSave').addEventListener('click', async () => {
      const mask = $$('.prDay').reduce((m, c) => (c.checked ? m | (1 << Number(c.value)) : m), 0);
      const body = {
        premises_id: pid,
        name: $('#prName').value.trim(),
        kind: 'daypart',
        scope: $('#prScope').value,
        days_mask: mask || 127,
        start_min: Number($('#prStart').value) || 0,
        end_min: Number($('#prEnd').value) || 1439,
        adjust_kind: $('#prKind').value,
        adjust_value: Number($('#prValue').value) || 0,
        priority: Number($('#prPrio').value) || 100
      };
      try {
        await api('/api/price-rules', { method: 'POST', body });
        closeModal();
        toast('Price rule created', 'success');
        done();
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  async function renderOutbox(host, pid) {
    const list = await api('/api/notifications');
    const rows = list.map((n) => `<tr>
      <td class="strong">${esc(n.subject || n.kind)}<div class="muted" style="font-size:11px">${esc(n.to_addr || '')}</div></td>
      <td><span class="chip">${esc(n.channel)}</span></td>
      <td class="muted">${esc(dt(n.at))}</td>
      <td class="num">${n.attempts}</td>
      <td><span class="chip ${n.status === 'sent' ? 'ok' : n.status === 'failed' ? 'bad' : ''}">${esc(n.status)}</span></td>
      <td class="v6-actions">
        ${n.status !== 'sent' ? `<button class="btn btn-ghost btn-sm" data-sent="${n.id}">Mark sent</button>` : ''}
        ${n.status === 'failed' ? `<button class="btn btn-ghost btn-sm" data-retry="${n.id}">Retry</button>` : ''}
      </td>
    </tr>`).join('') || '<tr><td colspan="6" class="muted">Outbox is empty.</td></tr>';

    host.innerHTML = `
      <div class="v6-bar"><div class="v6-spacer"></div>
        <button class="btn btn-primary btn-sm" id="v6Digest">Queue daily digest</button></div>
      <p class="v6-note"><strong>Outbox.</strong> Receipts and digests are queued in the
        database first and dispatched after. If the mail server is down the message survives
        a restart instead of vanishing, and every attempt is counted.</p>
      <div class="panel">
        <div class="panel-head"><h2>Messages</h2><span class="ph-sub">newest first</span></div>
        <div class="panel-body tight v6-scroll">
          <table class="v6-table">
            <thead><tr><th>Subject</th><th>Channel</th><th>Queued</th>
              <th class="num">Tries</th><th>Status</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;

    $('#v6Digest').addEventListener('click', async () => {
      try {
        await api('/api/notifications/digest', {
          method: 'POST', body: { premises_id: pid, channel: 'email', to: 'ops@example.com' }
        });
        toast('Digest queued', 'success');
        renderOutbox(host, pid);
      } catch (e) { toast(e.message, 'error'); }
    });
    $$('[data-sent]', host).forEach((b) => b.addEventListener('click', async () => {
      try { await api('/api/notifications/' + b.dataset.sent + '/sent', { method: 'POST' }); renderOutbox(host, pid); }
      catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-retry]', host).forEach((b) => b.addEventListener('click', async () => {
      try { await api('/api/notifications/' + b.dataset.retry + '/retry', { method: 'POST' }); renderOutbox(host, pid); }
      catch (e) { toast(e.message, 'error'); }
    }));
  }

  /* ------------------------------------------------------------------ */
  /* Router hook (chains on top of v5)                                   */
  /* ------------------------------------------------------------------ */

  const TITLES = {
    intelligence: ['Intelligence', 'Tomorrow\u2019s demand, store risk and the live floor'],
    recipes: ['Recipes & variance', 'Bill of materials, shrinkage and blind counts'],
    devices: ['Devices', 'Every till, board and back office that has checked in'],
    compliance: ['Compliance', 'Tamper-evident audit chain, fiscal numbering, pricing and outbox']
  };

  const previousRender = renderBackoffice;
  renderBackoffice = async function () {
    ensurePulse();
    startLive();
    const t = TITLES[state.view];
    if (!t) return previousRender();
    const content = $('#boContent');
    $('#boTitle').textContent = t[0];
    $('#boSubtitle').textContent = t[1];
    content.innerHTML = '<div class="v6-empty">Loading\u2026</div>';
    try {
      if (state.view === 'intelligence') await viewIntelligence(content);
      else if (state.view === 'recipes') await viewRecipes(content);
      else if (state.view === 'devices') await viewDevices(content);
      else await viewCompliance(content);
    } catch (e) {
      content.innerHTML = `<div class="v6-empty">${esc(e.message)}</div>`;
    }
  };

  /* Keep the pulse honest when the session ends. */
  if (typeof logout === 'function') {
    const prevLogout = logout;
    logout = async function () {
      stopLive();
      return prevLogout.apply(this, arguments);
    };
  }

  /* ------------------------------------------------------------------ */
  /* Small style helper: trend colours used by the tables                */
  /* ------------------------------------------------------------------ */

  const style = document.createElement('style');
  style.textContent = '.trend-up{color:#2fbf8f}.trend-down{color:#ff6a5e}';
  document.head.appendChild(style);
})();
