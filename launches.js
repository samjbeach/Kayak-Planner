// Kayak Planner — launch spots (beta).
// Candidates come from OpenStreetMap (slipways and paddle put-ins) and, when present, data/boat-ramps.json (Transport for NSW).
// Your own spots and your verdicts (checked / paddled / not for me, tide needed, notes) are the source of truth and stay on this phone.
// To switch the whole feature off, remove the launches.js <script> tag from index.html.
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEY = 'kayak-launches', WKEY = 'kayak-water';
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const STATUS = [['candidate', 'To check'], ['checked', 'Checked'], ['paddled', 'Paddled'], ['no', 'Not for me']];
const TIDE = [['any', 'Any tide'], ['mid', 'Mid tide or higher'], ['high', 'High tide only']];
const MARKS = [['launch', 'Launch spot'], ['stop', 'Stop or landmark'], ['hazard', 'Hazard']];
const markOf = s => (s.src === 'mine' ? (mine[s.id] && mine[s.id].mark) || s.mark || 'launch' : 'launch');
const SRC = { osm: 'OpenStreetMap', tfnsw: 'Transport for NSW boat ramp (© TfNSW, CC BY 4.0)', mine: 'Your spot' };

let mine = {}, water = {};
try { mine = (JSON.parse(localStorage.getItem(KEY) || '{}').spots) || {}; } catch (e) {}
try { water = JSON.parse(localStorage.getItem(WKEY) || '{}'); } catch (e) {}
// Saving is explicit now. Spots that used to count as saved (notes, pin, group, checked or paddled) keep their place.
for (const r of Object.values(mine)) if (!('saved' in r)) r.saved = r.src === 'mine' || !!(r.pinned || r.group || (r.notes || '').trim() || r.status === 'checked' || r.status === 'paddled');
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ v: 1, spots: mine })); } catch (e) {} window.dispatchEvent(new Event('kayak-data-changed')); };
const saveWater = () => { try { localStorage.setItem(WKEY, JSON.stringify(water)); } catch (e) {} };

let map, api, layer, note, osm = {}, ramps = {}, openId = null;
const asked = new Set();

// ---------- the spots ----------
const all = () => {
  const out = { ...ramps };
  // Skip OpenStreetMap slipways that duplicate an official ramp.
  const rl = Object.values(ramps);
  for (const s of Object.values(osm)) if (!rl.some(r => L.latLng(r.lat, r.lon).distanceTo([s.lat, s.lon]) < 60)) out[s.id] = s;
  for (const r of Object.values(mine)) out[r.id] = { ...(out[r.id] || {}), ...r };
  return out;
};
const statusOf = s => (mine[s.id] && mine[s.id].status) || 'candidate';
const record = s => mine[s.id] || (mine[s.id] = { id: s.id, src: s.src, name: s.name, kind: s.kind, info: s.info || [], lat: s.lat, lon: s.lon, status: 'candidate', tide: s.tide || 'any', notes: '', saved: false });

function draw() {
  if (!layer) return;
  layer.clearLayers();
  for (const s of Object.values(all())) {
    const st = statusOf(s), mk = markOf(s);
    const style = mk === 'hazard' ? { radius: 8, weight: 3, color: '#003A54', fillColor: '#FF8F8F', fillOpacity: 1 }
      : mk === 'stop' ? { radius: 7, weight: 3, color: '#003A54', fillColor: '#A5DDFE', fillOpacity: 1 }
      : st === 'no' ? { radius: 4, color: '#6b8794', weight: 1, fillColor: '#6b8794', fillOpacity: 0.7 }
      : { radius: s.paddle ? 9 : 8, weight: s.paddle ? 4 : 3, color: st === 'candidate' ? (s.paddle ? '#99EBAA' : s.src === 'tfnsw' ? '#A5DDFE' : '#C8DBE3') : '#003A54',
          fillColor: st === 'paddled' ? '#99EBAA' : st === 'checked' ? '#FED48C' : '#003A54', fillOpacity: 1, opacity: s.private ? 0.5 : 1 };
    L.circleMarker([s.lat, s.lon], { ...style, bubblingMouseEvents: false })
      .on('click', e => { L.DomEvent.stop(e); if (api.isDrawing()) api.tap(e); else openCard(s.id); })
      .addTo(layer);
  }
}

// ---------- OpenStreetMap candidates, fetched for the area in view ----------
const cell = 0.1;
async function fetchArea() {
  if (!map.hasLayer(layer)) return;
  const z = map.getZoom();
  note.update(z < 11 ? 'Zoom in to load launch spots from OpenStreetMap' : '');
  if (z < 11) return;
  const b = map.getBounds(), cells = [];
  for (let la = Math.floor(b.getSouth() / cell); la <= Math.floor(b.getNorth() / cell); la++)
    for (let lo = Math.floor(b.getWest() / cell); lo <= Math.floor(b.getEast() / cell); lo++) cells.push(la + ',' + lo);
  const need = cells.filter(c => !asked.has(c));
  if (!need.length || need.length > 30) return;
  need.forEach(c => asked.add(c));
  const nums = need.map(c => c.split(',').map(Number));
  const s = Math.min(...nums.map(n => n[0])) * cell, n = (Math.max(...nums.map(n => n[0])) + 1) * cell;
  const w = Math.min(...nums.map(n => n[1])) * cell, e = (Math.max(...nums.map(n => n[1])) + 1) * cell;
  const bb = [s, w, n, e].map(v => v.toFixed(4)).join(',');
  const q = '[out:json][timeout:25];(nwr["leisure"="slipway"](' + bb + ');nwr["canoe"~"put_in"](' + bb + ');nwr["waterway"="access_point"](' + bb + '););out center tags;';
  try {
    const r = await fetch(OVERPASS, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    for (const el of data.elements || []) {
      const lat = el.lat ?? (el.center && el.center.lat), lon = el.lon ?? (el.center && el.center.lon), t = el.tags || {};
      if (lat == null || lon == null) continue;
      const kind = /put_in/.test(t.canoe || '') ? 'Paddle put-in' : t.waterway === 'access_point' ? 'Water access point' : 'Slipway';
      const info = [];
      if (t.access === 'private' || t.access === 'no') info.push('Marked private in OpenStreetMap');
      if (t.surface) info.push('Surface: ' + t.surface);
      if (t.fee === 'yes') info.push('Fee may apply');
      if (t.description) info.push(t.description.slice(0, 200));
      osm['osm:' + el.type + '/' + el.id] = { id: 'osm:' + el.type + '/' + el.id, src: 'osm', name: t.name || kind, kind, info, lat, lon, private: info[0] && info[0].startsWith('Marked private') };
    }
    note.update('');
    draw();
  } catch (err) {
    need.forEach(c => asked.delete(c));   // try again next time the map moves
    note.update("Couldn't load OpenStreetMap spots. Move the map to retry.");
  }
}

// ---------- official ramps, if the data file is present ----------
async function loadRamps() {
  try {
    const r = await fetch('data/boat-ramps.json');
    if (!r.ok) return;
    for (const x of await r.json()) {
      const paddle = /passive/i.test(x.access || '');
      ramps['tfnsw:' + x.id] = { id: 'tfnsw:' + x.id, src: 'tfnsw', name: x.name, kind: paddle ? 'Paddle craft only' : 'Boat ramp', lat: x.lat, lon: x.lon, paddle,
        waterName: x.water, waterKind: waterKindOf(x.water),
        info: [paddle ? 'Paddle craft only: no motor boats' : x.access && 'Launch access: ' + x.access, x.condition && 'Condition: ' + x.condition, x.facilities && x.facilities.length && 'Facilities: ' + x.facilities.join(', '), x.authority && 'Managed by ' + x.authority].filter(Boolean),
        tide: /^high tide only/i.test(x.access || '') ? 'high' : /mid to high/i.test(x.access || '') ? 'mid' : 'any' };
    }
    draw();
  } catch (e) {}
}

// ---------- water type around a spot ----------
// Official ramps name their waterway, which beats guessing from map shapes.
function waterKindOf(name) {
  const n = String(name || '');
  if (/ocean|botany bay|broken bay/i.test(n)) return 'open';
  if (/harbour|pittwater/i.test(n)) return 'unclear';
  if (/river|creek|lake|lagoon|broadwater|dam|water|inlet|canal|basin/i.test(n)) return 'sheltered';
  return 'unclear';
}
async function checkWater(s) {
  if (s.src === 'tfnsw' && s.waterName) return { kind: s.waterKind, text: s.waterName + (s.waterKind === 'open' ? ' (open water)' : s.waterKind === 'unclear' ? ' (harbour or bay: check exposure)' : '') };
  if (water[s.id]) return water[s.id];
  const ll = s.lat.toFixed(5) + ',' + s.lon.toFixed(5);
  const q = '[out:json][timeout:15];(way(around:250,' + ll + ')["waterway"~"^(river|stream|canal|tidal_channel)$"];nwr(around:250,' + ll + ')["natural"="water"];nwr(around:300,' + ll + ')["natural"="beach"];way(around:250,' + ll + ')["natural"="coastline"];);out tags;';
  const r = await fetch(OVERPASS, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const els = (await r.json()).elements || [], tags = els.map(e => e.tags || {});
  const river = tags.find(t => /^(river|stream|canal|tidal_channel)$/.test(t.waterway || '') || /^(river|canal|stream|stream_pool)$/.test(t.water || ''));
  const lake = tags.find(t => t.natural === 'water' && /^(lake|lagoon|reservoir|pond|oxbow|basin)$/.test(t.water || ''));
  const beach = tags.some(t => t.natural === 'beach'), coast = tags.some(t => t.natural === 'coastline');
  const res = river ? { kind: 'sheltered', text: 'River or creek' + (river.name ? ': ' + river.name : '') }
    : lake ? { kind: 'sheltered', text: 'Lake or lagoon' + (lake.name ? ': ' + lake.name : '') }
    : beach ? { kind: 'open', text: 'Beach or open shore' }
    : coast ? { kind: 'unclear', text: 'Harbour, bay or estuary shore' }
    : { kind: 'unclear', text: 'No water features mapped nearby' };
  water[s.id] = res; saveWater();
  return res;
}

// ---------- launch windows: when there's enough water, within your paddling hours ----------
const MARINE = 'https://marine-api.open-meteo.com/v1/marine';
const tides = {};
async function tideFor(s) {
  const k = s.lat.toFixed(3) + ',' + s.lon.toFixed(3), c = tides[k];
  if (c && Date.now() - c.at < 3600000) return c;
  const r = await fetch(MARINE + '?latitude=' + s.lat.toFixed(4) + '&longitude=' + s.lon.toFixed(4) + '&hourly=sea_level_height_msl&forecast_days=3&timezone=auto&timeformat=unixtime');
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  return (tides[k] = { at: Date.now(), zone: d.timezone, t: (d.hourly && d.hourly.time) || [], v: (d.hourly && d.hourly.sea_level_height_msl) || [] });
}
function windowsOf(td, need, lim) {
  const thr = need === 'high' ? 0.75 : 0.5, now = Date.now() / 1000;
  const kf = new Intl.DateTimeFormat('en-CA', { timeZone: td.zone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const hf = new Intl.DateTimeFormat('en-GB', { timeZone: td.zone, hour: '2-digit', hourCycle: 'h23' });
  const lab = new Intl.DateTimeFormat(navigator.language || 'en-AU', { timeZone: td.zone, hour: 'numeric' });
  const wd = new Intl.DateTimeFormat(navigator.language || 'en-AU', { timeZone: td.zone, weekday: 'short' });
  const hr = t => lab.format(t * 1000).replace(/\s/g, '').toLowerCase();
  const days = [];
  td.t.forEach((t, i) => { const key = kf.format(t * 1000); let d = days[days.length - 1]; if (!d || d.key !== key) days.push(d = { key, idx: [] }); d.idx.push(i); });
  return days.map((d, n) => {
    const v = d.idx.map(i => td.v[i]).filter(x => x != null);
    if (!v.length) return null;
    const lo = Math.min(...v), hi = Math.max(...v), runs = []; let a = -1;
    d.idx.concat([-1]).forEach(i => {
      const ok = i >= 0 && td.v[i] != null && hi > lo && (td.v[i] - lo) / (hi - lo) >= thr && td.t[i] + 3600 > now && (() => { const h = +hf.format(td.t[i] * 1000) % 24; return h >= lim.from && h < lim.until; })();
      if (ok && a < 0) a = i; if (!ok && a >= 0) { runs.push(hr(td.t[a]) + '–' + hr(td.t[i - 1] + 3600)); a = -1; }
    });
    return { day: n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : wd.format((td.t[d.idx[0]] + 43200) * 1000), runs };
  }).filter(Boolean);
}
function showWindows(s, need) {
  const el = $('lsWin'); if (!el) return;
  if (need !== 'mid' && need !== 'high') { el.innerHTML = ''; return; }
  const lim = (window.kayak && window.kayak.lim && window.kayak.lim()) || { from: 7, until: 16 };
  el.textContent = 'Working out launch windows…';
  tideFor(s).then(td => {
    if ($('lsWin') !== el) return;
    const w = windowsOf(td, need, lim);
    if (!w.length) { el.textContent = 'No tide data for this spot. Check the tide table before you go.'; return; }
    el.innerHTML = '<b style="color:var(--ink)">Enough water to launch</b> (' + esc(need === 'high' ? 'high tide' : 'mid tide or higher') + ', ' + lim.from + ':00–' + lim.until + ':00)<br>'
      + w.map(x => esc(x.day) + ': ' + (x.runs.length ? '<span style="color:var(--good)">' + esc(x.runs.join(', ')) + '</span>' : 'none')).join('<br>');
  }).catch(() => { if ($('lsWin') === el) el.textContent = "Couldn't get the tide forecast right now."; });
}

// ---------- the card ----------
function openCard(id) {
  const s = all()[id]; if (!s) return;
  api.closeRoute();
  openId = id;
  const rec = mine[id] || {}, card = api.card, st = statusOf(s), mk = markOf(s), isL = mk === 'launch';
  card.dataset.owner = 'launch';
  card.innerHTML = '<button class="icon x" id="lsX" aria-label="Close">✕</button>'
    + (s.src === 'mine' ? '<input id="lsName" maxlength="80" value="' + esc(s.name) + '" aria-label="Spot name" style="font-size:18px;font-weight:700;margin:0 40px 6px 0;width:calc(100% - 40px)">' : '<h2>' + esc(s.name) + '</h2>')
    + (s.src === 'mine' ? '<select id="lsMark" aria-label="Marker type" style="margin:2px 0 4px">' + MARKS.map(([k, v]) => '<option value="' + k + '"' + (k === mk ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>' : '<div class="stat">' + esc(SRC[s.src] + (s.kind && s.kind !== 'Boat ramp' ? ' · ' + s.kind : '')) + '</div>')
    + (s.info && s.info.length ? '<div class="msg">' + s.info.map(esc).join('<br>') + '</div>' : '')
    + (isL ? '<div class="msg" id="lsWater">Checking the water around here…</div>'
    + '<div class="chips tight" id="lsStatus" role="group" aria-label="Your verdict" style="padding:12px 0 4px">' + STATUS.map(([k, v]) => '<button data-s="' + k + '" aria-pressed="' + (k === st) + '">' + v + '</button>').join('') + '</div>'
    + '<label class="field" style="margin-top:8px"><span>Tide needed to launch</span><select id="lsTide">' + TIDE.map(([k, v]) => '<option value="' + k + '"' + ((rec.tide || s.tide || 'any') === k ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label>'
    + '<div class="msg" id="lsWin" style="margin:-4px 0 12px"></div>' : '<div style="height:10px"></div>')
    + '<label class="field"><span>Notes</span><textarea id="lsNotes" maxlength="4000" placeholder="' + (mk === 'hazard' ? 'What it is, and when it matters (low tide, swell)…' : mk === 'stop' ? 'What is here: beach, toilets, café, shade…' : 'Parking, the carry to the water, mud at low tide…') + '" style="min-height:80px">' + esc(rec.notes || '') + '</textarea></label>'
    + '<div class="row">' + (s.src !== 'mine' ? '<button class="btn alt" id="lsSave" aria-pressed="' + !!rec.saved + '">' + (rec.saved ? '★ Saved' : '☆ Save') + '</button>' : '') + '<button class="btn" id="lsFc">Forecast here</button><a class="btn alt" style="text-decoration:none" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&amp;destination=' + (+s.lat).toFixed(6) + ',' + (+s.lon).toFixed(6) + '">Directions</a><button class="btn alt" id="lsRoute">Route from here</button>'
    + (s.src === 'mine' ? '<button class="btn alt" id="lsDel" style="color:var(--bad)">Delete</button>' : '') + '</div>';
  card.hidden = false; api.fabs.hidden = true;
  $('lsX').onclick = closeCard;
  const markSaved = on => { const b = $('lsSave'); if (b) { b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '★ Saved' : '☆ Save'; } };
  if ($('lsSave')) $('lsSave').onclick = () => { const r = record(s), on = !r.saved; r.saved = on; if (!on) r.pinned = false; r.updated = Date.now(); save(); markSaved(on); };
  if ($('lsMark')) $('lsMark').onchange = e => { record(s).mark = e.target.value; record(s).updated = Date.now(); save(); draw(); openCard(id); };
  if ($('lsStatus')) $('lsStatus').querySelectorAll('button').forEach(b => b.onclick = () => {
    record(s).status = b.dataset.s; record(s).updated = Date.now(); if (b.dataset.s === 'paddled') { record(s).paddledAt = Date.now(); record(s).saved = true; markSaved(true); } save(); draw();
    $('lsStatus').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  });
  if ($('lsTide')) $('lsTide').onchange = e => { record(s).tide = e.target.value; record(s).updated = Date.now(); save(); showWindows(s, e.target.value); };
  $('lsNotes').oninput = e => { const r = record(s); r.notes = e.target.value; r.updated = Date.now(); if (r.notes.trim() && !r.saved) { r.saved = true; markSaved(true); } save(); };
  if ($('lsName')) $('lsName').onchange = e => { record(s).name = e.target.value.trim() || 'My spot'; save(); draw(); };
  $('lsFc').onclick = () => api.forecastAt(s.lat, s.lon, (mine[id] && mine[id].name) || s.name, (mine[id] && mine[id].tide) || s.tide || 'any');
  if (isL) showWindows(s, rec.tide || s.tide || 'any');
  $('lsRoute').onclick = () => { closeCard(); api.startDraw(L.latLng(s.lat, s.lon)); };
  if ($('lsDel')) $('lsDel').onclick = () => { if (confirm('Delete this spot and its notes?')) { delete mine[id]; save(); closeCard(); draw(); } };
  if (isL) checkWater(s).then(w => { if (openId === id && $('lsWater')) { $('lsWater').textContent = 'Water: ' + w.text + (s.src === 'tfnsw' ? '' : ' (from map data)'); $('lsWater').style.color = w.kind === 'sheltered' ? 'var(--good)' : w.kind === 'open' ? 'var(--fair)' : ''; } })
    .catch(() => { if (openId === id && $('lsWater')) $('lsWater').textContent = "Couldn't check the water type right now."; });
}

function closeCard() {
  const card = api && api.card;
  if (!card || card.hidden || card.dataset.owner !== 'launch') return false;
  card.hidden = true; api.fabs.hidden = false; openId = null;
  return true;
}

// ---------- adding and learning spots ----------
const newId = () => 'mine:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function add(ll) {
  const id = newId();
  mine[id] = { id, src: 'mine', name: 'My spot', mark: 'launch', saved: true, kind: '', info: [], lat: +ll.lat.toFixed(6), lon: +ll.lng.toFixed(6), status: 'checked', tide: 'any', notes: '', updated: Date.now() };
  save(); draw(); openCard(id);
  setTimeout(() => { const n = $('lsName'); if (n) { n.focus(); n.select(); } }, 50);
}
// A real trip's start point: mark the nearest spot within 150 m as paddled, or add one.
function fromTrack(name, start) {
  let best = null, d = 151;
  for (const s of Object.values(all())) { const x = L.latLng(s.lat, s.lon).distanceTo(start); if (x < d) { d = x; best = s; } }
  if (best) { const r = record(best); r.status = 'paddled'; r.saved = true; r.updated = r.paddledAt = Date.now(); save(); draw(); return best.name; }
  const id = newId();
  mine[id] = { id, src: 'mine', name: 'Launch for ' + (name || 'a trip'), kind: '', info: [], lat: +start[0].toFixed(6), lon: +start[1].toFixed(6), status: 'paddled', mark: 'launch', tide: 'any', notes: '', updated: Date.now(), paddledAt: Date.now() };
  save(); draw(); return mine[id].name;
}

// ---------- hooks for map.js ----------
window.launches = {
  init(m, a) {
    map = m; api = a; layer = L.layerGroup();
    note = L.control({ position: 'bottomleft' });
    note.onAdd = () => { const d = L.DomUtil.create('div'); d.style.cssText = 'background:var(--deep);color:var(--soft);font-size:13px;padding:6px 10px;border-radius:10px;margin-bottom:24px;display:none'; return d; };
    note.update = t => { const d = note.getContainer && note.getContainer(); if (d) { d.textContent = t; d.style.display = t ? 'block' : 'none'; } };
    note.addTo(map);
    map.on('moveend', () => setTimeout(fetchArea, 400));
    map.on('overlayadd', e => { if (e.layer === layer) fetchArea(); });
    map.on('overlayremove', e => { if (e.layer === layer) { note.update(''); closeCard(); } });
    loadRamps(); draw();
    return layer;
  },
  start() { fetchArea(); },
  add, fromTrack, closeCard,
  // For the Saved tab: your own markers, and any other spot you've given a verdict, notes, a group or a pin.
  saved: () => Object.values(mine).filter(r => r.src === 'mine' || r.saved)
    .map(r => ({ id: r.id, type: 'spot', src: r.src, srcName: SRC[r.src] || '', mark: r.src === 'mine' ? r.mark || 'launch' : 'launch', name: r.name, notes: r.notes || '', group: r.group || '', pinned: !!r.pinned,
      updated: r.updated || 0, status: r.status || 'candidate', statusName: (STATUS.find(x => x[0] === (r.status || 'candidate')) || [])[1], tide: r.tide || 'any', paddledAt: r.paddledAt || 0, lat: r.lat, lon: r.lon, water: water[r.id] || null })),
  update(id, patch) { const r = mine[id]; if (!r) return; Object.assign(r, patch, { updated: Date.now() }); if (patch.status === 'paddled') { r.paddledAt = Date.now(); r.saved = true; } if (patch.pinned || patch.group || (patch.notes || '').trim()) r.saved = true; save(); draw(); },
  // Your own markers are deleted; other spots just leave the Saved list and keep your verdict and notes on the map.
  remove(id) { if (openId === id) closeCard(); const r = mine[id]; if (!r) return; if (r.src === 'mine') delete mine[id]; else { r.saved = false; r.pinned = false; r.updated = Date.now(); } save(); draw(); },
  open: id => openCard(id),
  STATUS, MARKS,
  changedSince: at => Object.values(mine).filter(r => (r.updated || 0) > at).length,
  // The tide a spot needs, for a forecast opened from it or from a route that starts there.
  needAt(lat, lon) {
    let best = null, d = 151;
    for (const s of Object.values(all())) { const x = L.latLng(s.lat, s.lon).distanceTo([lat, lon]); if (x < d) { d = x; best = s; } }
    return best ? ((mine[best.id] && mine[best.id].tide) || best.tide || null) : null;
  },
  export: () => ({ v: 1, spots: mine }),
  import(data) { if (data && data.spots && typeof data.spots === 'object') { for (const [k, v] of Object.entries(data.spots)) if (v && typeof v.lat === 'number' && typeof v.lon === 'number' && typeof k === 'string') mine[k] = v; save(); draw(); } },
};
}
