// Kayak Planner — Saved tab: your routes and spots in one list, with search, groups, pins and notes.
// It keeps no data of its own: routes live in map.js, spots in launches.js.
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ui = { kind: 'all', group: '', q: '' };
const SPOT_COLOR = { candidate: '#003A54', checked: '#FED48C', paddled: '#99EBAA', no: '#6b8794' };
const MARK_NAME = { launch: 'Launch spot', stop: 'Stop or landmark', hazard: 'Hazard' };
const dateTxt = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const items = () => {
  const r = window.kroutes ? window.kroutes.list() : [], s = window.launches ? window.launches.saved() : [];
  return r.concat(s);
};
const store = it => (it.type === 'route' ? window.kroutes : window.launches);
const find = (type, id) => items().find(x => x.type === type && x.id === id);

function subOf(it) {
  if (it.type === 'route') return 'Route · ' + it.sub;
  if (it.mark !== 'launch') return MARK_NAME[it.mark];
  const bits = [it.statusName || 'To check'];
  if (it.paddledAt) bits[0] = 'Paddled ' + dateTxt(it.paddledAt);
  if (it.tide === 'mid') bits.push('needs mid tide+'); else if (it.tide === 'high') bits.push('needs high tide');
  if (it.water && it.water.kind === 'sheltered') bits.push('sheltered');
  if (it.src !== 'mine') bits.push(it.src === 'tfnsw' ? 'official ramp' : 'OpenStreetMap');
  return bits.join(' · ');
}
function iconOf(it) {
  if (it.type === 'route') return '<svg class="sic" viewBox="0 0 24 24" fill="none" stroke="var(--tide)" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 19c3-1 3-6 7-7s4-6 9-7"/><circle cx="4" cy="19" r="2" fill="var(--good)" stroke="none"/></svg>';
  const fill = it.mark === 'hazard' ? '#FF8F8F' : it.mark === 'stop' ? '#A5DDFE' : SPOT_COLOR[it.status] || '#003A54';
  const ring = it.mark === 'launch' && it.status === 'candidate' ? '#C8DBE3' : '#003A54';
  return '<svg class="sic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="' + fill + '" stroke="' + ring + '" stroke-width="3"/></svg>';
}

function render() {
  if ($('view-saved').hidden) return;
  const all = items(), groups = [...new Set(all.map(x => x.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (ui.group && !groups.includes(ui.group)) ui.group = '';
  const nR = all.filter(x => x.type === 'route').length, nS = all.length - nR;
  $('sKind').innerHTML = [['all', 'All', all.length], ['route', 'Routes', nR], ['spot', 'Spots', nS]].map(([k, v, n]) => '<button data-k="' + k + '" aria-pressed="' + (ui.kind === k) + '">' + v + ' <span class="n">' + n + '</span></button>').join('');
  $('sGroups').hidden = !groups.length;
  $('sGroups').innerHTML = ['', ...groups].map(g => '<button data-g="' + esc(g) + '" aria-pressed="' + (ui.group === g) + '">' + esc(g || 'Any group') + '</button>').join('');
  $('groupList').innerHTML = groups.map(g => '<option value="' + esc(g) + '">').join('');
  const q = ui.q.trim().toLowerCase();
  const list = all.filter(x => (ui.kind === 'all' || x.type === ui.kind) && (!ui.group || x.group === ui.group) && (!q || (x.name + ' ' + x.notes + ' ' + x.group).toLowerCase().includes(q)))
    .sort((a, b) => (b.pinned - a.pinned) || (b.updated - a.updated));
  $('slist').innerHTML = list.length ? list.map(it => '<li class="srow"><button class="sitem" data-t="' + it.type + '" data-id="' + esc(it.id) + '">' + iconOf(it)
      + '<span class="sbody"><b>' + esc(it.name) + '</b><small>' + esc(subOf(it)) + (it.group && !ui.group ? ' · <span class="sg">' + esc(it.group) + '</span>' : '') + '</small>'
      + (it.notes ? '<small class="snote">' + esc(it.notes.split('\n')[0].slice(0, 120)) + '</small>' : '') + '</span></button>'
      + '<button class="spin" data-t="' + it.type + '" data-id="' + esc(it.id) + '" aria-pressed="' + it.pinned + '" aria-label="' + (it.pinned ? 'Unpin ' : 'Pin ') + esc(it.name) + '">' + (it.pinned ? '★' : '☆') + '</button></li>').join('')
    : '<li class="empty">' + (all.length ? 'Nothing matches.' : 'Nothing saved yet. On the Map tab, draw a route with <b>+ Route</b>, or tap the map to mark a spot. Spots you rate or add notes to show up here too.') + '</li>';
  $('sKind').querySelectorAll('button').forEach(b => b.onclick = () => { ui.kind = b.dataset.k; render(); });
  $('sGroups').querySelectorAll('button').forEach(b => b.onclick = () => { ui.group = b.dataset.g; render(); });
  $('slist').querySelectorAll('.sitem').forEach(b => b.onclick = () => openItem(b.dataset.t, b.dataset.id));
  $('slist').querySelectorAll('.spin').forEach(b => b.onclick = () => { const it = find(b.dataset.t, b.dataset.id); if (it) { store(it).update(it.id, { pinned: !it.pinned }); render(); } });
}

// ---------- one item ----------
let cur = null;
function openItem(type, id) {
  const it = find(type, id); if (!it) return;
  cur = { type, id };
  const isSpot = type === 'spot', own = isSpot && it.src === 'mine', isL = isSpot && it.mark === 'launch';
  const meta = type === 'route' ? it.sub : [it.srcName, it.paddledAt ? 'last paddled ' + dateTxt(it.paddledAt) : '', it.water ? 'water: ' + it.water.text : ''].filter(Boolean).join(' · ');
  $('itemBody').innerHTML = '<label class="field"><span>Name</span><input id="iName" maxlength="80" value="' + esc(it.name) + '"></label>'
    + (own ? '<label class="field"><span>Type</span><select id="iMark">' + window.launches.MARKS.map(([k, v]) => '<option value="' + k + '"' + (k === it.mark ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label>' : '')
    + (isL ? '<div class="field"><span>Your verdict</span><div class="chips tight" id="iStatus" style="padding:2px 0">' + window.launches.STATUS.map(([k, v]) => '<button data-s="' + k + '" aria-pressed="' + (k === it.status) + '">' + v + '</button>').join('') + '</div></div>' : '')
    + '<div class="field irow"><label style="flex:1"><span>Group</span><input id="iGroup" list="groupList" maxlength="40" placeholder="e.g. Hawkesbury, Summer list" value="' + esc(it.group) + '"></label>'
    + '<button class="btn alt ipin" id="iPin" aria-pressed="' + it.pinned + '">' + (it.pinned ? '★ Pinned' : '☆ Pin') + '</button></div>'
    + '<label class="field"><span>Notes</span><textarea id="iNotes" maxlength="4000" placeholder="Anything worth remembering for next time">' + esc(it.notes) + '</textarea></label>'
    + '<div class="msg">' + esc(meta) + '</div>'
    + '<div class="row"><button class="btn" id="iMap">Show on map</button><button class="btn alt" id="iFc">Forecast</button>'
    + '<a class="btn alt" style="text-decoration:none" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&amp;destination=' + (+it.lat).toFixed(6) + ',' + (+it.lon).toFixed(6) + '">Directions</a>'
    + (type === 'route' ? '<button class="btn alt" id="iGpx">GPX</button>' : '')
    + '<button class="btn alt" id="iDel" style="color:var(--bad)">' + (type === 'route' || own ? 'Delete' : 'Remove from saved') + '</button></div>';
  $('itemTitle').textContent = type === 'route' ? 'Route' : MARK_NAME[it.mark] || 'Spot';
  const up = patch => { const s = store(it); s.update(id, patch); };
  $('iName').onchange = e => up({ name: e.target.value.trim() || (type === 'route' ? 'Untitled route' : 'My spot') });
  $('iGroup').onchange = e => up({ group: e.target.value.trim().slice(0, 40) });
  $('iNotes').oninput = e => up({ notes: e.target.value });
  $('iPin').onclick = () => { const p = $('iPin').getAttribute('aria-pressed') !== 'true'; up({ pinned: p }); $('iPin').setAttribute('aria-pressed', String(p)); $('iPin').textContent = p ? '★ Pinned' : '☆ Pin'; };
  if ($('iMark')) $('iMark').onchange = e => { up({ mark: e.target.value }); openItem(type, id); };
  if ($('iStatus')) $('iStatus').querySelectorAll('button').forEach(b => b.onclick = () => { up({ status: b.dataset.s }); $('iStatus').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
  $('iMap').onclick = () => { $('itemDlg').close(); if (type === 'route') window.kroutes.show(id); else window.kmap.showSpot(id, it.lat, it.lon); };
  $('iFc').onclick = () => { $('itemDlg').close(); if (type === 'route') window.kroutes.forecast(id); else window.kmap.forecastAt(it.lat, it.lon, it.name, it.tide); };
  if ($('iGpx')) $('iGpx').onclick = () => window.kroutes.gpx(id);
  $('iDel').onclick = () => {
    const msg = type === 'route' || own ? 'Delete "' + it.name + '"? This can\u2019t be undone unless you have a backup.' : 'Remove "' + it.name + '" from saved? It stays on the map with your verdict and notes.';
    if (confirm(msg)) { store(it).remove(id); $('itemDlg').close(); }
  };
  if (!$('itemDlg').open) $('itemDlg').showModal();
}
$('itemDlg').addEventListener('close', () => { cur = null; render(); });

$('sq').oninput = e => { ui.q = e.target.value; render(); };
$('savedTools').onclick = () => window.kroutes && window.kroutes.tools();
window.addEventListener('kayak-data-changed', () => { if (!cur) render(); });
window.saved = { render };
}
