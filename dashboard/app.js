/* Token Radar dashboard: renders window.RADAR offline. No fetch, no network.
   Views: the ranked board (sortable, filterable), a per-protocol detail view,
   the methodology with its calibration table, and the calibration set.
   A URL hash can preset a state for a screenshot: #detail=<slug>,
   #watchlist=1, #category=<name>, #chain=<name>, #band=b|h|m|s, #sort=<key>. */
(function () {
  var D = window.RADAR;
  if (!D) { document.body.innerHTML = '<p style="padding:40px">No radar data loaded.</p>'; return; }
  var rows = D.rows, live = D.live, cal = D.calibration;

  function $(id) { return document.getElementById(id); }
  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function full(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function pct(v) {
    if (v === null || v === undefined) return '<span class="flat">—</span>';
    var c = v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
    return '<span class="' + c + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function mult(v) { return '×' + v.toFixed(4); }

  /* ---- header stats ---- */
  var top = rows[0], wl = rows.filter(function (r) { return r.watchlist; }).length;
  $('stats').innerHTML =
    '<div class="stat"><b>' + rows.length + '</b><span>Protocols ranked</span></div>' +
    '<div class="stat"><b>' + wl + '</b><span>Watchlist covered</span></div>' +
    '<div class="stat"><b>' + mult(cal.global_median) + '</b><span>Global median mcap/TVL</span></div>' +
    '<div class="stat"><b>' + money(top.implied_value_usd) + '</b><span>Top implied value</span></div>';
  $('foot').textContent = 'Snapshot ' + D.as_of + ' · ' + D.source +
    ' · model ' + D.model_version + ' · ' + cal.tokened_count + ' tokened protocols calibrated the model.';
  $('asof').textContent = D.as_of;

  /* ---- top-10 chart ---- */
  var maxImp = rows[0].implied_value_usd;
  $('topchart').innerHTML = '<h3>Top 10 by implied value</h3>' + rows.slice(0, 10).map(function (r) {
    var w = Math.max(2, Math.round(100 * Math.sqrt(r.implied_value_usd / maxImp)));
    return '<div class="trow"><span class="tl"><b>#' + r.rank + '</b> ' + esc(r.name) + '</span>' +
      '<span class="tbar"><i style="width:' + w + '%"></i></span>' +
      '<span class="tv">' + money(r.implied_value_usd) + '</span></div>';
  }).join('');

  /* ---- filter controls ---- */
  var cats = [], chains = [];
  rows.forEach(function (r) {
    if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  cats.sort(); chains.sort();
  cats.forEach(function (c) { $('f-cat').appendChild(new Option(c, c)); });
  chains.forEach(function (c) { $('f-chain').appendChild(new Option(c, c)); });

  var state = { q: '', cat: '', chain: '', band: '', watch: false, sort: 'rank' };
  var selected = null;

  function bandOk(r) {
    if (!state.band) return true;
    var t = r.tvl_usd;
    return state.band === 'b' ? t >= 1e9 : state.band === 'h' ? t >= 1e8 && t < 1e9
      : state.band === 'm' ? t >= 5e7 && t < 1e8 : t < 5e7;
  }
  function filtered() {
    var list = rows.filter(function (r) {
      if (state.watch && !r.watchlist) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (!bandOk(r)) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      }
      return true;
    });
    var k = state.sort;
    list.sort(function (a, b) {
      if (k === 'tvl') return b.tvl_usd - a.tvl_usd;
      if (k === 'chg') return (b.change_7d === null ? -1e9 : b.change_7d) - (a.change_7d === null ? -1e9 : a.change_7d);
      if (k === 'age') return (b.age_days === null ? -1 : b.age_days) - (a.age_days === null ? -1 : a.age_days);
      return a.rank - b.rank;
    });
    return list;
  }

  function renderRows() {
    var list = filtered();
    var maxImp = rows[0].implied_value_usd;
    $('count').textContent = list.length + ' of ' + rows.length + ' protocols shown' +
      (state.watch ? ' · watchlist only' : '') + ' · sorted by ' +
      ({ rank: 'implied value', tvl: 'TVL', chg: '7-day change', age: 'tokenless age' })[state.sort];
    $('rows').innerHTML = list.map(function (r) {
      var w = Math.max(2, Math.round(100 * Math.sqrt(r.implied_value_usd / maxImp)));
      return '<tr data-slug="' + esc(r.slug) + '"' + (selected === r.slug ? ' class="sel"' : '') + '>' +
        '<td class="r">' + r.rank + '</td>' +
        '<td><span class="nm">' + esc(r.name) + '</span>' + (r.watchlist ? '<span class="wl">WATCHLIST</span>' : '') + '</td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + r.chains.slice(0, 2).map(function (c) { return '<span class="tag">' + esc(c) + '</span>'; }).join(' ') +
        (r.chains.length > 2 ? ' <span class="flat">+' + (r.chains.length - 2) + '</span>' : '') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b><br><span class="bar"><i style="width:' + w + '%"></i></span></td>' +
        '<td><span class="conf ' + r.confidence + '">' + r.confidence.toUpperCase() + '</span></td></tr>';
    }).join('');
  }

  function showDetail(slug) {
    var r = null;
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === slug) { r = rows[i]; break; }
    var box = $('detail');
    if (!r) { box.hidden = true; selected = null; renderRows(); return; }
    selected = slug;
    var m = r.model;
    var fbar = function (label, frac, text) {
      var w = Math.max(2, Math.min(100, Math.round(100 * frac)));
      return '<div class="frow"><span class="fl">' + label + '</span><span class="tbar"><i style="width:' + w + '%"></i></span><span class="fv">' + text + '</span></div>';
    };
    var fbars = '<div class="fbars">' +
      fbar('Category multiple', Math.min(m.multiple / (cal.global_median * 3), 1), mult(m.multiple)) +
      fbar('Momentum', (m.momentum - 0.7) / 0.7, mult(m.momentum)) +
      fbar('Maturity', (m.maturity - 0.85) / 0.3, mult(m.maturity)) +
      fbar('Reach', (m.reach - 1) / 0.1, mult(m.reach)) +
      '</div>';
    var steps = r.farm_steps.map(function (s) {
      var cut = s.indexOf(' Cost: ');
      var action = cut > 0 ? s.slice(0, cut) : s, tail = cut > 0 ? s.slice(cut) : '';
      return '<li>' + esc(action) + '<b>' + esc(tail) + '</b></li>';
    }).join('');
    var maxImp = rows[0].implied_value_usd;
    var medImp = rows[Math.floor(rows.length / 2)].implied_value_usd;
    var crow = function (label, val, bold) {
      var w = Math.max(2, Math.round(100 * Math.sqrt(val / maxImp)));
      return '<div class="crow"><span class="cl">' + label + '</span><span class="tbar"><i style="width:' + w + '%"></i></span><span class="cv">' + (bold ? '<b>' + money(val) + '</b>' : money(val)) + '</span></div>';
    };
    var catRow = null;
    for (var ci = 0; ci < cal.rows.length; ci++) if (cal.rows[ci].category === (r.category || '(no category)')) catRow = cal.rows[ci];
    var catNote = catRow
      ? ' Its category, ' + esc(r.category || 'uncategorised') + ', calibrates at a median multiple of ' + mult(catRow.median) + ' from ' + catRow.peers + ' tokened peer' + (catRow.peers === 1 ? '' : 's') + (catRow.used === 'global' ? ' — too few to trust, so the global median ' + mult(cal.global_median) + ' was used instead' : '') + '.'
      : '';
    box.innerHTML =
      '<h2>' + esc(r.name) + (r.watchlist ? ' <span class="wl">WATCHLIST</span>' : '') + '</h2>' +
      '<p class="meta">Rank #' + r.rank + ' · ' + esc(r.slug) + ' · ' + esc(r.category || 'uncategorised') +
      ' · ' + esc(r.chains.join(', ')) + ' · confidence ' + r.confidence.toLowerCase() + '</p>' +
      '<div class="context"><h3>Implied value in context</h3>' +
      crow('This protocol', r.implied_value_usd, true) +
      crow('Board median', medImp, false) +
      crow('Top of the board', maxImp, false) +
      '<p class="hint" style="margin:8px 0 0">' + esc(r.name) + ' is ranked #' + r.rank + ' of ' + rows.length + '.' + catNote + '</p></div>' +
      '<div class="grid">' +
      '<div class="cell"><b>' + money(r.tvl_usd) + '</b><span>Total value locked</span></div>' +
      '<div class="cell"><b>' + (r.change_7d === null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + '</b><span>TVL change, 7 days</span></div>' +
      '<div class="cell"><b>' + (r.listed_at || '—') + '</b><span>Tracked since</span></div>' +
      '<div class="cell"><b>' + (r.age_days === null ? '—' : r.age_days + ' days') + '</b><span>Tokenless track record</span></div>' +
      '<div class="cell"><b>' + money(r.implied_value_usd) + '</b><span>Implied value</span></div>' +
      '</div>' +
      '<h3>How the model priced it</h3><table><tbody>' +
      '<tr><td>Base value — TVL × category multiple</td><td>' + full(m.base_value) + '</td></tr>' +
      '<tr><td>Multiple — ' + (m.multiple_source === 'category' ? esc(r.category || '') + ' median, ' + m.peers + ' tokened peers' : 'global median, too few tokened peers in this category') + '</td><td>' + mult(m.multiple) + '</td></tr>' +
      '<tr><td>Momentum — 7-day TVL change ' + (r.change_7d === null ? 'unreported' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + ', clamped ×0.70–×1.40</td><td>' + mult(m.momentum) + '</td></tr>' +
      '<tr><td>Maturity — ' + (m.age_days === null ? 'listing date unknown' : m.age_days + ' days tokenless') + ', up to ×1.15</td><td>' + mult(m.maturity) + '</td></tr>' +
      '<tr><td>Reach — ' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ', ×1.02 each up to ×1.10</td><td>' + mult(m.reach) + '</td></tr>' +
      '<tr><td><b>Implied value</b></td><td><b>' + full(r.implied_value_usd) + '</b></td></tr>' +
      '</tbody></table>' + fbars +
      '<h3>Farm plan — what to do, what it costs, how long it takes</h3><ol>' + steps + '</ol>';
    box.hidden = false;
    renderRows();
    box.scrollIntoView({ block: 'nearest' });
  }

  /* ---- calibration + live tables ---- */
  $('cal').querySelector('tbody').innerHTML = cal.rows.map(function (c) {
    return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.peers + '</td><td class="num">' +
      mult(c.median) + '</td><td class="num">' + mult(c.q1) + '</td><td class="num">' + mult(c.q3) +
      '</td><td>' + (c.used === 'category' ? 'Category median' : 'Global median ' + mult(cal.global_median)) + '</td></tr>';
  }).join('');
  $('live').querySelector('tbody').innerHTML = live.map(function (p) {
    return '<tr><td><span class="nm">' + esc(p.name) + '</span><br><span class="sl">' + esc(p.slug) + '</span></td>' +
      '<td>' + esc(p.category || '—') + '</td><td>' + p.chains.slice(0, 2).map(function (c) { return '<span class="tag">' + esc(c) + '</span>'; }).join(' ') + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td><td class="num">' + money(p.mcap_usd) + '</td>' +
      '<td class="num">' + mult(p.mcap_tvl) + '</td><td class="num">' + pct(p.change_7d) + '</td></tr>';
  }).join('');

  /* ---- events ---- */
  $('q').addEventListener('input', function (e) { state.q = e.target.value; renderRows(); });
  $('f-cat').addEventListener('change', function (e) { state.cat = e.target.value; renderRows(); });
  $('f-chain').addEventListener('change', function (e) { state.chain = e.target.value; renderRows(); });
  $('f-band').addEventListener('change', function (e) { state.band = e.target.value; renderRows(); });
  $('f-watch').addEventListener('change', function (e) { state.watch = e.target.checked; renderRows(); });
  $('f-sort').addEventListener('change', function (e) { state.sort = e.target.value; renderRows(); });
  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) showDetail(tr.getAttribute('data-slug'));
  });
  document.querySelectorAll('#board thead th[data-k]').forEach(function (th) {
    th.addEventListener('click', function () {
      var map = { rank: 'rank', tvl: 'tvl', chg: 'chg' };
      if (map[th.getAttribute('data-k')]) { state.sort = map[th.getAttribute('data-k')]; $('f-sort').value = state.sort; renderRows(); }
    });
  });
  document.querySelectorAll('.views button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.views button').forEach(function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      var v = b.getAttribute('data-view');
      $('view-board').hidden = v !== 'board';
      $('view-method').hidden = v !== 'method';
      $('view-calibration').hidden = v !== 'calibration';
    });
  });

  /* ---- hash presets (for screenshots) ---- */
  var hash = {};
  location.hash.slice(1).split('&').forEach(function (pair) {
    var kv = pair.split('=');
    if (kv[0]) hash[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
  });
  if (hash.view) {
    var btn = document.querySelector('.views button[data-view="' + hash.view + '"]');
    if (btn) btn.click();
  }
  if (hash.category) { state.cat = hash.category; $('f-cat').value = hash.category; }
  if (hash.chain) { state.chain = hash.chain; $('f-chain').value = hash.chain; }
  if (hash.band) { state.band = hash.band; $('f-band').value = hash.band; }
  if (hash.sort) { state.sort = hash.sort; $('f-sort').value = hash.sort; }
  if (hash.watchlist === '1') { state.watch = true; $('f-watch').checked = true; }
  if (hash.q) { state.q = hash.q; $('q').value = hash.q; }
  renderRows();
  if (hash.detail) showDetail(hash.detail);
})();
