// Kayak Conditions — the widget's forecast and good/fair rules, with the detail to plan a day out.
// Data: Open-Meteo forecast (air, wind, rain, UV, sun) and marine (tide model, waves, water temperature).
{
const DEF = { from: 7, until: 16, tempLo: 20, tempHi: 32, tempFairLo: 16, tempFairHi: 36, windMax: 15, windFair: 22, rainMax: 10, rainFair: 30, lowShare: 30, lowFair: 15 };
const SYDNEY = { label: 'Sydney, New South Wales', lat: -33.868, lon: 151.209 };
const GEO = 'https://geocoding-api.open-meteo.com/v1/search?count=10&language=en&format=json&name=';
const LOC = navigator.language || 'en-AU';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r0 = v => (v == null ? null : Math.round(v));
const r1 = v => (v == null ? null : Math.round(v * 10) / 10);
const m1 = v => (Math.abs(v) < 0.05 ? '0.0' : v.toFixed(1)) + ' m';
const nw = s => '<span style="white-space:nowrap">' + esc(s) + '</span>';

// ---------- saved state ----------
const KEY = 'kayak-conditions';
let S = { place: SYDNEY, lim: { ...DEF }, recent: [], cache: null, day: 0, all: false, span: 3, param: 'all' };
try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) S = { ...S, ...s, lim: { ...DEF, ...(s.lim || {}) }, day: 0, all: false }; } catch (e) {}
const save = () => { try { const { day, all, ...keep } = S; localStorage.setItem(KEY, JSON.stringify(keep)); } catch (e) {} };
const placeKey = p => p.lat.toFixed(3) + ',' + p.lon.toFixed(3);

// ---------- fetching ----------
async function fetchForecast(p) {
  const ll = 'latitude=' + p.lat.toFixed(3) + '&longitude=' + p.lon.toFixed(3) + '&forecast_days=7&timezone=auto&timeformat=unixtime';
  const [a, b] = await Promise.all([
    fetch('https://api.open-meteo.com/v1/forecast?' + ll + '&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m,uv_index,cloud_cover&daily=sunrise,sunset,uv_index_max&wind_speed_unit=kmh'),
    fetch('https://marine-api.open-meteo.com/v1/marine?' + ll + '&hourly=sea_level_height_msl,wave_height,wave_period,wave_direction,sea_surface_temperature').catch(() => null),
  ]);
  if (!a.ok) throw new Error('Forecast unavailable (' + a.status + ')');
  const f = await a.json(), m = b && b.ok ? await b.json().catch(() => null) : null;
  const h = f.hourly, mh = m && m.hourly ? m.hourly : null;
  if (!h || !h.time || !h.time.length) throw new Error('No forecast for this place');
  const at = new Map((mh ? mh.time : []).map((t, i) => [t, i]));
  const mv = (name, t, round) => { if (!mh || !mh[name]) return null; const i = at.get(t); return i == null ? null : round(mh[name][i]); };
  return {
    zone: f.timezone, at: Date.now(), t: h.time,
    temp: h.temperature_2m.map(r1), feel: (h.apparent_temperature || []).map(r1),
    rain: (h.precipitation_probability || []).map(r0), mm: (h.precipitation || []).map(r1),
    wind: h.wind_speed_10m.map(r0), gust: (h.wind_gusts_10m || []).map(r0), dir: (h.wind_direction_10m || []).map(r0),
    uv: (h.uv_index || []).map(r1), cloud: (h.cloud_cover || []).map(r0),
    tide: h.time.map(t => mv('sea_level_height_msl', t, v => (v == null ? null : Math.round(v * 100) / 100))),
    wave: h.time.map(t => mv('wave_height', t, r1)), period: h.time.map(t => mv('wave_period', t, r0)),
    sst: h.time.map(t => mv('sea_surface_temperature', t, r1)),
    sun: (f.daily && f.daily.time ? f.daily.time : []).map((t, i) => ({ rise: f.daily.sunrise[i], set: f.daily.sunset[i], uv: f.daily.uv_index_max ? r1(f.daily.uv_index_max[i]) : null })),
  };
}

async function geocode(text) {
  const ask = async name => { const r = await fetch(GEO + encodeURIComponent(name)); if (!r.ok) throw new Error('Search unavailable'); return (await r.json()).results || []; };
  const parts = text.split(',').map(s => s.trim()).filter(Boolean), words = text.split(/\s+/), tries = [text];
  if (parts.length > 1) tries.push(parts[0]);
  else { if (words.length > 1) tries.push(words.slice(0, -1).join(' ')); if (words.length > 2) tries.push(words.slice(0, -2).join(' ')); }
  for (const name of tries) { const found = await ask(name); if (found.length) return found; }
  return [];
}

// ---------- the model: hours, days, grades ----------
function model(D) {
  const zone = D.zone;
  const kf = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const hf = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' });
  const hours = D.t.map((t, i) => ({ i, t, key: kf.format(t * 1000), h: +hf.format(t * 1000) % 24 }));
  const days = [];
  for (const x of hours) { let d = days[days.length - 1]; if (!d || d.key !== x.key) { d = { key: x.key, idx: [], n: days.length }; days.push(d); } d.idx.push(x.i); x.d = d.n; }
  // Each day's tide range, for "not low tide".
  for (const d of days) { const v = d.idx.map(i => D.tide[i]).filter(x => x != null); d.lo = v.length ? Math.min(...v) : null; d.hi = v.length ? Math.max(...v) : null; }
  const L = S.lim;
  const rainAt = i => D.rain[i + 1] ?? D.rain[i] ?? null;   // the API gives the chance for the hour BEFORE each time
  const mmAt = i => D.mm[i + 1] ?? D.mm[i] ?? null;
  const grade = i => {
    const x = hours[i], d = days[x.d], t = D.temp[i], v = D.wind[i], r = rainAt(i), s = D.tide[i];
    if (x.h < L.from || x.h >= L.until) return { lv: -1, why: [] };
    if (t == null || v == null || r == null) return { lv: 0, why: ['No forecast for this hour'] };
    const c = [];
    c.push(t >= L.tempLo && t <= L.tempHi ? 2 : t >= L.tempFairLo && t <= L.tempFairHi ? 1 : 0, 'Air ' + Math.round(t) + '° (good ' + L.tempLo + '–' + L.tempHi + '°)');
    c.push(v <= L.windMax ? 2 : v <= L.windFair ? 1 : 0, 'Wind ' + v + ' km/h (good ≤' + L.windMax + ')');
    c.push(r <= L.rainMax ? 2 : r <= L.rainFair ? 1 : 0, 'Rain chance ' + r + '% (good ≤' + L.rainMax + '%)');
    if (s != null && d.lo != null && d.hi > d.lo) {
      const share = (s - d.lo) / (d.hi - d.lo) * 100;
      const ts = tideShares();
      c.push(share > ts.g ? 2 : share > ts.f ? 1 : 0, ts.need && share <= ts.g ? 'Too little water to launch (' + m1(s) + ', this spot needs ' + needTxt(ts.need) + ')' : 'Low tide: ' + m1(s) + " (bottom " + Math.max(1, Math.round(share)) + "% of the day's range)");
    }
    const off = []; for (let k = 0; k < c.length; k += 2) if (c[k] < 2) off.push([c[k], c[k + 1]]);
    if (!off.length) return { lv: 2, why: [] };
    if (off.length === 1 && off[0][0] === 1) return { lv: 1, why: ['Only issue: ' + off[0][1]] };
    return { lv: 0, why: off.map(o => o[1]) };
  };
  const g = hours.map(x => grade(x.i));
  const nowS = Date.now() / 1000;
  let now = hours.findIndex(x => x.t <= nowS && nowS < x.t + 3600);
  const runs = (want, from = 0) => { const out = []; let a = -1; for (let i = from; i <= hours.length; i++) { const on = i < hours.length && g[i].lv === want; if (on && a < 0) a = i; if (!on && a >= 0) { out.push([a, i]); a = -1; } } return out; };
  return { D, hours, days, g, now, rainAt, mmAt, runs };
}

// ---------- formatting ----------
const fmtCache = {};
const F = (zone, opts) => { const k = zone + JSON.stringify(opts); return fmtCache[k] || (fmtCache[k] = new Intl.DateTimeFormat(LOC, { timeZone: zone, ...opts })); };
const hourTxt = (M, t) => F(M.D.zone, { hour: 'numeric' }).format(t * 1000).replace(/\s/g, '').toLowerCase();
const clock = (M, t) => F(M.D.zone, { hour: 'numeric', minute: '2-digit' }).format(t * 1000).replace(/\s/g, ' ').toLowerCase();
const endT = (M, j) => (M.hours[j] ? M.hours[j].t : M.hours[j - 1].t + 3600);
const spanTxt = (M, [a, b]) => hourTxt(M, M.hours[a].t) + '–' + hourTxt(M, endT(M, b));
const dayName = (M, d, form = 'short') => (d.n === 0 ? 'Today' : d.n === 1 && form !== 'long' ? 'Tomorrow' : F(M.D.zone, { weekday: form }).format((M.hours[d.idx[0]].t + 43200) * 1000));
const dayLong = (M, d) => F(M.D.zone, { weekday: 'long', day: 'numeric', month: 'long' }).format((M.hours[d.idx[0]].t + 43200) * 1000);
const compass = deg => (deg == null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8]);
const ago = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 2 ? 'just now' : m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; };
const range = (a, unit = '') => { const v = a.filter(x => x != null); if (!v.length) return '–'; const lo = Math.round(Math.min(...v)), hi = Math.round(Math.max(...v)); return (lo === hi ? lo : lo + '–' + hi) + unit; };
const maxOf = a => { const v = a.filter(x => x != null); return v.length ? Math.max(...v) : null; };
const rainWords = (r, cap) => { const t = r == null ? 'rain –' : r === 0 ? 'no rain expected' : 'rain up to ' + r + '%'; return cap ? t[0].toUpperCase() + t.slice(1) : t; };
// Tide thresholds as a share of the day's range: your limits, raised when the place is a launch spot that needs more water.
const tideNeed = () => (S.place && (S.place.tide === 'mid' || S.place.tide === 'high') ? S.place.tide : null);
const tideShares = () => { const L = S.lim, n = tideNeed(), ng = n === 'high' ? 75 : n === 'mid' ? 50 : 0; return { need: n, g: Math.max(L.lowShare, ng), f: ng ? Math.max(L.lowFair, ng - 15) : L.lowFair }; };
const needTxt = n => (n === 'high' ? 'high tide' : 'mid tide or higher');
const longest = (rs, d) => rs.filter(([a]) => a >= d.idx[0] && a <= d.idx[d.idx.length - 1]).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0];

// ---------- rendering ----------
let M = null;

function render() {
  const D = S.cache && S.cache.key === placeKey(S.place) ? S.cache.data : null;
  $('placeName').textContent = S.place.label.split(',')[0] || 'Choose a place';
  $('overview').hidden = !D;
  if (!D) { $('next').textContent = ' '; $('now').innerHTML = ''; $('days').innerHTML = ''; $('detail').innerHTML = '<div class="empty">Fetching the forecast…</div>'; return; }
  M = model(D);
  if (M.now < 0 || M.now > M.hours.length - 24) { status('This saved forecast is out of date. Refresh when you have signal.', true); }
  if (S.day >= M.days.length) S.day = 0;
  renderTop(); renderOverview(); renderDays(); renderDetail();
}

function status(text, warn) { const el = $('status'); el.textContent = text; el.classList.toggle('warn', !!warn); }

function renderTop() {
  const { D, g, now } = M, i = Math.max(0, now);
  const pick = (want, word) => { const r = M.runs(want, i).find(([a, b]) => b > i); if (!r) return null; return { r, word }; };
  const n = pick(2, 'Good') || pick(1, 'Fair');
  let head = esc('No good hours in the next ' + M.days.length + ' days'), sub = 'Try changing what counts as good, or another place.', day = null;
  if (n) {
    const [a, b] = n.r, d = M.days[M.hours[a].d]; day = d.n;
    head = a <= i ? esc(n.word + ' now until ') + nw(hourTxt(M, endT(M, b))) : esc(n.word + ' ' + (d.n === 0 ? 'today' : d.n === 1 ? 'tomorrow' : dayName(M, d, 'long')) + ' ') + nw(spanTxt(M, n.r));
    const idx = []; for (let k = a; k < b; k++) idx.push(k);
    sub = 'Air ' + range(idx.map(k => D.temp[k]), '°') + ' · wind ' + range(idx.map(k => D.wind[k]), ' km/h') + ' · ' + rainWords(maxOf(idx.map(M.rainAt)));
    if (n.word === 'Fair') sub += ' · ' + g[a].why[0].replace('Only issue: ', '');
  }
  const el = $('next');
  el.innerHTML = (day != null ? '<button style="text-align:left;padding:0" id="jump">' : '<div>') + head + '<small>' + esc(sub) + '</small>' + (day != null ? '</button>' : '</div>');
  el.style.color = n ? (n.word === 'Good' ? 'var(--good)' : 'var(--fair)') : 'var(--ink)';
  const jb = $('jump'); if (jb) jb.onclick = () => { S.day = day; renderDays(); renderDetail(); $('detail').scrollIntoView({ behavior: 'smooth' }); };
  if (now >= 0) {
    const s = D.tide[i], trend = s != null && D.tide[i + 1] != null ? (D.tide[i + 1] > s ? ' rising' : ' falling') : '';
    const bits = [
      ['Air', '<span style="color:var(--temp)">' + Math.round(D.temp[i]) + '°' + (D.feel[i] != null ? ' <span style="font-weight:400;color:var(--soft)">feels ' + Math.round(D.feel[i]) + '°</span>' : '') + '</span>'],
      ['Wind', '<span style="color:var(--wind)">' + D.wind[i] + ' km/h ' + compass(D.dir[i]) + (D.gust[i] != null ? ' <span style="font-weight:400;color:var(--soft)">gusts ' + D.gust[i] + '</span>' : '') + '</span>'],
      ['Tide', '<span style="color:var(--tide)">' + (s != null ? m1(s) + trend : 'no data') + '</span>'],
      ['Rain', (M.rainAt(i) ?? '–') + '%'],
    ];
    if (D.sst[i] != null) bits.push(['Water', D.sst[i].toFixed(0) + '°']);
    if (tideNeed()) bits.push(['Launch', 'needs ' + needTxt(tideNeed())]);
    $('now').innerHTML = bits.map(([k, v]) => '<span><b>' + k + '</b>' + v + '</span>').join('');
  } else $('now').innerHTML = '';
}

function renderDays() {
  const L = S.lim, cols = Math.max(1, L.until - L.from), good = M.runs(2), fair = M.runs(1);
  $('days').innerHTML = M.days.map(d => {
    const win = d.idx.filter(i => M.hours[i].h >= L.from && M.hours[i].h < L.until);
    const cells = Array.from({ length: cols }, (_, k) => { const i = d.idx.find(j => M.hours[j].h === L.from + k); const lv = i == null ? -1 : M.g[i].lv; return '<i class="g' + lv + '"></i>'; }).join('');
    const best = longest(good, d), alt = best ? null : longest(fair, d);
    const label = best ? '<span style="color:var(--good)">Good ' + spanTxt(M, best) + '</span>' : alt ? '<span style="color:var(--fair)">Fair ' + spanTxt(M, alt) + '</span>' : '<span style="color:var(--soft);font-weight:500">No good hours</span>';
    const meta = 'Air ' + range(win.map(i => M.D.temp[i]), '°') + '<br>Wind to ' + (maxOf(win.map(i => M.D.wind[i])) ?? '–') + ' km/h<br>' + esc(rainWords(maxOf(win.map(M.rainAt)), true));
    return '<button class="day" aria-pressed="' + (d.n === S.day) + '" data-day="' + d.n + '"><h3>' + esc(dayName(M, d)) + '</h3><div class="hrs" style="grid-template-columns:repeat(' + cols + ',1fr)">' + cells + '</div><div class="best">' + label + '</div><div class="meta">' + meta + '</div></button>';
  }).join('');
  $('days').querySelectorAll('.day').forEach(b => b.onclick = () => { S.day = +b.dataset.day; renderDays(); renderDetail(); });
  const sel = $('days').querySelector('[aria-pressed=true]'); if (sel) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function renderDetail() {
  const d = M.days[S.day], D = M.D, L = S.lim;
  const best = longest(M.runs(2), d), alt = best ? null : longest(M.runs(1), d);
  const sub = best ? 'Best window ' + spanTxt(M, best) : alt ? 'No fully good hours. Closest: ' + spanTxt(M, alt) : 'No good or fair hours between ' + L.from + ':00 and ' + L.until + ':00';
  const win = d.idx.filter(i => M.hours[i].h >= L.from && M.hours[i].h < L.until);
  // Tide turns: an hourly model, so times are to the nearest hour.
  const turns = d.idx.filter(i => i > 0 && D.tide[i] != null && D.tide[i - 1] != null && D.tide[i + 1] != null)
    .map(i => (D.tide[i] >= D.tide[i - 1] && D.tide[i] > D.tide[i + 1] ? ['High', i] : D.tide[i] <= D.tide[i - 1] && D.tide[i] < D.tide[i + 1] ? ['Low', i] : null)).filter(Boolean);
  const sun = D.sun[d.n];
  const facts = [];
  if (sun) facts.push(['Daylight', clock(M, sun.rise) + ' – ' + clock(M, sun.set), sun.uv != null ? 'UV peaks at ' + sun.uv + (sun.uv >= 8 ? ' (very high)' : sun.uv >= 6 ? ' (high)' : '') : '']);
  facts.push(['Tides', turns.length ? turns.map(([k, i]) => k + ' ' + hourTxt(M, D.t[i])).join(' · ') : 'No tide data here', turns.length ? 'Range ' + (d.hi - d.lo).toFixed(1) + ' m, times ±1 h' : '', true]);
  const gusts = maxOf(win.map(i => D.gust[i]));
  facts.push(['Wind in your hours', range(win.map(i => D.wind[i]), ' km/h'), gusts != null ? 'Gusts to ' + gusts + ' km/h · mostly from ' + compass(D.dir[win[Math.floor(win.length / 2)]] ?? null) : '']);
  const sst = maxOf(d.idx.map(i => D.sst[i])), wave = maxOf(win.map(i => D.wave[i]));
  if (sst != null || wave != null) facts.push(['Water', sst != null ? Math.round(sst) + '°' : '–', wave != null ? 'Waves to ' + wave.toFixed(1) + ' m' + (maxOf(win.map(i => D.period[i])) ? ', ' + maxOf(win.map(i => D.period[i])) + ' s apart' : '') : '']);
  const mm = d.idx.reduce((a, i) => a + (M.mmAt(i) || 0), 0);
  facts.push(['Rain', rainWords(maxOf(d.idx.map(M.rainAt)), true), mm >= 0.2 ? 'About ' + mm.toFixed(1) + ' mm over the day' : '']);
  const ti = facts.findIndex(f => f[0] === 'Tides'); facts.unshift(...facts.splice(ti, 1));
  const di = facts.findIndex(f => f[0] === 'Daylight'); if (di >= 0) facts.splice(facts.length - 1, 0, ...facts.splice(di, 1));

  const show = S.all ? d.idx : d.idx.filter(i => M.hours[i].h >= Math.max(0, L.from - 2) && M.hours[i].h < Math.min(24, L.until + 2));
  const rows = show.map(i => {
    const x = M.hours[i], gr = M.g[i], s = D.tide[i], r = M.rainAt(i);
    const cls = gr.lv < 0 ? 'out' : 'g' + gr.lv;
    const trend = s != null && D.tide[i + 1] != null ? (D.tide[i + 1] > s ? '↑' : '↓') : '';
    const vals = '<span class="t">' + (D.temp[i] != null ? Math.round(D.temp[i]) + '°' : '–') + '</span>'
      + '<span class="w">' + (D.wind[i] ?? '–') + ' km/h ' + compass(D.dir[i]) + (D.gust[i] != null ? ' <span class="x">gust ' + D.gust[i] + '</span>' : '') + '</span>'
      + '<span class="r">' + (r ?? '–') + '% rain</span>'
      + (s != null ? '<span class="s">' + m1(s) + ' ' + trend + '</span>' : '')
      + (D.wave[i] != null ? '<span class="x">waves ' + D.wave[i].toFixed(1) + ' m</span>' : '');
    const why = gr.lv === 2 ? '<div class="why" style="color:var(--good)">Good</div>' : gr.why.length ? '<div class="why g' + gr.lv + '">' + gr.why.map(esc).join(' · ') + '</div>' : '';
    return '<div class="hour' + (i === M.now ? ' now' : '') + '"><time>' + esc(hourTxt(M, x.t)) + '</time><span class="dot ' + cls + '"></span><div class="vals">' + vals + '</div>' + why + '</div>';
  }).join('');

  $('detail').innerHTML = '<h2>' + esc(dayLong(M, d)) + '</h2><p class="sub">' + esc(sub) + '</p>'
    + chartBox(d)
    + '<div class="facts">' + facts.map(([k, v, p, wide]) => '<div class="fact' + (wide ? ' wide' : '') + '"><b>' + esc(k) + '</b><span>' + esc(v) + '</span>' + (p ? '<p>' + esc(p) + '</p>' : '') + '</div>').join('') + '</div>'
    + '<div class="hours"><div class="hhead"><h2>Hour by hour</h2><button class="toggle" id="allBtn">' + (S.all ? 'Paddling hours only' : 'All 24 hours') + '</button></div>' + rows + '</div>';
  $('allBtn').onclick = () => { S.all = !S.all; renderDetail(); };
  $('chips').querySelectorAll('button').forEach(b => b.onclick = () => { S.param = b.dataset.p; save(); $('dkey').innerHTML = keyFor(M.days[S.day]); markChips(); drawChart(); });
  drawChart();
}

// Draws air, wind, tide, rain and the good/fair shading for a run of hours: one day (hour labels) or several (day lines).
function chartInto(svg, idx, multi, hourLabels) {
  if (!svg || !M || !idx.length) return;
  const D = M.D, n = idx.length;
  const W = svg.clientWidth || 340, H = multi ? 180 : 210, top = 8, bottom = hourLabels ? 22 : 6, ph = H - top - bottom;
  const X = k => (k + 0.5) / n * W, cell = W / n, sw = multi && n > 48 ? 2 : 2.5;
  const fit = (vals, least, lo, hi) => { const v = vals.filter(x => x != null); if (!v.length) return null; let a = Math.min(...v), b = Math.max(...v); if (b - a < least) { const c = (a + b) / 2; a = c - least / 2; b = c + least / 2; } return x => top + ph - (lo + (x - a) / (b - a) * (hi - lo)) * ph; };
  const T = fit(idx.map(i => D.temp[i]), 4, 0.25, 0.92), V = fit(idx.map(i => D.wind[i]), 10, 0.25, 0.92), S2 = fit(idx.map(i => D.tide[i]), 0.4, 0.05, 0.5);
  const line = (f, key) => { let s = '', pen = false; idx.forEach((i, k) => { const v = D[key][i]; if (v == null || !f) { pen = false; return; } s += (pen ? 'L' : 'M') + X(k).toFixed(1) + ' ' + f(v).toFixed(1) + ' '; pen = true; }); return s; };
  let out = '';
  idx.forEach((i, k) => { const lv = M.g[i].lv; if (lv > 0) { const c = lv === 2 ? '153,235,170' : '255,155,66'; out += '<rect x="' + (k * cell).toFixed(2) + '" y="' + top + '" width="' + (cell + 0.3).toFixed(2) + '" height="' + ph + '" fill="rgba(' + c + ',' + (lv === 2 ? 0.28 : 0.35) + ')"/><rect x="' + (k * cell).toFixed(2) + '" y="' + top + '" width="' + (cell + 0.3).toFixed(2) + '" height="4" fill="rgb(' + c + ')"/>'; } });
  if (S2) { const p = line(S2, 'tide'); if (p) { out += '<path d="' + p + 'L' + X(n - 1).toFixed(1) + ' ' + (top + ph) + ' L' + X(0).toFixed(1) + ' ' + (top + ph) + ' Z" fill="rgba(165,221,254,.22)"/><path d="' + p + '" fill="none" stroke="var(--tide)" stroke-width="2"/>'; } }
  idx.forEach((i, k) => { const r = M.rainAt(i); if (r > 0) { const h = r / 100 * ph * 0.35; out += '<rect x="' + (k * cell + cell * 0.2).toFixed(2) + '" y="' + (top + ph - h).toFixed(1) + '" width="' + Math.max(1, cell * 0.6).toFixed(2) + '" height="' + h.toFixed(1) + '" fill="rgba(255,255,255,.6)"/>'; } });
  if (multi) idx.forEach((i, k) => { if (k > 0 && M.hours[i].d !== M.hours[idx[k - 1]].d) out += '<line x1="' + (k * cell).toFixed(1) + '" x2="' + (k * cell).toFixed(1) + '" y1="' + top + '" y2="' + (top + ph) + '" stroke="var(--line)" stroke-width="1"/>'; });
  if (V) out += '<path d="' + line(V, 'wind') + '" fill="none" stroke="var(--wind)" stroke-width="' + sw + '" stroke-dasharray="6 4" stroke-linecap="round"/>';
  if (T) out += '<path d="' + line(T, 'temp') + '" fill="none" stroke="var(--temp)" stroke-width="' + sw + '" stroke-linecap="round"/>';
  const k0 = idx.indexOf(M.now);
  if (k0 >= 0) { const x = X(k0) - cell / 2 + ((Date.now() / 1000 - D.t[M.now]) / 3600) * cell; out += '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + top + '" y2="' + (top + ph) + '" stroke="#fff" stroke-width="1.5" stroke-dasharray="3 3"/>'; }
  if (hourLabels) idx.forEach((i, k) => { const h = M.hours[i].h; if (h % 3 === 0 && k > 0 && k < n - 1) out += '<text x="' + (k * cell).toFixed(1) + '" y="' + (H - 6) + '" fill="var(--muted)" font-size="11" text-anchor="middle">' + esc(hourTxt(M, D.t[i])) + '</text>'; });
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  svg.innerHTML = out;
}
function drawChart() {
  if (!M || !M.days[S.day]) return;
  const d = M.days[S.day], p = paramOk(d, S.param) ? S.param : 'all';
  if (p === 'all') chartInto($('chart'), d.idx, false, true); else chartOne($('chart'), d, p);
}

// ---------- day chart: all lines, or one at a time with its axis and your cut-offs ----------
const PARAMS = { temp: 'Air', wind: 'Wind', tide: 'Tide', rain: 'Rain' };
const paramOk = (d, p) => p === 'all' || (PARAMS[p] && (p !== 'tide' || d.lo != null));
// The cut-off lines for one parameter: [value, 'good' | 'fair', label].
function cutsFor(d, p) {
  const L = S.lim;
  if (p === 'temp') return [[L.tempFairLo, 'fair', 'fair ≥' + L.tempFairLo + '°'], [L.tempLo, 'good', 'good ≥' + L.tempLo + '°'], [L.tempHi, 'good', 'good ≤' + L.tempHi + '°'], [L.tempFairHi, 'fair', 'fair ≤' + L.tempFairHi + '°']];
  if (p === 'wind') return [[L.windMax, 'good', 'good ≤' + L.windMax], [L.windFair, 'fair', 'fair ≤' + L.windFair]];
  if (p === 'rain') return [[L.rainMax, 'good', 'good ≤' + L.rainMax + '%'], [L.rainFair, 'fair', 'fair ≤' + L.rainFair + '%']];
  if (p === 'tide' && d.lo != null && d.hi > d.lo) { const r = d.hi - d.lo, ts = tideShares(), g = d.lo + ts.g / 100 * r, f = d.lo + ts.f / 100 * r; return [[g, 'good', 'good above ' + m1(g)], [f, 'fair', 'fair above ' + m1(f)]]; }
  return [];
}
function keyFor(d) {
  const D = M.D, p = paramOk(d, S.param) ? S.param : 'all', L = S.lim;
  if (p === 'all') return '<span style="color:var(--temp)">Air ' + range(d.idx.map(i => D.temp[i]), '°') + '</span><span style="color:var(--wind)">Wind ' + range(d.idx.map(i => D.wind[i]), ' km/h') + '</span><span style="color:var(--tide)">Tide' + (d.lo != null ? ' ' + m1(d.lo).replace(' m', '') + ' to ' + m1(d.hi) : ' –') + '</span><span style="color:var(--soft)">Bars: rain chance</span>';
  const txt = p === 'temp' ? 'Air ' + range(d.idx.map(i => D.temp[i]), '°') + ' · good ' + L.tempLo + '–' + L.tempHi + '°, fair ' + L.tempFairLo + '–' + L.tempFairHi + '°'
    : p === 'wind' ? 'Wind ' + range(d.idx.map(i => D.wind[i]), ' km/h') + ' · good ≤' + L.windMax + ', fair ≤' + L.windFair
    : p === 'rain' ? rainWords(maxOf(d.idx.map(M.rainAt)), true) + ' · good ≤' + L.rainMax + '%, fair ≤' + L.rainFair + '%'
    : 'Tide ' + m1(d.lo).replace(' m', '') + ' to ' + m1(d.hi) + (tideNeed() ? ' · this spot needs ' + needTxt(tideNeed()) : " · good when not in the lowest " + L.lowShare + "% of the day's range");
  return '<span style="color:var(--' + (p === 'temp' ? 'temp' : p === 'wind' ? 'wind' : p === 'tide' ? 'tide' : 'ink') + ')">' + esc(txt) + '</span>';
}
function markChips() {
  const d = M.days[S.day], p = paramOk(d, S.param) ? S.param : 'all';
  $('chips').querySelectorAll('button').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.p === p)); b.disabled = !paramOk(d, b.dataset.p); });
}
function chartBox(d) {
  setTimeout(markChips, 0);
  return '<div class="chart"><div class="chips" id="chips" role="group" aria-label="Show on the chart">'
    + [['all', 'All'], ...Object.entries(PARAMS)].map(([k, v]) => '<button data-p="' + k + '" aria-pressed="false">' + v + '</button>').join('')
    + '</div><div class="key" id="dkey">' + keyFor(d) + '</div><svg id="chart" role="img" aria-label="Hourly chart for the day, with good hours shaded green and fair hours orange"></svg></div>';
}

// One parameter on its own scale: y axis on the left, your cut-offs as dashed lines labelled on the right.
function chartOne(svg, d, p) {
  if (!svg) return;
  const D = M.D, idx = d.idx, n = idx.length, W = svg.clientWidth || 340, H = 210, top = 10, bottom = 22, ph = H - top - bottom, cell = W / n, X = k => (k + 0.5) / n * W;
  const val = p === 'rain' ? M.rainAt : i => D[p][i];
  const vals = idx.map(val), have = vals.filter(v => v != null), cuts = cutsFor(d, p);
  let a, b;
  if (p === 'rain') { a = 0; b = 100; }
  else {
    const all = have.concat(cuts.map(c => c[0]));
    a = Math.min(...all); b = Math.max(...all);
    if (p === 'wind') a = 0;
    const least = p === 'tide' ? 0.4 : 4; if (b - a < least) { const c = (a + b) / 2; a = c - least / 2; b = c + least / 2; }
  }
  const raw = (b - a) / 4, pw = 10 ** Math.floor(Math.log10(raw)), f = raw / pw, step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pw;
  if (p !== 'rain') { a = Math.floor(a / step + 1e-9) * step; b = Math.ceil(b / step - 1e-9) * step; }
  const Y = v => top + ph - (v - a) / (b - a) * ph;
  const unit = p === 'temp' ? '°' : p === 'rain' ? '%' : p === 'tide' ? ' m' : '';
  const color = p === 'temp' ? 'var(--temp)' : p === 'wind' ? 'var(--wind)' : p === 'tide' ? 'var(--tide)' : '#fff';
  const halo = ' stroke="#014867" stroke-width="3" paint-order="stroke"';
  let out = '';
  // The good and fair hours, as in the all-lines view.
  idx.forEach((i, k) => { const lv = M.g[i].lv; if (lv > 0) { const c = lv === 2 ? '153,235,170' : '255,155,66'; out += '<rect x="' + (k * cell).toFixed(2) + '" y="' + top + '" width="' + (cell + 0.3).toFixed(2) + '" height="' + ph + '" fill="rgba(' + c + ',' + (lv === 2 ? 0.2 : 0.25) + ')"/><rect x="' + (k * cell).toFixed(2) + '" y="' + top + '" width="' + (cell + 0.3).toFixed(2) + '" height="4" fill="rgb(' + c + ')"/>'; } });
  // Grid and y axis.
  const ticks = []; for (let v = a; v <= b + step / 1000; v += step) ticks.push(+v.toFixed(6));
  ticks.forEach(v => { out += '<line x1="0" x2="' + W + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" stroke="rgba(255,255,255,.12)"/>'; });
  // The series.
  if (p === 'rain') idx.forEach((i, k) => { const r = val(i); if (r > 0) out += '<rect x="' + (k * cell + cell * 0.18).toFixed(1) + '" y="' + Y(r).toFixed(1) + '" width="' + (cell * 0.64).toFixed(1) + '" height="' + (Y(0) - Y(r)).toFixed(1) + '" fill="rgba(255,255,255,.75)"/>'; });
  else {
    let path = '', pen = false; idx.forEach((i, k) => { const v = val(i); if (v == null) { pen = false; return; } path += (pen ? 'L' : 'M') + X(k).toFixed(1) + ' ' + Y(v).toFixed(1) + ' '; pen = true; });
    if (p === 'tide' && path) out += '<path d="' + path + 'L' + X(n - 1).toFixed(1) + ' ' + (top + ph) + ' L' + X(0).toFixed(1) + ' ' + (top + ph) + ' Z" fill="rgba(165,221,254,.2)"/>';
    out += '<path d="' + path + '" fill="none" stroke="' + color + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  // Cut-offs, labelled at the right; labels that would overlap are nudged apart.
  let lastY = -99;
  cuts.slice().sort((x, y) => y[0] - x[0]).forEach(([v, kind, label]) => {
    if (v < a || v > b) return;
    const y = Y(v), c = kind === 'good' ? 'var(--good)' : 'var(--fair)';
    out += '<line x1="0" x2="' + W + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="' + c + '" stroke-width="1.5" stroke-dasharray="5 4"/>';
    let ly = y - 4; if (ly - lastY < 13) ly = lastY + 13; lastY = ly;
    out += '<text x="' + (W - 4) + '" y="' + ly.toFixed(1) + '" fill="' + c + '" font-size="11" font-weight="600" text-anchor="end"' + halo + '>' + esc(label) + '</text>';
  });
  // Axis labels on the left, over everything so they stay readable.
  ticks.forEach((v, k) => { if (k === 0 && p !== 'rain') return; const t = (step < 1 ? v.toFixed(step < 0.1 ? 2 : 1) : Math.round(v)) + (k === ticks.length - 1 ? unit + (p === 'wind' ? ' km/h' : '') : ''); out += '<text x="4" y="' + (k === ticks.length - 1 ? Y(v) + 13 : Y(v) - 3).toFixed(1) + '" fill="var(--soft)" font-size="11"' + halo + '>' + esc(String(t).replace('-0.0', '0.0')) + '</text>'; });
  const k0 = idx.indexOf(M.now);
  if (k0 >= 0) { const x = X(k0) - cell / 2 + ((Date.now() / 1000 - D.t[M.now]) / 3600) * cell; out += '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + top + '" y2="' + (top + ph) + '" stroke="#fff" stroke-width="1.5" stroke-dasharray="3 3"/>'; }
  idx.forEach((i, k) => { const h = M.hours[i].h; if (h % 3 === 0 && k > 0 && k < n - 1) out += '<text x="' + (k * cell).toFixed(1) + '" y="' + (H - 6) + '" fill="var(--muted)" font-size="11" text-anchor="middle">' + esc(hourTxt(M, D.t[i])) + '</text>'; });
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  svg.innerHTML = out;
}

// ---------- overview: 1 to 5 days at a glance ----------
const spanDays = () => M.days.slice(0, Math.max(1, Math.min(7, Math.round(S.span) || 3, M.days.length)));
function renderOverview() {
  const days = spanDays(), span = days.length, idx = days.flatMap(d => d.idx), D = M.D, from = Math.max(0, M.now);
  $('seg').querySelectorAll('button').forEach(b => { b.setAttribute('aria-pressed', String(+b.dataset.n === span)); b.disabled = +b.dataset.n > M.days.length; });
  const left = idx.filter(i => i >= from), good = left.filter(i => M.g[i].lv === 2).length, fair = left.filter(i => M.g[i].lv === 1).length;
  const when = span === 1 ? 'Today' : 'Today to ' + dayName(M, days[span - 1], 'short').replace('Tomorrow', 'tomorrow');
  $('osub').textContent = when + ': ' + (good || fair ? good + ' good ' + (good === 1 ? 'hour' : 'hours') + ' to come' + (fair ? ', ' + fair + ' fair' : '') : 'no good or fair hours to come');
  const tv = idx.map(i => D.tide[i]).filter(x => x != null);
  $('okey').innerHTML = '<span style="color:var(--temp)">Air ' + range(idx.map(i => D.temp[i]), '°') + '</span><span style="color:var(--wind)">Wind ' + range(idx.map(i => D.wind[i]), ' km/h') + '</span><span style="color:var(--tide)">Tide' + (tv.length ? ' ' + m1(Math.min(...tv)).replace(' m', '') + ' to ' + m1(Math.max(...tv)) : ' –') + '</span><span style="color:var(--soft)">Bars: rain</span>';
  const ax = $('oaxis');
  if (span === 1) { ax.hidden = true; }
  else {
    ax.hidden = false;
    ax.style.gridTemplateColumns = days.map(d => d.idx.length + 'fr').join(' ');
    ax.innerHTML = days.map(d => '<span>' + esc(d.n === 0 ? 'Today' : F(D.zone, { weekday: span > 3 ? 'short' : 'long' }).format((M.hours[d.idx[0]].t + 43200) * 1000)) + '</span>').join('');
  }
  drawOverview();
}
function drawOverview() { if (M) { const days = spanDays(); chartInto($('ochart'), days.flatMap(d => d.idx), days.length > 1, days.length === 1); } }
document.querySelectorAll('#seg button').forEach(b => b.onclick = () => { S.span = +b.dataset.n; save(); renderOverview(); });
// Tap a day on the overview to open it below.
$('ochart').onclick = e => {
  if (!M) return; const idx = spanDays().flatMap(d => d.idx), svg = $('ochart');
  const k = Math.max(0, Math.min(idx.length - 1, Math.floor(e.offsetX / (svg.clientWidth || 1) * idx.length)));
  S.day = M.hours[idx[k]].d; renderDays(); renderDetail(); $('detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
};
new ResizeObserver(() => { drawOverview(); drawChart(); }).observe(document.querySelector('main'));

// ---------- loading ----------
let busy = false;
async function load(force) {
  if (busy) return;
  const fresh = S.cache && S.cache.key === placeKey(S.place) && Date.now() - S.cache.data.at < 20 * 60000;
  if (fresh && !force) { status('Updated ' + ago(S.cache.data.at)); return; }
  busy = true; $('refreshBtn').classList.add('spin'); status('Updating…');
  try {
    const data = await fetchForecast(S.place);
    S.cache = { key: placeKey(S.place), data }; save(); render(); status('Updated just now');
  } catch (e) {
    const have = S.cache && S.cache.key === placeKey(S.place);
    status(have ? (navigator.onLine ? "Couldn't update. " : 'Offline. ') + 'Showing the forecast from ' + ago(S.cache.data.at) + '.' : (navigator.onLine ? e.message : 'Offline, and no saved forecast for this place yet.'), true);
  } finally { busy = false; $('refreshBtn').classList.remove('spin'); }
}

function setPlace(p) {
  S.place = p; S.day = 0;
  S.recent = [p, ...S.recent.filter(x => placeKey(x) !== placeKey(p))].slice(0, 6);
  save(); render(); load(true);
}

// ---------- place search ----------
const sDlg = $('searchDlg');
const listPlaces = (items, fromApi) => {
  $('results').innerHTML = items.length ? items.map((p, k) => {
    const label = fromApi ? [p.name, p.admin1, p.country].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i) : p.label.split(', ');
    return '<li><button data-k="' + k + '">' + esc(label[0]) + '<small>' + esc(label.slice(1).join(', ') || (fromApi ? '' : 'Recent')) + '</small></button></li>';
  }).join('') : '<li class="empty" style="padding:20px 0">No places found</li>';
  $('results').querySelectorAll('button').forEach(b => b.onclick = () => {
    const p = items[+b.dataset.k];
    setPlace(fromApi ? { label: [p.name, p.admin1 || p.country].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', '), lat: +p.latitude, lon: +p.longitude } : p);
    sDlg.close();
  });
};
$('placeBtn').onclick = () => { $('q').value = ''; listPlaces(S.recent, false); sDlg.showModal(); };
$('searchForm').onsubmit = async e => {
  e.preventDefault(); const q = $('q').value.trim(); if (!q) return;
  $('results').innerHTML = '<li class="empty" style="padding:20px 0">Searching…</li>';
  try { listPlaces(await geocode(q), true); } catch (err) { $('results').innerHTML = '<li class="empty" style="padding:20px 0">' + esc(navigator.onLine ? err.message : 'Search needs a connection') + '</li>'; }
};
$('hereBtn').onclick = () => {
  if (!navigator.geolocation) return;
  $('hereBtn').textContent = 'Finding you…';
  navigator.geolocation.getCurrentPosition(pos => {
    $('hereBtn').textContent = 'Use my location';
    setPlace({ label: 'My location', lat: pos.coords.latitude, lon: pos.coords.longitude }); sDlg.close();
  }, () => { $('hereBtn').textContent = "Couldn't get your location"; }, { timeout: 10000 });
};

// ---------- limits ----------
const setDlg = $('setDlg');
const FIELDS = [
  ['Earliest start', 'hour, 24 h clock', 'from', null],
  ['Finish by', 'hour, 24 h clock', 'until', null],
  ['Air, at least', '°C', 'tempLo', 'tempFairLo'],
  ['Air, at most', '°C', 'tempHi', 'tempFairHi'],
  ['Wind, at most', 'km/h', 'windMax', 'windFair'],
  ['Rain chance, at most', '%', 'rainMax', 'rainFair'],
  ['Tide above the lowest', "% of the day's range", 'lowShare', 'lowFair'],
];
const fillSettings = lim => {
  $('setGrid').innerHTML = '<span></span><span class="h">Good</span><span class="h">Fair</span>' + FIELDS.map(([name, unit, a, b]) =>
    '<label for="f-' + a + '">' + name + '<small>' + unit + '</small></label><input id="f-' + a + '" name="' + a + '" type="number" inputmode="decimal" step="any" value="' + lim[a] + '">'
    + (b ? '<input id="f-' + b + '" name="' + b + '" type="number" inputmode="decimal" step="any" value="' + lim[b] + '" aria-label="' + name + ', fair">' : '<span></span>')).join('');
};
$('settingsBtn').onclick = () => { fillSettings(S.lim); setDlg.showModal(); };
$('resetSet').onclick = () => fillSettings(DEF);
$('setForm').onsubmit = e => {
  e.preventDefault();
  const lim = { ...S.lim };
  new FormData(e.target).forEach((v, k) => { const x = parseFloat(v); if (isFinite(x)) lim[k] = x; });
  lim.from = Math.max(0, Math.min(23, Math.round(lim.from))); lim.until = Math.max(lim.from + 1, Math.min(24, Math.round(lim.until)));
  S.lim = lim; save(); setDlg.close(); render();
};
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));

// ---------- start ----------
$('refreshBtn').onclick = () => load(true);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { render(); load(false); } });
window.addEventListener('online', () => load(false));
setInterval(() => { if (document.visibilityState === 'visible' && M) { renderTop(); drawOverview(); } }, 5 * 60000);
render();
if (S.cache && S.cache.key === placeKey(S.place)) status('Updated ' + ago(S.cache.data.at));
load(false);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
window.kayak = { setPlace, lim: () => S.lim };
// Ask the browser to keep this app's saved data even when the phone is low on space.
if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then(p => p || navigator.storage.persist()).catch(() => {});
}
