{
const KEY = 'djsets.added.v1', GONE_KEY = 'djsets.removed.v1';
const SOURCES = {
  youtube:    { name: 'YouTube',    c: 'var(--yt)' },
  mixcloud:   { name: 'Mixcloud',   c: 'var(--mc)' },
  other:      { name: 'Other links', c: 'var(--other)' }
};
const ORDER = Object.keys(SOURCES);

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = s => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

// For searching: "tiesto" finds Tiësto, "above beyond" finds Above & Beyond
const norm = s => String(s).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/ø/g, 'o').replace(/['’]/g, '').replace(/&/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const ALSO = { '¥ØU$UK€ ¥UK1MAT$U': 'yousuke yukimatsu' }; // names people can't easily type

// ---------- source detection + embed URLs ----------
function detect(url) {
  let u;
  try { u = new URL(url); } catch { return { src: 'other' }; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  const on = site => host === site || host.endsWith('.' + site); // not "evilyoutube.com"
  if (host === 'youtu.be' || on('youtube.com')) {
    let id = host === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v');
    if (!id) { const m = u.pathname.match(/\/(embed|live|shorts|v)\/([\w-]{6,})/); id = m && m[2]; }
    id = (id || '').split('/')[0];
    const t = parseInt(u.searchParams.get('t') || u.searchParams.get('start') || '0', 10) || 0;
    return /^[\w-]{6,}$/.test(id) ? { src: 'youtube', id, embed: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0${t ? '&start=' + t : ''}`, h: 'aspect' } : { src: 'other' };
  }
  if (on('mixcloud.com')) {
    let p = u.pathname; if (!p.endsWith('/')) p += '/';
    return { src: 'mixcloud', embed: `https://player-widget.mixcloud.com/widget/iframe/?hide_cover=1&autoplay=1&feed=${encodeURIComponent('https://www.mixcloud.com' + p)}`, h: 120 };
  }
  return { src: 'other', host };
}

// ---------- data ----------
const load = k => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const saveAdded = a => store(KEY, a);
// Sets from YouTube's search carry the time they were fetched: YouTube's rules allow keeping them 30 days unless refreshed
let added = load(KEY).map(s => {
  const t = !s.via && /^u(\d+)-\d+$/.exec(s._id); // saved by a web search before that was recorded
  return t && /youtube\.com/.test(s.url) ? { ...s, via: 'youtube', got: +t[1] } : s;
});
async function refreshYouTube() {
  const age = s => s.via === 'youtube' ? (Date.now() - s.got) / 864e5 : 0;
  const old = added.filter(s => age(s) > 25);
  if (!old.length) return;
  let now = null;
  try { now = await window.WebSearch.lookUp(old.map(s => detect(s.url).id)); } catch {}
  added = added.flatMap(s => {
    if (!old.some(o => o._id === s._id)) return [s];
    if (!now) return age(s) > 29 ? [] : [s]; // couldn't check: keep it only while that's allowed
    const { about, ...v } = now.get(detect(s.url).id) || {};
    return v.title ? [{ ...s, ...v, got: Date.now() }] : []; // gone from YouTube
  });
  saveAdded(added);
  if (!document.querySelector('.card .player')) render();
}
let gone = new Set(load(GONE_KEY)); // sets removed by hand, so a web search doesn't add them back

// SoundCloud sets aren't listed: the site only has buttons that search there (web.js)
const isSoundCloud = d => /(^|\.)soundcloud\.com$/.test(d.host || '');

// Sets saved by a web search before it left out fan-made mixes. Ones added by hand always show.
const fanMade = s => { const by = /^u\d+-\d+$/.test(s._id) && /uploaded by (.+)$/i.exec(s.notes || ''); return !!by && !window.WebSearch.played(s.title, s.djs, by[1]); };

let files;
function allSets() {
  // The three data files don't change while the page is open
  files ||= {
    base: (window.SETS || []).map((s, i) => prepare({ ...s, _id: 'b' + i })),
    rest: [...(window.FOUND || []).map((s, i) => prepare({ ...s, _id: 'f' + i, _found: true })), // from the daily scan
           ...(window.POPULAR || []).map((s, i) => prepare({ ...s, _id: 'p' + i, _found: true }))]
  };
  const mine = added.filter(s => !fanMade(s)).map(s => prepare({ ...s, _mine: true }));
  const seen = new Set();
  return [...files.base, ...mine, ...files.rest].filter(s => !isSoundCloud(s) && !seen.has(s.key) && seen.add(s.key));
}
function prepare(s) {
  const djs = (Array.isArray(s.djs) ? s.djs : [s.djs]).map(d => String(d).trim()).filter(Boolean);
  const d = detect(s.url);
  const key = d.src === 'youtube' ? 'yt:' + d.id : String(s.url).toLowerCase().replace(/^https?:\/\/(www\.|m\.)?|[?#].*$/g, '').replace(/\/$/, '');
  if (s.embed === false) delete d.embed; // uploader blocks embedding: link only
  const hay = norm([s.title, s.where, s.notes, ...djs, ...djs.map(n => ALSO[n] || '')].filter(Boolean).join(' '));
  return { ...s, djs, b2b: djs.length > 1, ...d, key, hay };
}
// Found by the scan in the last week, and recent in itself
const daysAgo = d => (Date.now() - Date.parse(d)) / 864e5;
const isNew = s => s._found && daysAgo(s.found) < 7 && daysAgo(s.date) < 30;

function byDate(a, b) { return String(b.date || '').localeCompare(String(a.date || '')); }


// ---------- rendering ----------
function fmtDate(d) {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  if (!y) return esc(d);
  return new Date(y, (m || 1) - 1, day || 1).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: day ? 'numeric' : undefined });
}

function card(s) {
  const src = SOURCES[s.src];
  const who = s.djs.map(d => `<a href="#dj-${slug(d)}">${esc(d)}</a>`).join('<span class="x">b2b</span>');
  const sub = [fmtDate(s.date), esc(s.where || ''), esc(s.notes || '')].filter(Boolean).join(' · ');
  const openLabel = s.src === 'other' ? `Open on ${esc(s.host || 'site')}` : `Open on ${src.name}`;
  return `<article class="card" style="--c:${src.c}" data-id="${esc(s._id)}">
    <div class="meta">
      <h3 class="who">${who}${isNew(s) ? ' <span class="new">New</span>' : ''}</h3>
      <div class="ttl">${esc(s.title || 'Untitled set')}</div>
      ${sub ? `<div class="sub">${sub}</div>` : ''}
    </div>
    <div class="acts">
      ${s.embed ? `<button type="button" class="play">Play here</button><button type="button" class="together">${document.body.classList.contains('inroom') ? 'Play for the room' : 'Listen together'}</button>` : ''}
      <a href="${/^https?:\/\//i.test(s.url) ? esc(s.url) : '#'}" target="_blank" rel="noopener">${openLabel}</a>
      ${s._mine ? `<button type="button" class="del" title="Remove this set">Remove</button>` : ''}
    </div>
  </article>`;
}

function groupBySource(list) {
  return ORDER.map(k => {
    const items = list.filter(s => s.src === k).sort(byDate);
    if (!items.length) return '';
    return `<h4 class="src" style="--c:${SOURCES[k].c}">${SOURCES[k].name} <small>${items.length}</small></h4>
      <div class="grid">${items.map(card).join('')}</div>`;
  }).join('');
}

const counts = sets => { const b2b = sets.filter(s => s.b2b).length; return `${sets.length - b2b} solo · ${b2b} b2b`; };

// "Search the web for more" above a DJ's sets: web.js fills it and handles the clicks
const moreBox = name => `<div class="more" data-name="${esc(name)}">${window.WebSearch.moreHtml(name)}</div>`;

// Collapsible DJ entry inside a letter group. Its id is what #dj-name links point to.
// Its cards are built when it is first opened: there are thousands of sets.
let nested = new Map(); // DJ slug -> { name, sets: the ones to show }
function djNested(name, sets, open) {
  nested.set(slug(name), { name, sets });
  return `<details class="djn" id="dj-${slug(name)}" data-dj="${slug(name)}" ${open ? 'open' : ''}>
    <summary><span class="nm">${esc(name)}</span><span class="ct">${counts(sets)}</span>${sets.some(isNew) ? '<span class="new">New</span>' : ''}</summary>
    <div class="body">${open ? djBody(name, sets) : ''}</div>
  </details>`;
}
function djBody(name, sets) {
  const solo = sets.filter(s => !s.b2b);
  const b2b = sets.filter(s => s.b2b);
  return moreBox(name) + (solo.length ? groupBySource(solo) : '') + (b2b.length ? `<h4 class="b2bHead">B2B sets</h4>${groupBySource(b2b)}` : '');
}

const letterOf = name => { const c = name.normalize('NFKD').charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
const letterId = l => 'letter-' + (l === '#' ? 'num' : l.toLowerCase());

function djIndex(sets) {
  const map = new Map();
  for (const s of sets) for (const d of s.djs) {
    const k = slug(d);
    if (!map.has(k)) map.set(k, { name: d, sets: [] });
    map.get(k).sets.push(s);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

let SETS_CACHE = [];
const knows = s => { const { key } = prepare(s); return gone.has(key) || SETS_CACHE.some(x => x.key === key); };

// The sets to list for a DJ: all of them when the search matches the name, otherwise the ones that match
function matching(d, q) {
  const hitName = norm(d.name + ' ' + (ALSO[d.name] || '')).includes(q);
  return { name: d.name, hitName, list: hitName ? d.sets : d.sets.filter(s => s.hay.includes(q)) };
}
function showStats(sets, djs) {
  $('#stats').textContent = `${sets.length} sets · ${djs.length} DJs · ${sets.filter(s => s.b2b).length} b2b${window.FOUND_AT ? ' · Last scan ' + new Date(window.FOUND_AT).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''}`;
}

// Shows sets just found for one DJ in that DJ's box, without redrawing the page, so players keep playing.
// They join the DJ's other sets the next time the page is drawn.
function showFound(box, ids) {
  const sets = SETS_CACHE = allSets(), djs = djIndex(sets), q = norm($('#q').value);
  showStats(sets, djs);
  const bySlug = new Map(djs.map(d => [slug(d.name), d]));
  for (const el of document.querySelectorAll('#main .djn')) {
    const d = bySlug.get(el.dataset.dj), was = nested.get(el.dataset.dj);
    const list = d ? matching(d, q).list : [];
    if (!was || list.length === was.sets.length) continue;
    nested.set(el.dataset.dj, { name: was.name, sets: list });
    el.querySelector('.ct').textContent = counts(list);
    const body = el.querySelector('.body'); // a b2b partner's section changes too
    if (body.firstChild && !body.contains(box) && !body.querySelector('.player')) body.innerHTML = el.open ? djBody(was.name, list) : '';
  }
  box?.insertAdjacentHTML('beforeend', groupBySource(sets.filter(s => ids.includes(s._id))));
}

// Sets from a web search go straight into the archive, in this browser. Returns the ones that were new (used by web.js)
function addSets(list) {
  const have = new Set(SETS_CACHE.map(s => s.key));
  const fresh = list.map((s, i) => ({ _id: `u${Date.now()}-${i}`, ...s })).filter(s => {
    const { key } = prepare(s);
    return !gone.has(key) && !have.has(key) && have.add(key);
  });
  if (fresh.length) { added.push(...fresh); saveAdded(added); }
  return fresh.map(s => s._id);
}
function removeSets(ids) {
  for (const s of added) if (ids.includes(s._id)) gone.add(prepare(s).key);
  added = added.filter(s => !ids.includes(s._id));
  saveAdded(added);
  store(GONE_KEY, [...gone]);
  render();
}

let drawn = ''; // the search last drawn
function render() {
  const sets = SETS_CACHE = allSets();
  const q = norm($('#q').value);
  const djs = djIndex(sets);

  const groups = new Map();
  for (const d of djs) { const l = letterOf(d.name); if (!groups.has(l)) groups.set(l, []); groups.get(l).push(d); }
  const letters = [...groups.keys()].sort((a, b) => (a === '#') - (b === '#') || a.localeCompare(b));
  $('#letters').innerHTML = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'].map(l =>
    groups.has(l) ? `<a href="#${letterId(l)}">${l}</a>` : `<span>${l}</span>`).join('');
  markLetter();

  // Drawing the same list again (a set was removed, say) leaves the sections as they were
  const before = drawn === q ? nested : new Map();
  const wasOpen = new Set([...document.querySelectorAll('#main .djn[open]')].map(el => el.dataset.dj));
  nested = new Map();
  const hits = new Map(letters.map(l => [l, groups.get(l).map(d => matching(d, q)).filter(d => d.list.length)]));
  const all = [...hits.values()].flat(), named = all.filter(d => d.hitName).length;
  const open = d => !!q && (all.length <= 8 || (d.hitName && named <= 8)); // a broad search lists the DJs, closed
  const shown = letters.map(l => {
    const inner = hits.get(l).map(d => djNested(d.name, d.list, before.has(slug(d.name)) ? wasOpen.has(slug(d.name)) : open(d))).join('');
    if (!inner) return '';
    return `<details class="letter" id="${letterId(l)}" open>
      <summary><span>${l}</span><small>${hits.get(l).length} DJ${hits.get(l).length > 1 ? 's' : ''}</small></summary>
      ${inner}
    </details>`;
  }).join('');
  let html = shown ? `<div class="tools"><button type="button" class="ghost" id="expAll">Expand all</button><button type="button" class="ghost" id="colAll">Collapse all</button></div>${shown}`
               : '<p class="empty">There are no sets for that in the archive yet.</p>';
  if (q) html += '<section id="web" aria-label="Web results"></section>';
  $('#main').innerHTML = html;
  drawn = q;
  if (q) window.WebSearch?.show($('#q').value.trim(), !shown);
  showStats(sets, djs);
}

// Links to a letter (#letter-a) or a DJ (#dj-name) open that section and go to it
const hash = () => { const h = location.hash.slice(1); try { return decodeURIComponent(h); } catch { return h; } }; // a garbled link still shows the site
function markLetter() {
  for (const a of document.querySelectorAll('#letters a')) a.classList.toggle('on', a.getAttribute('href').slice(1) === hash());
}
function goToHash() {
  markLetter();
  const el = /^(letter|dj)-/.test(hash()) && document.getElementById(hash());
  if (!el) return;
  for (let d = el; d; d = d.parentElement.closest('details')) d.open = true;
  const body = el.querySelector(':scope > .body'), n = nested.get(el.dataset.dj);
  if (body && n && !body.firstChild) body.innerHTML = djBody(n.name, n.sets);
  el.scrollIntoView();
}

// ---------- events ----------
$('#main').addEventListener('toggle', e => { // doesn't bubble, so it's caught on the way down
  const d = e.target, body = d.matches('.djn[open]') && d.querySelector('.body');
  const n = nested.get(d.dataset.dj);
  if (body && n && !body.firstChild) body.innerHTML = djBody(n.name, n.sets);
}, true);
$('#main').addEventListener('click', e => {
  const t = e.target.closest('#expAll, #colAll');
  if (t) { for (const d of document.querySelectorAll('#main details')) d.open = t.id === 'expAll' || d.classList.contains('letter'); return; }
  const cardEl = e.target.closest('.card');
  if (!cardEl) return;
  const s = SETS_CACHE.find(x => x._id === cardEl.dataset.id);
  if (!s) return;
  if (e.target.closest('.together')) { window.Room.play(s); return; }
  if (e.target.closest('.play')) {
    const btn = e.target.closest('.play');
    let p = cardEl.querySelector('.player');
    if (p) { p.remove(); cardEl.classList.remove('wide'); btn.textContent = 'Play here'; return; }
    p = document.createElement('div');
    p.className = 'player';
    const f = document.createElement('iframe');
    f.src = s.embed + (s.src === 'youtube' ? `&enablejsapi=1&origin=${encodeURIComponent(location.origin)}` : '');
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.loading = 'lazy';
    f.title = `${s.title} on ${SOURCES[s.src].name}`;
    if (s.h === 'aspect') { f.style.aspectRatio = '16/9'; cardEl.classList.add('wide'); }
    else f.height = s.h;
    p.appendChild(f);
    if (s.src === 'youtube') pauseYouTube(); // YouTube allows one self-starting player at a time
    cardEl.appendChild(p);
    p.append(window.Volume.forFrame(f, s.src, `Volume for ${s.title}`));
    btn.textContent = 'Close player';
    p.scrollIntoView({ block: 'nearest' }); // YouTube players may only start when they're in view
  }
  if (e.target.closest('.del')) removeSets([s._id]);
});

function pauseYouTube() {
  for (const f of document.querySelectorAll('#main .player iframe[src*="youtube"]')) f.contentWindow.postMessage('{"event":"command","func":"pauseVideo","args":[]}', '*');
}

let qTimer;
$('#q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(render, 120); });
// The site's name goes to the top, a DJ's name to that DJ's section. Both leave a search.
document.addEventListener('click', e => {
  const a = e.target.closest('a[href^="#"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (!a.closest('#letters') && $('#q').value) { clearTimeout(qTimer); $('#q').value = ''; render(); }
  if (a.hash === location.hash) { e.preventDefault(); a.hash ? goToHash() : scrollTo(0, 0); }
});
window.addEventListener('hashchange', () => location.hash ? goToHash() : (markLetter(), scrollTo(0, 0)));

const dlg = $('#addDlg');
$('#addBtn').addEventListener('click', () => { $('#addForm').reset(); $('#fSrc').textContent = ''; dlg.showModal(); $('#fUrl').focus(); });
$('#fCancel').addEventListener('click', () => dlg.close());
$('#fUrl').addEventListener('input', e => {
  const d = detect(e.target.value.trim());
  e.target.setCustomValidity(isSoundCloud(d) ? 'SoundCloud links can’t be added. Use a YouTube or Mixcloud link.' : '');
  $('#fSrc').textContent = e.target.validationMessage && isSoundCloud(d) ? e.target.validationMessage : e.target.value ? `Source: ${SOURCES[d.src].name}${d.embed ? ' (plays inline)' : ' (link only)'}` : '';
});
$('#addForm').addEventListener('submit', e => {
  e.preventDefault();
  const s = {
    _id: 'u' + Date.now(),
    title: $('#fTitle').value.trim(),
    djs: $('#fDjs').value.split(/,|\s+b2b\s+/i).map(x => x.trim()).filter(Boolean),
    url: $('#fUrl').value.trim(),
    date: $('#fDate').value || undefined,
    where: $('#fWhere').value.trim() || undefined
  };
  added.push(s);
  saveAdded(added);
  dlg.close();
  render();
});

$('#copyBtn').addEventListener('click', async () => {
  const clean = SETS_CACHE.filter(s => !s._found && s.via !== 'youtube').map(({ title, djs, url, date, where, notes, embed }) => ({ title, djs, url, date, where, notes, embed: embed === false ? false : undefined }));
  const text = 'window.SETS = ' + JSON.stringify(clean, null, 2) + ';\n';
  const btn = $('#copyBtn');
  try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied: paste into sets.js'; }
  catch { btn.textContent = 'Copy failed'; console.log(text); }
  setTimeout(() => (btn.textContent = 'Copy library'), 2500);
});

// keep jump targets clear of the sticky header, whatever its height
const headRO = new ResizeObserver(() => document.documentElement.style.setProperty('--hh', $('.top').offsetHeight + 12 + 'px'));
headRO.observe($('.top'));

const isDJ = name => SETS_CACHE.some(s => s.djs.some(d => norm(d) === norm(name)));
window.DJApp = { detect, esc, SOURCES, render, addSets, removeSets, isDJ, knows, showFound, slug, norm, ALSO }; // used by room.js and web.js

render();
goToHash();
refreshYouTube();
}
