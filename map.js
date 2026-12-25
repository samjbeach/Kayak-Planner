// Kayak Planner — Map tab: base maps, sea marks, tap-to-draw routes, saved routes with notes, GPX in and out.
// Routes live in this browser's storage only (localStorage), with a JSON backup to download.
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const RKEY = 'kayak-routes', PKEY = 'kayak-map';
const NSW = '© State of New South Wales (Spatial Services, DCS)';
const START = { c: [-33.62, 151.28], z: 10 };   // Sydney to the Central Coast

let routes = [], prefs = { speed: 6, base: 'Street', seamarks: true, view: null };
try { routes = JSON.parse(localStorage.getItem(RKEY) || '[]'); } catch (e) {}
try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(PKEY) || '{}') }; } catch (e) {}
const saveRoutes = () => { try { localStorage.setItem(RKEY, JSON.stringify(routes)); window.dispatchEvent(new Event('kayak-data-changed')); return true; } catch (e) { alert("Couldn't save: this phone's storage for the app is full or blocked."); return false; } };
const savePrefs = () => { try { localStorage.setItem(PKEY, JSON.stringify(prefs)); } catch (e) {} };

// ---------- measuring ----------
const lengthM = pts => { let d = 0; for (let i = 1; i < pts.length; i++) d += L.latLng(pts[i - 1]).distanceTo(pts[i]); return d; };
const kmTxt = m => (m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km');
const timeTxt = m => { const min = Math.round(m / 1000 / prefs.speed * 60); if (min < 1) return '–'; const h = Math.floor(min / 60), r = min % 60; return h ? h + ' h' + (r ? ' ' + r + ' min' : '') : r + ' min'; };
const statTxt = pts => kmTxt(lengthM(pts)) + ' · ≈ ' + timeTxt(lengthM(pts)) + ' at ' + prefs.speed + ' km/h';
const round6 = ll => [Math.round(ll.lat * 1e6) / 1e6, Math.round(ll.lng * 1e6) / 1e6];
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---------- map ----------
let popupClosedAt = 0, map = null, routeLayer, drawLayer, meLayer, drawing = null, editingId = null, selectedId = null;

function init() {
  map = L.map('map', { zoomControl: false }).setView(prefs.view ? prefs.view.c : START.c, prefs.view ? prefs.view.z : START.z);
  const bases = {
    Street: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }),
    'NSW topo': L.tileLayer('https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Topo_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 16, attribution: NSW }),
    'NSW aerial': L.tileLayer('https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: NSW }),
  };
  const sea = L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 18, attribution: 'Sea marks © <a href="https://www.openseamap.org">OpenSeaMap</a>' });
  (bases[prefs.base] || bases.Street).addTo(map);
  if (prefs.seamarks) sea.addTo(map);
  const ctl = L.control.layers(bases, { 'Sea marks': sea }, { position: 'topright' }).addTo(map);
  if (window.launches) {
    const spots = window.launches.init(map, { card: $('routeCard'), fabs: $('fabs'), isDrawing: () => !!drawing, tap: e => onTap(e),
      closeRoute: () => { if (selectedId) select(null); }, forecastAt, startDraw: ll => startDraw(null, [ll]) });
    ctl.addOverlay(spots, 'Launch spots');
    if (prefs.launches !== false) { spots.addTo(map); window.launches.start(); }
  }
  map.attributionControl.setPrefix(false);
  map.on('baselayerchange', e => { prefs.base = e.name; savePrefs(); });
  map.on('overlayadd overlayremove', e => { const on = e.type === 'overlayadd'; if (e.name === 'Sea marks') prefs.seamarks = on; else if (e.name === 'Launch spots') prefs.launches = on; savePrefs(); });
  map.on('moveend', () => { const c = map.getCenter(); prefs.view = { c: [c.lat, c.lng], z: map.getZoom() }; savePrefs(); });
  map.on('click', onTap);
  // Leaflet closes an open popup just before the click arrives; remember when, so that tap only closes it.
  map.on('popupclose', () => { popupClosedAt = Date.now(); });
  routeLayer = L.layerGroup().addTo(map); drawLayer = L.layerGroup().addTo(map); meLayer = L.layerGroup().addTo(map);
  drawRoutes();
}

function drawRoutes() {
  if (!routeLayer) return;
  routeLayer.clearLayers();
  for (const r of routes) {
    if (drawing && r.id === editingId) continue;   // the route being edited is drawn by renderDraw
    const on = r.id === selectedId;
    const line = L.polyline(r.pts, { color: on ? '#FED48C' : '#A5DDFE', weight: on ? 6 : 4, opacity: on ? 1 : 0.85 });
    // A wider invisible line makes thin routes easy to tap.
    const hit = L.polyline(r.pts, { color: '#000', weight: 22, opacity: 0 });
    const tap = e => { L.DomEvent.stop(e); if (drawing) onTap(e); else select(r.id); };
    hit.on('click', tap);
    routeLayer.addLayer(line).addLayer(hit);
    routeLayer.addLayer(L.circleMarker(r.pts[0], { radius: on ? 7 : 5, color: '#003A54', weight: 2, fillColor: '#99EBAA', fillOpacity: 1 }).on('click', tap));
  }
}

function onTap(e) {
  if (drawing) { drawing.push(e.latlng); renderDraw(); return; }
  if (Date.now() - popupClosedAt < 400) return;
  if (window.launches && window.launches.closeCard()) return;
  if (selectedId) { select(null); return; }
  // A tap on open map: offer the forecast for that spot, or a route starting there.
  const ll = e.latlng;
  const pop = L.popup({ closeButton: true }).setLatLng(ll).setContent('<div class="pop"><button class="btn" data-act="here">Forecast here</button><button class="btn alt" data-act="start">Start a route here</button>' + (window.launches ? '<button class="btn alt" data-act="spot">☆ Save this spot</button>' : '') + '</div>').openOn(map);
  const el = pop.getElement();
  el.querySelector('[data-act=here]').onclick = () => { map.closePopup(); forecastAt(ll.lat, ll.lng, 'Spot on map, ' + ll.lat.toFixed(3) + ' ' + ll.lng.toFixed(3)); };
  el.querySelector('[data-act=start]').onclick = () => { map.closePopup(); startDraw(null, [ll]); };
  const sp = el.querySelector('[data-act=spot]'); if (sp) sp.onclick = () => { map.closePopup(); window.launches.add(ll); };
}

function forecastAt(lat, lon, label, tide) {
  const t = tide || (window.launches ? window.launches.needAt(lat, lon) : null);
  if (window.kayak && window.kayak.setPlace) window.kayak.setPlace({ label, lat, lon, ...(t === 'mid' || t === 'high' ? { tide: t } : {}) });
  show('forecast');
}

// ---------- drawing ----------
function startDraw(route, seed) {
  select(null);
  editingId = route ? route.id : null;
  drawing = route ? route.pts.map(p => L.latLng(p)) : (seed || []);
  $('drawbar').hidden = false; $('fabs').hidden = true;
  drawRoutes();
  renderDraw();
}

function renderDraw() {
  drawLayer.clearLayers();
  if (!drawing) return;
  const line = L.polyline(drawing, { color: '#FED48C', weight: 4, dashArray: '8 6' }).addTo(drawLayer);
  drawing.forEach((ll, i) => {
    const m = L.marker(ll, { draggable: true, keyboard: false, icon: L.divIcon({ className: 'vtx' + (i === 0 ? ' first' : ''), iconSize: [20, 20] }) }).addTo(drawLayer);
    m.on('drag', ev => { drawing[i] = ev.target.getLatLng(); line.setLatLngs(drawing); stat(); });
    m.on('dragend', renderDraw);
  });
  stat();
}

function stat() {
  const n = drawing.length;
  $('drawStat').textContent = n < 2 ? (n ? 'Tap the next point' : 'Tap the map to start') : statTxt(drawing);
  $('drawHint').textContent = n < 2 ? 'Tap to add points along the water. Drag a point to move it.' : drawing.length + ' points · drag any point to adjust';
  $('undoBtn').disabled = !n;
}

function endDraw() {
  drawing = null; editingId = null; drawLayer.clearLayers();
  $('drawbar').hidden = true; $('fabs').hidden = false; drawRoutes();
}

$('undoBtn').onclick = () => { if (drawing && drawing.length) { drawing.pop(); renderDraw(); } };
$('cancelDraw').onclick = () => { const id = editingId; endDraw(); if (id) select(id); };
$('doneDraw').onclick = () => {
  if (!drawing || drawing.length < 2) { $('drawStat').textContent = 'Add at least two points'; return; }
  const r = editingId ? routes.find(x => x.id === editingId) : null;
  $('rName').value = r ? r.name : ''; $('rNotes').value = r ? r.notes || '' : '';
  $('saveStat').textContent = statTxt(drawing);
  $('saveDlg').showModal();
};
$('saveForm').onsubmit = e => {
  e.preventDefault();
  const name = $('rName').value.trim() || 'Untitled route', notes = $('rNotes').value.trim(), pts = drawing.map(round6), now = Date.now();
  let r = editingId ? routes.find(x => x.id === editingId) : null;
  if (r) Object.assign(r, { name, notes, pts, updated: now });
  else { r = { id: newId(), name, notes, pts, created: now, updated: now }; routes.push(r); }
  if (!saveRoutes()) return;
  $('saveDlg').close(); endDraw(); select(r.id);
};

// ---------- a selected route ----------
function select(id, fit) {
  selectedId = id; drawRoutes();
  const r = routes.find(x => x.id === id), card = $('routeCard');
  if (!r) { card.hidden = true; $('fabs').hidden = !!drawing; return; }
  if (fit) map.fitBounds(L.latLngBounds(r.pts), { padding: [40, 40], maxZoom: 15 });
  const made = new Date(r.updated || r.created).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  card.innerHTML = '<button class="icon x" id="cardX" aria-label="Close">✕</button><h2>' + esc(r.name) + '</h2><div class="stat">' + esc(statTxt(r.pts)) + '</div>'
    + (r.notes ? '<p class="notes">' + esc(r.notes) + '</p>' : '<p class="notes" style="font-style:italic">No notes yet. Tap Edit to add some.</p>')
    + '<div class="msg">Saved ' + esc(made) + '</div>'
    + '<div class="row"><button class="btn" id="cardFc">Forecast at start</button><button class="btn alt" id="cardEdit">Edit</button><button class="btn alt" id="cardGpx">GPX</button><button class="btn alt" id="cardDel" style="color:var(--bad)">Delete</button></div>';
  card.hidden = false; card.dataset.owner = 'route'; $('fabs').hidden = true;
  $('cardX').onclick = () => select(null);
  $('cardFc').onclick = () => forecastAt(r.pts[0][0], r.pts[0][1], r.name);
  $('cardEdit').onclick = () => startDraw(r);
  $('cardGpx').onclick = () => download(fileName(r.name) + '.gpx', gpxOf(r), 'application/gpx+xml');
  $('cardDel').onclick = () => { if (confirm('Delete "' + r.name + '"? This can\u2019t be undone unless you have a backup.')) { routes = routes.filter(x => x.id !== r.id); saveRoutes(); select(null); } };
}

// ---------- saved routes list ----------
function listRoutes() { $('speed').value = prefs.speed; }
const openTools = () => { listRoutes(); backupState(); $('routesDlg').showModal(); };
$('routesBtn').onclick = () => show('saved');

// ---------- backups: what's changed since the last one, and a nudge when it's worth doing ----------
const BKEY = 'kayak-backup';
const lastBackup = () => { try { return +(JSON.parse(localStorage.getItem(BKEY) || '{}').at) || 0; } catch (e) { return 0; } };
function backupState() {
  const at = lastBackup(), n = routes.filter(r => (r.updated || r.created || 0) > at).length + (window.launches ? window.launches.changedSince(at) : 0);
  const days = at ? Math.floor((Date.now() - at) / 86400000) : null;
  const nudge = n >= 3 || (n > 0 && (days === null || days >= 7));
  ['routesBtn', 'tabSaved', 'savedTools'].forEach(k => $(k) && $(k).classList.toggle('nudge', nudge));
  $('bakOut').classList.toggle('alt', !nudge);
  const when = at ? (days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago') : 'never';
  $('ioMsg').textContent = 'Routes and launch spots are saved on this phone only. Last backup: ' + when + (n ? ' · ' + n + (n === 1 ? ' change' : ' changes') + ' since.' : ' · nothing new since.');
  if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then(p => { if (!p) $('ioMsg').textContent += ' Chrome may clear app data if your phone runs low on space, so backups matter.'; }).catch(() => {});
}
window.addEventListener('kayak-data-changed', backupState);
$('speed').onchange = () => { const v = parseFloat($('speed').value); if (v >= 1 && v <= 15) { prefs.speed = v; savePrefs(); listRoutes(); if (map && selectedId) select(selectedId); window.dispatchEvent(new Event('kayak-data-changed')); } };
$('newRoute').onclick = () => startDraw(null);

// ---------- files ----------
const fileName = s => (s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'route').slice(0, 60);
const xml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const gpxOf = r => '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Kayak Planner" xmlns="http://www.topografix.com/GPX/1/1">\n<rte>\n<name>' + xml(r.name) + '</name>\n'
  + (r.notes ? '<desc>' + xml(r.notes) + '</desc>\n' : '') + r.pts.map(([a, b]) => '<rtept lat="' + a + '" lon="' + b + '"/>').join('\n') + '\n</rte>\n</gpx>\n';
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// GPX in: tracks or routes; long recorded tracks are thinned to about 400 points.
function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error("That file isn't valid GPX.");
  let nodes = [...doc.getElementsByTagName('trkpt')];
  if (!nodes.length) nodes = [...doc.getElementsByTagName('rtept')];
  let pts = nodes.map(n => [+n.getAttribute('lat'), +n.getAttribute('lon')]).filter(([a, b]) => isFinite(a) && isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180);
  if (pts.length < 2) throw new Error('No track or route found in that file.');
  if (pts.length > 400) { const step = lengthM(pts) / 400, out = [pts[0]]; let since = 0;
    for (let i = 1; i < pts.length - 1; i++) { since += L.latLng(pts[i - 1]).distanceTo(pts[i]); if (since >= step) { out.push(pts[i]); since = 0; } }
    out.push(pts[pts.length - 1]); pts = out; }
  const nameEl = doc.querySelector('trk > name, rte > name, metadata > name'), descEl = doc.querySelector('trk > desc, rte > desc, metadata > desc');
  return { name: nameEl ? nameEl.textContent.trim().slice(0, 80) : '', notes: descEl ? descEl.textContent.trim().slice(0, 4000) : '', pts: pts.map(([a, b]) => [Math.round(a * 1e6) / 1e6, Math.round(b * 1e6) / 1e6]) };
}
const readFile = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error("Couldn't read that file.")); r.readAsText(f); });

$('gpxIn').onclick = () => $('gpxFile').click();
$('gpxFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const g = parseGpx(await readFile(f)), now = Date.now();
    const r = { id: newId(), name: g.name || f.name.replace(/\.gpx$/i, ''), notes: g.notes, pts: g.pts, created: now, updated: now };
    routes.push(r); if (!saveRoutes()) return;
    if (window.launches) window.launches.fromTrack(r.name, r.pts[0]);
    $('routesDlg').close(); show('map'); setTimeout(() => select(r.id, true), 0);
  } catch (err) { $('ioMsg').textContent = err.message; }
};
$('bakOut').onclick = () => { try { localStorage.setItem(BKEY, JSON.stringify({ at: Date.now() })); } catch (e) {} setTimeout(backupState, 0); download('Kayak Planner routes ' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify({ app: 'kayak-planner', v: 1, exported: new Date().toISOString(), routes, launches: window.launches ? window.launches.export() : undefined }, null, 1), 'application/json'); };
$('bakIn').onclick = () => $('bakFile').click();
$('bakFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const data = JSON.parse(await readFile(f)), list = Array.isArray(data) ? data : data.routes;
    if (!Array.isArray(list)) throw new Error("That isn't a Kayak Planner backup.");
    const ok = list.filter(r => r && typeof r.id === 'string' && Array.isArray(r.pts) && r.pts.length >= 2 && r.pts.every(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])))
      .map(r => ({ id: r.id, name: String(r.name || 'Untitled route').slice(0, 80), notes: String(r.notes || '').slice(0, 4000), pts: r.pts.map(p => [+p[0], +p[1]]), created: +r.created || Date.now(), updated: +r.updated || Date.now(), group: String(r.group || '').slice(0, 40), pinned: !!r.pinned }));
    const ids = new Set(ok.map(r => r.id));
    routes = routes.filter(r => !ids.has(r.id)).concat(ok); saveRoutes();
    if (data.launches && window.launches) window.launches.import(data.launches);
    listRoutes(); drawRoutes(); window.dispatchEvent(new Event('kayak-data-changed')); $('ioMsg').textContent = 'Restored ' + ok.length + (ok.length === 1 ? ' route.' : ' routes.');
  } catch (err) { $('ioMsg').textContent = err instanceof SyntaxError ? "That file isn't valid JSON." : err.message; }
};

// ---------- my location ----------
$('locateBtn').onclick = () => {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(p => {
    const ll = [p.coords.latitude, p.coords.longitude];
    meLayer.clearLayers();
    L.circle(ll, { radius: p.coords.accuracy, color: '#A5DDFE', weight: 1, fillOpacity: 0.12 }).addTo(meLayer);
    L.circleMarker(ll, { radius: 7, color: '#fff', weight: 3, fillColor: '#2B8CFF', fillOpacity: 1 }).addTo(meLayer);
    map.setView(ll, Math.max(map.getZoom(), 14));
  }, () => alert("Couldn't get your location. Check that location is on for this app."), { enableHighAccuracy: true, timeout: 12000 });
};

// ---------- tabs ----------
const VIEWS = { forecast: ['view-forecast', 'tabForecast'], map: ['view-map', 'tabMap'], saved: ['view-saved', 'tabSaved'] };
function show(name) {
  if (!VIEWS[name]) name = 'forecast';
  for (const [k, [view, tab]] of Object.entries(VIEWS)) { $(view).hidden = k !== name; $(tab).setAttribute('aria-current', k === name ? 'page' : 'false'); }
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
  if (name === 'map') { if (!map) init(); setTimeout(() => map.invalidateSize(), 0); }
  else window.scrollTo(0, 0);
  if (name === 'saved' && window.saved) window.saved.render();
}
$('tabForecast').onclick = () => show('forecast');
$('tabMap').onclick = () => show('map');
$('tabSaved').onclick = () => show('saved');
const fromHash = () => (location.hash || '#forecast').slice(1);
window.addEventListener('hashchange', () => show(fromHash()));

// ---------- for the Saved tab ----------
window.kroutes = {
  list: () => routes.map(r => ({ id: r.id, type: 'route', name: r.name, notes: r.notes || '', group: r.group || '', pinned: !!r.pinned, updated: r.updated || r.created || 0,
    sub: kmTxt(lengthM(r.pts)) + ' · ≈ ' + timeTxt(lengthM(r.pts)), lat: r.pts[0][0], lon: r.pts[0][1] })),
  update(id, patch) { const r = routes.find(x => x.id === id); if (!r) return; Object.assign(r, patch, { updated: Date.now() }); saveRoutes(); drawRoutes(); },
  remove(id) { routes = routes.filter(x => x.id !== id); saveRoutes(); if (map && selectedId === id) select(null); else drawRoutes(); },
  show(id) { show('map'); setTimeout(() => select(id, true), 0); },
  forecast(id) { const r = routes.find(x => x.id === id); if (r) forecastAt(r.pts[0][0], r.pts[0][1], r.name); },
  gpx(id) { const r = routes.find(x => x.id === id); if (r) download(fileName(r.name) + '.gpx', gpxOf(r), 'application/gpx+xml'); },
  tools: openTools,
};
window.kmap = {
  showSpot(id, lat, lon) { show('map'); setTimeout(() => { map.setView([lat, lon], Math.max(map.getZoom(), 15)); if (window.launches) window.launches.open(id); }, 0); },
  forecastAt: (lat, lon, label, tide) => forecastAt(lat, lon, label, tide),
};
show(fromHash());
backupState();
}
