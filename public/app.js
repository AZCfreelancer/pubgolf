'use strict';
/* Pub Golf: one-page app. Screens: join, map, challenge, log, score. */
(() => {
  const $app = document.getElementById('app');
  const LS = window.localStorage;
  const S = {
    course: null, scores: {}, pair: LS.getItem('pg_pair'), code: LS.getItem('pg_code'),
    screen: 'join', sel: 0, hole: 1, draft: null, joinPick: null,
    pending: JSON.parse(LS.getItem('pg_pending') || '[]'), busy: false, saving: false,
    mine: JSON.parse(LS.getItem('pg_mine') || '{}'), // this phone's own saves, in case the server lags
  };

  // Event code arrives in the QR link (?k=CODE). Keep it, then tidy the URL.
  const params = new URLSearchParams(location.search);
  if (params.get('k')) {
    S.code = params.get('k');
    LS.setItem('pg_code', S.code);
    history.replaceState(null, '', location.pathname);
  }
  document.addEventListener('touchstart', () => {}, { passive: true }); // lets :active work on iOS

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const H = () => S.course.holes;
  const pairOf = (id) => S.course.pairs.find((p) => p.id === id);
  const pairName = (p) => p.players.join(' & ') + (p.nick ? ` (${p.nick})` : '');
  const chip = (p, sz = 14) => p.color ? `<i class="chip" style="width:${sz}px;height:${sz}px;background:${esc(p.color)}" aria-hidden="true"></i>` : '';
  const rec = (pid, n) => (S.scores[pid] && S.scores[pid].holes[String(n)]) || null;
  const fmt = (d) => (d === 0 ? 'E' : d > 0 ? '+' + d : String(d));
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dirUrl = (h) => {
    const dest = h.lat ? `${h.lat},${h.lng}` : (h.address && !/tbc/i.test(h.address) ? encodeURIComponent(`${h.bar}, ${h.address}, Tel Aviv`) : null);
    return dest ? `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=walking` : null;
  };
  const dirBtn = (h, style = '') => { const u = dirUrl(h); return u ? `<a class="ghost" style="${style}" href="${u}" target="_blank" rel="noopener">DIRECTIONS</a>` : `<span class="ghost" style="${style};opacity:.5">NO PIN YET</span>`; };

  function stats(pid) {
    let thru = 0, strokes = 0, par = 0;
    H().forEach((h) => { const r = rec(pid, h.n); if (r) { thru++; strokes += r.total; par += h.par * 2; } });
    return { thru, strokes, par, diff: strokes - par };
  }
  function currentHole(pid) {
    const h = H().find((x) => !rec(pid, x.n));
    return h ? h.n : null;
  }
  function playerStrokes(p, hole) {
    const pen = S.course.penalties;
    return (p.gimme ? hole.par + pen.gimme : p.one ? 1 : p.sips) + (p.spill ? pen.spill : 0) + (p.loo ? pen.loo : 0) + (p.munt ? pen.munt : 0) + p.challenge * hole.challenge.step;
  }
  const logged = (p) => p.gimme || p.one || p.sips > 0;

  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------- data ----------
  // fetch that gives up after a few seconds, so a bar with one bar of signal can't hang the app
  function fetchT(url, opts = {}, ms = 8000) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
    return fetch(url, { ...opts, signal: ac.signal }).finally(() => clearTimeout(t));
  }
  function useState(d) {
    S.course = d.course;
    S.scores = d.scores || {};
    S.needsCode = d.needsCode !== false;
    applyMine();
    applyPending();
  }
  async function load() {
    try {
      const r = await fetchT('/api/state', { cache: 'no-store' });
      if (!r.ok) throw new Error('bad status');
      const d = await r.json();
      useState(d);
      LS.setItem('pg_state', JSON.stringify(d));
      return true;
    } catch (e) { return false; }
  }
  function applyMine() { // keep our own latest saves if the server copy is missing or older
    Object.entries(S.mine).forEach(([pid, holes]) => {
      S.scores[pid] = S.scores[pid] || { holes: {} };
      Object.entries(holes).forEach(([n, r]) => {
        const sv = S.scores[pid].holes[n];
        // The server can lag for about a minute. A save older than that which the server no longer has was wiped on purpose.
        if (!sv && Date.now() - Date.parse(r.at) > 5 * 60 * 1000) { delete holes[n]; LS.setItem('pg_mine', JSON.stringify(S.mine)); return; }
        if (!sv || String(sv.at) < String(r.at)) S.scores[pid].holes[n] = r;
      });
    });
  }
  function remember(pid, n, r) {
    (S.mine[pid] = S.mine[pid] || {})[String(n)] = r;
    LS.setItem('pg_mine', JSON.stringify(S.mine));
  }
  function keepDraft() {
    if (S.draft) LS.setItem('pg_draft', JSON.stringify({ pair: S.pair, draft: S.draft }));
    else LS.removeItem('pg_draft');
  }
  function applyPending() { // show unsynced saves locally
    S.pending.forEach((p) => {
      S.scores[p.pair] = S.scores[p.pair] || { holes: {} };
      S.scores[p.pair].holes[String(p.hole)] = p.local;
    });
  }
  async function postScore(item) {
    const r = await fetchT('/api/score', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-event-code': S.code || '' },
      body: JSON.stringify({ pair: item.pair, hole: item.hole, players: item.players, note: item.note }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || 'Save failed'); e.status = r.status; throw e; }
    return d.record;
  }
  async function flush() {
    if (!S.pending.length) return;
    const left = [];
    for (const item of S.pending) {
      try { remember(item.pair, item.hole, await postScore(item)); } catch (e) { if (!e.status || e.status === 401) left.push(item); }
    }
    S.pending = left; LS.setItem('pg_pending', JSON.stringify(left));
  }
  async function poll() {
    if (document.hidden || S.busy || S.saving) return;
    await flush();
    if (await load() && (S.screen === 'map' || S.screen === 'score')) render();
  }

  // ---------- transition ----------
  const navLines = ['BACK TO THE\nCOURSE!', "LET'S SEE THE\nDAMAGE.", 'HYDRATE BETWEEN\nHOLES!', 'FORE!'];
  function go(screen, line) {
    const swap = () => { S.screen = screen; render(); window.scrollTo(0, 0); };
    if (reduced) return swap();
    const c = document.getElementById('curtain');
    document.getElementById('bubble').textContent = line || navLines[Math.floor(Math.random() * navLines.length)];
    c.classList.remove('run'); void c.offsetWidth; c.classList.add('run');
    setTimeout(swap, 450);
    setTimeout(() => c.classList.remove('run'), 1250);
  }

  // ---------- pieces ----------
  const nav = (on) => `<nav class="nav">
    <button data-act="nav" data-to="map" class="${on === 'map' ? 'on' : ''}">MAP</button>
    <button data-act="nav" data-to="score" class="${on === 'score' ? 'on' : ''}">SCORE</button>
    <button data-act="nav" data-to="log" class="${on === 'log' ? 'on' : ''}">LOG</button></nav>`;

  const glass = (drink, w, h) => {
    const s = {
      Pint: '<rect x="1" y="0" width="8" height="3" fill="#fff"/><rect x="1" y="3" width="8" height="10" fill="#F5A623"/><rect x="2" y="4" width="1" height="5" fill="#FFD27A"/><rect x="0" y="0" width="1" height="14" fill="#2B1B0E"/><rect x="9" y="0" width="1" height="14" fill="#2B1B0E"/><rect x="0" y="13" width="10" height="1" fill="#2B1B0E"/>',
      Wine: '<rect x="1" y="1" width="8" height="1" fill="#2B1B0E"/><rect x="1" y="2" width="8" height="5" fill="#8E1F3A"/><rect x="2" y="7" width="6" height="1" fill="#2B1B0E"/><rect x="4" y="8" width="2" height="4" fill="#2B1B0E"/><rect x="2" y="12" width="6" height="1" fill="#2B1B0E"/>',
      Shot: '<rect x="1" y="5" width="8" height="1" fill="#2B1B0E"/><rect x="2" y="6" width="6" height="6" fill="#E8C27A"/><rect x="3" y="7" width="1" height="3" fill="#FFF4D6"/><rect x="1" y="5" width="1" height="8" fill="#2B1B0E"/><rect x="8" y="5" width="1" height="8" fill="#2B1B0E"/><rect x="1" y="12" width="8" height="2" fill="#2B1B0E"/>',
      Guinness: '<rect x="1" y="0" width="8" height="3" fill="#F3E3C3"/><rect x="1" y="3" width="8" height="10" fill="#1A0F0A"/><rect x="2" y="4" width="1" height="5" fill="#4A2A1A"/><rect x="0" y="0" width="1" height="14" fill="#2B1B0E"/><rect x="9" y="0" width="1" height="14" fill="#2B1B0E"/><rect x="0" y="13" width="10" height="1" fill="#2B1B0E"/>',
      Punch: '<rect x="0" y="4" width="10" height="1" fill="#2B1B0E"/><rect x="1" y="5" width="8" height="7" fill="#E2582B"/><rect x="2" y="6" width="2" height="2" fill="#F5B82E"/><rect x="5" y="8" width="2" height="2" fill="#F5B82E"/><rect x="0" y="5" width="1" height="8" fill="#2B1B0E"/><rect x="9" y="5" width="1" height="8" fill="#2B1B0E"/><rect x="0" y="12" width="10" height="1" fill="#2B1B0E"/><rect x="6" y="0" width="1" height="6" fill="#3E9B4F"/>',
      Cocktail: '<rect x="0" y="2" width="10" height="1" fill="#2B1B0E"/><rect x="1" y="3" width="8" height="1" fill="#E85D8A"/><rect x="2" y="4" width="6" height="1" fill="#E85D8A"/><rect x="3" y="5" width="4" height="1" fill="#E85D8A"/><rect x="4" y="6" width="2" height="6" fill="#2B1B0E"/><rect x="2" y="12" width="6" height="1" fill="#2B1B0E"/><rect x="7" y="0" width="2" height="2" fill="#3E9B4F"/>',
    }[drink] || '';
    return `<svg viewBox="0 0 10 14" width="${w}" height="${h}" shape-rendering="crispEdges" aria-hidden="true" style="flex:none">${s}</svg>`;
  };

  // Map layout: nine nodes on a winding path (not real geography; Directions opens real maps).
  const NODES = [[50, 470], [190, 470], [330, 470], [330, 360], [190, 360], [50, 360], [50, 240], [190, 240], [330, 120]];
  const ROUTE = [[50, 470], [190, 470], [330, 470], [330, 360], [190, 360], [50, 360], [50, 240], [190, 240], [330, 240], [330, 120]];
  const ROUTE_IDX = [0, 1, 2, 3, 4, 5, 6, 7, 9];
  const TREES = [[104, 398], [250, 398], [100, 286], [252, 286], [110, 164], [240, 160], [190, 50], [226, 70], [160, 86], [355, 300], [6, 404], [270, 110]];

  function mapSvg(cur) {
    const pts = (a) => a.map((p) => p.join(',')).join(' ');
    const doneTo = cur === null ? ROUTE.length : ROUTE_IDX[cur - 1] + 1;
    let s = `<svg viewBox="0 0 390 520" shape-rendering="crispEdges" role="img" aria-label="Course map">
      <defs><g id="tr"><rect x="9" y="22" width="6" height="10" fill="#6B3E1E"/><rect x="0" y="6" width="24" height="18" fill="#1F6B33"/><rect x="5" y="0" width="14" height="6" fill="#1F6B33"/><rect x="4" y="9" width="5" height="5" fill="#2E8B45"/></g></defs>
      <rect width="390" height="520" fill="#3E9B4F"/>
      <rect x="16" y="38" width="128" height="74" fill="#2F7FC1"/><rect x="24" y="30" width="112" height="90" fill="#2F7FC1"/><rect x="40" y="54" width="24" height="4" fill="#8FD3FF"/><rect x="90" y="80" width="20" height="4" fill="#8FD3FF"/>
      <polyline points="${pts(ROUTE)}" fill="none" stroke="#E8C27A" stroke-width="20"/>
      ${doneTo > 1 ? `<polyline points="${pts(ROUTE.slice(0, doneTo))}" fill="none" stroke="#C9963F" stroke-width="20"/>` : ''}
      <polyline points="${pts(ROUTE)}" fill="none" stroke="#2B1B0E" stroke-opacity=".25" stroke-width="2" stroke-dasharray="6 6"/>
      ${TREES.map(([x, y]) => `<use href="#tr" x="${x}" y="${y}"/>`).join('')}
      <rect x="8" y="486" width="36" height="20" fill="#FFF4D6"/><rect x="24" y="506" width="4" height="14" fill="#6B3E1E"/>
      <text x="26" y="500" text-anchor="middle" fill="#2B1B0E" font-family="'Press Start 2P'" font-size="6">START</text>
      <rect x="340" y="56" width="3" height="50" fill="#2B1B0E"/><rect x="343" y="56" width="22" height="14" fill="#D9412B"/>`;
    H().forEach((h, i) => {
      const [x, y] = NODES[i];
      const done = !!rec(S.pair, h.n), isCur = h.n === cur;
      const sz = isCur ? 34 : 30, fill = isCur ? '#D9412B' : done ? '#F5B82E' : '#FFF4D6';
      s += `<rect x="${x - sz / 2}" y="${y - sz / 2}" width="${sz}" height="${sz}" fill="${fill}" stroke="#2B1B0E" stroke-width="3"/>
        <text x="${x}" y="${y + 6}" text-anchor="middle" fill="${isCur ? '#fff' : '#2B1B0E'}" font-family="'Press Start 2P'" font-size="11">${h.n}</text>`;
      if (done) s += `<rect x="${x - 6}" y="${y - 34}" width="2" height="18" fill="#2B1B0E"/><rect x="${x - 4}" y="${y - 34}" width="10" height="7" fill="#D9412B"/>`;
      if (isCur) s += `<g transform="translate(${x - 330} ${y - 360})"><g class="hop"><rect x="318" y="306" width="24" height="8" fill="#fff" stroke="#2B1B0E" stroke-width="2"/><rect x="320" y="314" width="20" height="22" fill="#F5A623" stroke="#2B1B0E" stroke-width="2"/><rect x="340" y="318" width="6" height="12" fill="none" stroke="#2B1B0E" stroke-width="2"/><rect x="325" y="320" width="3" height="3" fill="#2B1B0E"/><rect x="332" y="320" width="3" height="3" fill="#2B1B0E"/><rect x="323" y="336" width="4" height="4" fill="#2B1B0E"/><rect x="333" y="336" width="4" height="4" fill="#2B1B0E"/></g></g>`;
    });
    return s + '</svg>';
  }

  // ---------- screens ----------
  function viewJoin() {
    const pick = S.joinPick;
    return `<svg viewBox="0 0 390 230" width="100%" shape-rendering="crispEdges" aria-hidden="true" style="display:block">
      <rect width="390" height="230" fill="#7CC8F2"/><g fill="#fff"><rect x="30" y="34" width="60" height="12"/><rect x="44" y="26" width="30" height="8"/><rect x="250" y="20" width="72" height="12"/><rect x="266" y="12" width="36" height="8"/></g>
      <rect x="0" y="160" width="390" height="70" fill="#3E9B4F"/><rect x="-10" y="138" width="130" height="22" fill="#2E7D3C"/><rect x="12" y="124" width="84" height="14" fill="#2E7D3C"/><rect x="290" y="140" width="110" height="20" fill="#2E7D3C"/><rect x="310" y="128" width="70" height="12" fill="#2E7D3C"/>
      <rect x="172" y="190" width="46" height="40" fill="#E8C27A"/><rect x="140" y="110" width="110" height="80" fill="#A0642F"/><rect x="132" y="98" width="126" height="12" fill="#B83224"/><rect x="144" y="88" width="102" height="10" fill="#B83224"/><rect x="158" y="80" width="74" height="8" fill="#B83224"/>
      <rect x="160" y="118" width="70" height="20" fill="#2B1B0E"/><text x="195" y="133" text-anchor="middle" fill="#F5B82E" font-family="'Press Start 2P'" font-size="10">PUB</text>
      <rect x="150" y="150" width="22" height="18" fill="#F5D76E"/><rect x="218" y="150" width="22" height="18" fill="#F5D76E"/><rect x="184" y="150" width="22" height="40" fill="#2B1B0E"/>
      <rect x="300" y="96" width="4" height="94" fill="#2B1B0E"/><rect x="304" y="96" width="30" height="18" fill="#D9412B"/><rect x="290" y="188" width="26" height="6" fill="#1E4D27"/>
      <rect x="66" y="172" width="8" height="20" fill="#6B3E1E"/><rect x="52" y="146" width="36" height="28" fill="#1F6B33"/><rect x="58" y="138" width="24" height="8" fill="#1F6B33"/></svg>
    <div class="panel px" style="margin:-24px 16px 24px;position:relative">
      <div style="display:flex;flex-direction:column;gap:12px"><h1 class="h1">PUB GOLF</h1><p class="body">${esc(S.course.title)} · 9 holes</p></div>
      <span class="lbl">TAP YOUR PAIR</span>
      <div class="grid2">${S.course.pairs.map((p, i) => `<button class="pair ${pick === p.id ? 'on' : ''}" data-act="pick" data-id="${p.id}" aria-pressed="${pick === p.id}"><b>${chip(p, 12)}${p.team ? esc(p.team.toUpperCase()) + ' TEAM' : 'PAIR ' + (i + 1)}</b><span>${esc(pairName(p))}</span></button>`).join('')}</div>
      <button class="cta ${pick ? '' : 'off'}" data-act="teeoff" ${pick ? '' : 'disabled'}>TEE OFF ▶</button>
      <p class="body muted" style="text-align:center;font-size:18px">One phone per pair logs both of you. No typing, no password.</p>
      ${S.code || !S.needsCode ? '' : '<p class="body" style="text-align:center;font-size:18px;color:#8A2518">Heads up: open the app from the QR code, or scores won\'t save.</p>'}
    </div>`;
  }

  function viewMap() {
    const p = pairOf(S.pair), st = stats(S.pair), cur = currentHole(S.pair);
    const h = H()[S.sel], done = rec(S.pair, h.n);
    const status = done ? `Done · ${done.total} strokes` : h.n === cur ? 'You are here' : 'Coming up';
    let cta;
    if (h.n === cur) cta = `<button class="cta" style="flex:1.3" data-act="start" data-n="${h.n}">START HOLE ▶</button>`;
    else if (done) cta = `<button class="cta" style="flex:1.3" data-act="edit" data-n="${h.n}">EDIT SCORE</button>`;
    else cta = `<button class="cta gold" style="flex:1.3" data-act="peek" data-n="${h.n}">CHALLENGE</button>`;
    return `<header class="bar"><span class="t">${cur ? `HOLE ${cur}/9` : 'FINISHED!'}</span><span style="font-size:22px;display:flex;align-items:center;gap:8px">${chip(p)}${esc(pairName(p))}</span><span class="badge">${st.thru ? fmt(st.diff) : 'E'}</span></header>
      <div class="map">${mapSvg(cur)}<span class="hint">TAP A HOLE</span>
        ${H().map((x, i) => `<button class="hit ${i === S.sel ? 'sel' : ''}" style="left:${NODES[i][0] / 3.9}%;top:${NODES[i][1] / 5.2}%" data-act="sel" data-i="${i}" aria-label="Hole ${x.n}, ${esc(x.bar)}"></button>`).join('')}
      </div>
      <section class="sheet px">
        <div class="row"><h2 class="h2">HOLE ${h.n} · ${esc((h.station || h.bar).toUpperCase())}</h2><span class="par">PAR ${h.par}</span></div>
        <p class="body">${esc(h.bar)} · ${esc(h.address)} · ${esc(h.drink)}<br>${status} · challenge: ${esc(h.challenge.name.toLowerCase())}</p>
        <div style="display:flex;gap:10px;margin-top:4px">${dirBtn(h)}${cta}</div>
      </section>
      <div style="flex:1"></div>${nav('map')}`;
  }

  function viewChallenge() {
    const h = H()[S.hole - 1], cur = currentHole(S.pair), here = h.n === cur;
    return `<header class="bar"><button class="linkbtn" data-act="nav" data-to="map">◀ MAP</button><span class="t">HOLE ${h.n}/9</span><span class="badge">PAR ${h.par}</span></header>
      <main class="main">
        <section class="panel px" style="flex-direction:row;align-items:center;gap:16px">${glass(h.drink, 70, 98)}
          <div style="display:flex;flex-direction:column;gap:10px"><span class="lbl muted" style="font-size:9px">${here ? "YOU'VE REACHED" : 'COMING UP'} · ${esc(h.address.toUpperCase())}</span>
          <h1 class="h2" style="font-size:17px">${esc((h.station || h.bar).toUpperCase())}</h1><p class="body" style="font-size:22px">${esc(h.bar)}</p><p class="body" style="font-size:24px">Order: ${h.drink === 'Wine' ? 'a glass of wine' : h.drink === 'Guinness' ? 'a Guinness' : 'a ' + esc(h.drink.toLowerCase())}</p><p class="body muted">Par ${h.par}</p></div></section>
        <section style="background:var(--red);color:#fff;padding:16px;border:4px solid var(--ink);box-shadow:0 8px 0 var(--red-d);display:flex;flex-direction:column;gap:10px;margin-bottom:8px">
          <span class="lbl" style="color:var(--gold)">HOLE ${h.n} CHALLENGE</span><h2 class="pf" style="font-size:20px;line-height:1.3">${esc(h.challenge.name.toUpperCase())}</h2>
          <p class="body" style="font-size:24px">${esc(h.challenge.rule)}</p><p class="body" style="color:#FFE08A">Fail: ${esc(h.challenge.fail)}. The other pairs are the referees.</p></section>
        <div style="flex:1"></div>
        ${here ? `<button class="cta gold" data-act="ready">I'M READY ▶</button>` : `<button class="cta gold" data-act="nav" data-to="map">BACK TO MAP</button>`}
        ${dirBtn(h, 'flex:none;margin-top:6px')}
      </main>`;
  }

  function newDraft(n) {
    const r = rec(S.pair, n);
    const blank = () => ({ sips: 0, one: false, gimme: false, spill: false, loo: false, munt: false, challenge: 0 });
    return { n, who: 0, players: r ? r.players.map((p) => ({ ...p })) : [blank(), blank()], note: r ? r.note || '' : '' };
  }

  function viewLog() {
    const d = S.draft, h = H()[d.n - 1], p = pairOf(S.pair), w = d.who, pl = d.players[w];
    const strokes = playerStrokes(pl, h), diff = strokes - h.par;
    const show = (i) => (logged(d.players[i]) ? playerStrokes(d.players[i], h) : '–');
    const both = logged(d.players[0]) && logged(d.players[1]);
    const total = both ? playerStrokes(d.players[0], h) + playerStrokes(d.players[1], h) : 0;
    const pen = S.course.penalties;
    const pens = [['spill', 'Spill', pen.spill], ['loo', 'Loo', pen.loo], ['munt', 'Munt', pen.munt]];
    const mi = logged(pl) ? 1 - w : w; // whose sips still need logging
    return `<header class="bar"><button class="linkbtn" data-act="nav" data-to="map">◀ MAP</button><span style="font-size:22px">Hole ${h.n} · ${esc(h.bar)}</span><span class="badge">PAR ${h.par}</span></header>
      <main class="main">
        <div class="grid2" role="group" aria-label="Whose sips you are logging">${p.players.map((nm, i) => `<button class="tab ${w === i ? 'on' : ''}" data-act="who" data-i="${i}" aria-pressed="${w === i}">${esc(nm.toUpperCase())} · ${show(i)}</button>`).join('')}</div>
        <button class="strip" data-act="peekcur"><b>CHALLENGE</b><span>${esc(h.challenge.name)}! ${esc(h.challenge.fail)}</span></button>
        <button class="tap" data-act="sip" aria-label="Add a sip for ${esc(p.players[w])}">
          <span class="lbl muted">TAP FOR EACH OF ${esc(p.players[w].toUpperCase())}'S SIPS</span>
          <span class="big">${pl.gimme ? h.par + pen.gimme : pl.one ? 1 : pl.sips}</span><span class="pf" style="font-size:12px">${pl.gimme ? 'GIMME · PAR +' + pen.gimme : (pl.one ? 1 : pl.sips) === 1 ? 'SIP' : 'SIPS'}</span>
          <span class="diff ${diff > 0 ? 'over' : diff < 0 ? 'under' : ''}">${logged(pl) ? (diff === 0 ? 'ON PAR' : diff > 0 ? '+' + diff + ' OVER PAR' : -diff + ' UNDER PAR') : 'PAR ' + h.par}</span>
        </button>
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px"><button class="pill" data-act="undo">− UNDO</button><button class="pill ${pl.one ? 'on' : ''}" data-act="one" aria-pressed="${pl.one}">IN ONE!</button><button class="pill ${pl.gimme ? 'on' : ''}" data-act="gimme" aria-pressed="${pl.gimme}">GIMME +${pen.gimme}</button></div>
        <div class="grid4" role="group" aria-label="Penalties">
          ${pens.map(([k, l, v]) => `<button class="pen ${pl[k] ? 'on' : ''}" data-act="pen" data-k="${k}" aria-pressed="${pl[k]}"><b>+${v}</b><span>${l}</span></button>`).join('')}
          <button class="pen ${pl.challenge ? 'on' : ''}" data-act="chal" aria-label="Challenge penalty, tap to add"><b>+${pl.challenge * h.challenge.step || h.challenge.step}</b><span>${pl.challenge ? 'Challenge ×' + pl.challenge : 'Challenge'}</span></button>
        </div>
        <div style="flex:1"></div>
        <p class="body onmap" style="text-align:center">${esc(p.players[0])} ${show(0)} + ${esc(p.players[1])} ${show(1)}${both ? ` = ${total} (${fmt(total - h.par * 2)})` : ''}</p>
        ${both ? '<button class="cta" data-act="save">SAVE PAIR SCORE</button>' : mi === w ? `<button class="cta off" disabled>LOG ${esc(p.players[w].toUpperCase())}'S SIPS</button>` : `<button class="cta gold" data-act="who" data-i="${mi}">NOW LOG ${esc(p.players[mi].toUpperCase())} ▶</button>`}
      </main>`;
  }

  function viewScore() {
    const p = pairOf(S.pair), st = stats(S.pair), cur = currentHole(S.pair);
    const rows = S.course.pairs.map((x) => ({ x, s: stats(x.id) }))
      .sort((a, b) => (b.s.thru > 0) - (a.s.thru > 0) || a.s.diff - b.s.diff || b.s.thru - a.s.thru);
    let rank = 0, prev = null;
    const list = rows.map((r, i) => {
      const key = r.s.thru ? r.s.diff + '/' + r.s.thru : 'none';
      if (key !== prev) { rank = i + 1; prev = key; }
      return `<li class="${r.x.id === S.pair ? 'me' : ''}"><span class="pf" style="font-size:10px">${r.s.thru ? rank : '–'}</span><span style="display:flex;align-items:center;gap:6px">${chip(r.x, 12)}${r.x.id === S.pair ? '<b>' + esc(pairName(r.x)) + '</b>' : esc(pairName(r.x))}</span><span class="muted">thru ${r.s.thru}</span><span class="pf" style="font-size:10px;text-align:right">${r.s.thru ? fmt(r.s.diff) : '–'}</span></li>`;
    }).join('');
    let a = 0, b = 0;
    const body = H().map((h) => {
      const r = rec(S.pair, h.n);
      if (r) { a += r.strokes[0]; b += r.strokes[1]; }
      const label = `${esc(h.bar)} · ${esc(h.drink)}`;
      return `<tr class="${h.n === cur ? 'cur' : ''}"><th scope="row" class="pf" style="font-size:10px;text-align:left">${h.n}</th><td>${r ? `<button data-act="edit" data-n="${h.n}">${label}</button>` : label}</td><td>${h.par}</td><td>${r ? r.strokes[0] : h.n === cur ? '▶' : '·'}</td><td>${r ? r.strokes[1] : h.n === cur ? '▶' : '·'}</td></tr>`;
    }).join('');
    const parTot = H().reduce((s, h) => s + h.par, 0);
    return `<header class="bar"><span class="t">SCORECARD</span><span class="badge">PAIR ${st.thru ? fmt(st.diff) : 'E'}</span></header>
      <main class="main" style="gap:18px">
        <section class="panel px board" style="padding:12px 6px;gap:6px"><h2 class="lbl" style="margin:0 8px">PAIR STANDINGS · LIVE</h2>
          <p class="body muted" style="margin:4px 8px 6px;font-size:17px">Thru = holes played · E = even, right on par · +2 = 2 strokes over par</p><ol>${list}</ol></section>
        <section class="panel px" style="padding:12px 6px;gap:6px"><h2 class="lbl" style="margin:0 8px;display:flex;align-items:center;gap:8px">${chip(p, 12)}${esc(pairName(p).toUpperCase())} · STROKES</h2>
          <table class="sc"><thead><tr><th scope="col" style="width:10%">#</th><th scope="col" style="width:48%;text-align:left">BAR</th><th scope="col" style="width:12%">PAR</th><th scope="col" style="width:15%">${esc(p.players[0].slice(0, 6).toUpperCase())}</th><th scope="col" style="width:15%">${esc(p.players[1].slice(0, 6).toUpperCase())}</th></tr></thead>
          <tbody>${body}</tbody><tfoot><tr><th scope="row" class="pf" style="font-size:8px;text-align:left">TOT</th><td style="text-align:left">Thru ${st.thru}</td><td>${parTot}</td><td>${a}</td><td>${b}</td></tr></tfoot></table>
          <p class="body muted" style="margin:6px 8px 0;font-size:17px">Tap a played bar to fix its score.</p></section>
        <button class="linkbtn" style="color:var(--cream)" data-act="switch">NOT ${esc(pairName(p).toUpperCase())}? SWITCH PAIR</button>
      </main>${nav('score')}`;
  }

  function render() {
    if (!S.course) { $app.innerHTML = '<main class="main"><p class="h2 onmap">Loading…</p></main>'; return; }
    if (!S.pair || !pairOf(S.pair)) S.screen = 'join';
    const v = { join: viewJoin, map: viewMap, challenge: viewChallenge, log: viewLog, score: viewScore }[S.screen];
    $app.innerHTML = v();
    if (S.screen === 'log') keepDraft();
  }

  // ---------- actions ----------
  async function save() {
    if (S.saving) return; // ignore double taps
    S.saving = true;
    try { await doSave(); } finally { S.saving = false; }
  }
  async function doSave() {
    const d = S.draft, h = H()[d.n - 1];
    const item = { pair: S.pair, hole: d.n, players: d.players, note: d.note };
    const strokes = d.players.map((p) => playerStrokes(p, h));
    item.local = { players: d.players, strokes, total: strokes[0] + strokes[1], note: d.note, at: new Date().toISOString() };
    S.busy = true;
    try {
      const r = await postScore(item);
      S.scores[S.pair] = S.scores[S.pair] || { holes: {} };
      S.scores[S.pair].holes[String(d.n)] = r;
      remember(S.pair, d.n, r);
    } catch (e) {
      if (e.status === 401) {
        S.busy = false;
        const c = window.prompt('Enter the event code (it is in the QR link, after ?k=)');
        if (c && c.trim()) { S.code = c.trim(); LS.setItem('pg_code', S.code); return doSave(); }
        toast('Scores need the event code. Scan the QR code again.'); return;
      }
      if (e.status) { S.busy = false; toast(e.message); return; }
      S.pending = S.pending.filter((x) => !(x.pair === item.pair && x.hole === item.hole)).concat(item);
      LS.setItem('pg_pending', JSON.stringify(S.pending));
      applyPending();
      toast('No signal. Saved on this phone, will sync.');
    }
    S.busy = false;
    S.draft = null; keepDraft();
    const diff = item.local.total - h.par * 2;
    const next = currentHole(S.pair);
    S.sel = (next || 9) - 1;
    const line = !next ? 'LAST HOLE.\nHAPPY BIRTHDAY,\nAARON!' : diff < 0 ? 'BIRDIE!\nTIDY.' : diff === 0 ? 'ON PAR.\nSOLID WORK.' : `${fmt(diff)}? THE NIGHT\nIS YOUNG.`;
    go('map', line);
  }

  $app.addEventListener('input', (e) => { if (e.target.dataset.bind === 'note' && S.draft) { S.draft.note = e.target.value; keepDraft(); } });

  $app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const act = el.dataset.act, d = S.draft;
    const pl = d && d.players[d.who];
    switch (act) {
      case 'pick': S.joinPick = el.dataset.id; render(); break;
      case 'teeoff':
        S.pair = S.joinPick; LS.setItem('pg_pair', S.pair);
        S.sel = (currentHole(S.pair) || 9) - 1; go('map', "LET'S GO,\nTEAM!"); break;
      case 'switch': S.pair = null; S.joinPick = null; S.draft = null; LS.removeItem('pg_pair'); LS.removeItem('pg_draft'); go('join', 'SEE YOU\nOUT THERE!'); break;
      case 'nav': {
        const to = el.dataset.to;
        if (to === 'log') {
          const c = currentHole(S.pair);
          if (!c) { toast('All 9 holes done. Tap a bar on the scorecard to fix one.'); return; }
          if (!S.draft || S.draft.n !== c) S.draft = newDraft(c);
        }
        if (to === 'map') S.sel = S.screen === 'map' ? S.sel : (currentHole(S.pair) || 9) - 1;
        if (to !== S.screen) go(to);
        break;
      }
      case 'sel': S.sel = Number(el.dataset.i); render(); break;
      case 'start': case 'peek': S.hole = Number(el.dataset.n); go('challenge', act === 'start' ? `HOLE ${S.hole}, TEAM!\nBOTTOMS UP!` : null); break;
      case 'peekcur': S.hole = d.n; go('challenge', 'READ IT\nCAREFULLY!'); break;
      case 'ready': if (!S.draft || S.draft.n !== S.hole) S.draft = newDraft(S.hole); go('log', 'GO GO GO!'); break;
      case 'edit': S.draft = newDraft(Number(el.dataset.n)); go('log', 'FIXING THE\nBOOKS, EH?'); break;
      case 'who': d.who = Number(el.dataset.i); render(); break;
      case 'sip': pl.one = false; pl.gimme = false; pl.sips = Math.min(30, pl.sips + 1); render(); break;
      case 'undo': pl.one = false; pl.gimme = false; pl.sips = Math.max(0, pl.sips - 1); render(); break;
      case 'one': pl.one = !pl.one; if (pl.one) pl.gimme = false; render(); break;
      case 'gimme': pl.gimme = !pl.gimme; if (pl.gimme) pl.one = false; render(); break;
      case 'pen': pl[el.dataset.k] = !pl[el.dataset.k]; render(); break;
      case 'chal': pl.challenge = (pl.challenge + 1) % 4; render(); break;
      case 'save': save(); break;
    }
  });

  // ---------- start ----------
  (async () => {
    render();
    if (!(await load())) {
      const cached = LS.getItem('pg_state');
      if (!cached) { $app.innerHTML = '<main class="main"><p class="h2 onmap">Can\'t reach the course. Check your signal and refresh.</p></main>'; return; }
      useState(JSON.parse(cached));
      setTimeout(() => toast('No signal. Showing the last scores, saves will sync.'), 300);
    }
    if (S.pair && pairOf(S.pair)) {
      S.screen = 'map'; S.sel = (currentHole(S.pair) || 9) - 1;
      // Pick up a hole that was half logged when the page closed (e.g. after opening Directions).
      try {
        const k = JSON.parse(LS.getItem('pg_draft') || 'null');
        if (k && k.pair === S.pair && k.draft && H()[k.draft.n - 1] && k.draft.players.some(logged)) { S.draft = k.draft; S.screen = 'log'; }
      } catch (e) { LS.removeItem('pg_draft'); }
    }
    render();
    flush();
    setInterval(poll, 10000);
    document.addEventListener('visibilitychange', poll);
  })();
})();
