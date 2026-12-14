// Listening rooms: everyone who opens the same ?room=CODE link hears the same set at the same moment.
//
// Browsers connect to each other with WebRTC (PeerJS). One of them is the "hub": it owns the room's
// address, its clock is the room's clock, and it passes on every change. If the hub leaves, the others
// race to claim the address and the winner carries on from the last known position.
// Only the set's link and the playback position are exchanged. The audio comes from each person's own player.
{
const PEERJS = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const PEERJS_SRI = 'sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR';
const { detect, esc, SOURCES } = window.DJApp;
const { loadScript, KNOB } = window.Volume;
const $ = s => document.querySelector(s);
const el = $('#room');
const num = (v, d = 0) => Number.isFinite(v) ? Math.min(Math.max(v, 0), 172800) : d;

// ---------- one interface over the three players (times in seconds) ----------
const MAKE = {
  async youtube(box, info) {
    await loadScript('https://www.youtube.com/iframe_api');
    await new Promise(r => window.YT.ready(r));
    const mount = document.createElement('div');
    box.append(mount);
    return new Promise((ok, no) => {
      const p = new YT.Player(mount, {
        width: '100%', height: '100%', videoId: info.id, host: 'https://www.youtube-nocookie.com',
        playerVars: { rel: 0, playsinline: 1, origin: location.origin },
        events: {
          onReady: () => ok({
            knob: KNOB.youtube(p),
            play: () => p.playVideo(), pause: () => p.pauseVideo(), seek: s => p.seekTo(s, true),
            pos: async () => p.getCurrentTime() || 0, dur: async () => p.getDuration() || 0,
            state: () => ({ 0: 'ended', 1: 'playing', 3: 'loading' })[p.getPlayerState()] || 'paused'
          }),
          onError: e => { const err = new Error(e.data === 101 || e.data === 150 ? 'The uploader blocks this video on other sites.' : 'YouTube could not play this video.'); no(err); playerFailed(box, err); }
        }
      });
    });
  },
  async soundcloud(box, info) {
    await loadScript('https://w.soundcloud.com/player/api.js');
    const f = frame(box, info.embed.replace('auto_play=true', 'auto_play=false') + '&single_active=false', 166);
    const w = SC.Widget(f), E = SC.Widget.Events;
    let state = 'paused';
    await new Promise((ok, no) => { w.bind(E.READY, ok); w.bind(E.ERROR, () => no(new Error('SoundCloud could not play this set.'))); });
    w.bind(E.PLAY, () => state = 'playing');
    w.bind(E.PAUSE, () => state = 'paused');
    w.bind(E.FINISH, () => state = 'ended');
    const ask = m => new Promise(r => w[m](v => r((v || 0) / 1000)));
    return { knob: KNOB.soundcloud(w), play: () => w.play(), pause: () => w.pause(), seek: s => w.seekTo(s * 1000), pos: () => ask('getPosition'), dur: () => ask('getDuration'), state: () => state };
  },
  async mixcloud(box, info) {
    await loadScript('https://widget.mixcloud.com/media/js/widgetApi.js');
    const f = frame(box, info.embed.replace('&autoplay=1', ''), 120);
    const w = Mixcloud.PlayerWidget(f);
    await w.ready;
    let state = 'paused';
    w.events.play.on(() => state = 'playing');
    w.events.pause.on(() => state = 'paused');
    w.events.ended.on(() => state = 'ended');
    w.events.buffering.on(() => state = 'loading');
    w.events.progress.on(() => { if (state === 'loading') state = 'playing'; });
    return { knob: KNOB.mixcloud(w), play: () => w.play(), pause: () => w.pause(), seek: s => w.seek(s), pos: () => w.getPosition(), dur: () => w.getDuration(), state: () => state };
  }
};
function frame(box, src, h) {
  const f = document.createElement('iframe');
  f.allow = 'autoplay; encrypted-media; fullscreen';
  f.title = 'Room player';
  f.height = h;
  f.src = src;
  box.append(f);
  return f;
}

// ---------- room state ----------
// st = { rev, set, playing, pos, t }: at time t (room clock) the set was at pos seconds
let code = null, st = null, joined = false;
let peer = null, hubConn = null, isHub = false, linked = false, people = 1, session = 0;
let conns = new Map();                    // hub only: connection -> { seen, joined }
let offset = 0, samples = [], lastPong = 0; // guest only: room clock minus this clock
let player = null, vol = null, box = null, playerErr = '', dur = 0;
let held = false, lastCmd = 0, lastSeek = 0, lead = 0, measure = false, misses = 0, starts = 0, dragging = false;
let onScreen = false, waiting = false; // YouTube's rules: a player may only start by itself while most of it is in view
const eye = new IntersectionObserver(es => { onScreen = es.at(-1).isIntersecting; }, { threshold: 0.51, rootMargin: '-110px 0px 0px 0px' }); // 110px: the header

const now = () => Date.now() + offset;
const expected = () => st ? num(st.pos + (st.playing ? (now() - st.t) / 1000 : 0)) : 0;

// Messages come from other people's browsers: keep only known fields, and only sets that embed.
function cleanSet(s) {
  if (!s || typeof s.url !== 'string' || s.url.length > 500 || !/^https?:/i.test(s.url) || !detect(s.url).embed) return null;
  return { url: s.url, title: String(s.title || 'Untitled set').slice(0, 200), djs: (Array.isArray(s.djs) ? s.djs : []).slice(0, 10).map(d => String(d).slice(0, 80)) };
}
function cleanState(x) {
  const set = cleanSet(x && x.set);
  return set && Number.isFinite(x.rev) && Number.isFinite(x.t) ? { rev: x.rev, set, playing: !!x.playing, pos: num(x.pos), t: x.t } : null;
}
const saveKey = () => 'djsets.room.' + code;
function setState(next) {
  const changed = !st || st.set.url !== next.set.url;
  st = next;
  try { sessionStorage.setItem(saveKey(), JSON.stringify({ ...st, t: st.t - offset })); } catch {}
  misses = 0; lastSeek = 0; measure = false;
  if (changed) { dur = 0; if (joined) mountPlayer(); }
  draw();
  if (!changed) sync();
}

// ---------- actions (anyone in the room can do these) ----------
function act(a) {
  held = false; starts = 0;
  if (isHub) applyAct(a);
  else if (hubConn?.open) hubConn.send({ k: 'act', a });
}
function applyAct(a) {
  if (!a || typeof a !== 'object') return;
  const rev = (st ? st.rev : 0) + 1, t = now(), pos = expected();
  if (a.type === 'set') {
    const set = cleanSet(a.set);
    if (set) commit({ rev, set, playing: true, pos: 0, t });
  } else if (!st) return;
  else if (a.type === 'play') commit({ ...st, rev, playing: true, pos, t });
  else if (a.type === 'pause') commit({ ...st, rev, playing: false, pos, t });
  else if (a.type === 'seek') commit({ ...st, rev, pos: num(a.pos), t });
}
function commit(next) { setState(next); broadcast({ k: 'st', st: next }); }
function broadcast(m) { for (const c of conns.keys()) if (c.open) c.send(m); }

// ---------- connection ----------
const hubId = () => 'djsets-room-' + code;

async function connect() {
  const me = ++session;
  closePeer();
  draw();
  try { await loadScript(PEERJS, PEERJS_SRI); } catch { return retry(me, 4000); }
  if (me !== session) return;
  const p = peer = new Peer();
  const giveUp = setTimeout(() => { if (me === session && !linked) retry(me); }, 12000);
  p.on('error', e => {
    if (me !== session || linked) return;
    clearTimeout(giveUp);
    if (e.type === 'peer-unavailable') claim(me); else retry(me, 3000);
  });
  p.on('open', () => {
    if (me !== session) return;
    const c = hubConn = p.connect(hubId(), { reliable: true });
    c.on('open', () => {
      if (me !== session) return;
      clearTimeout(giveUp);
      samples = []; lastPong = Date.now();
      ping();
    });
    c.on('data', m => me === session && fromHub(m));
    c.on('close', () => me === session && retry(me));
  });
}
function retry(me, wait = 300) {
  if (me !== session) return;
  session++; const s = session;
  linked = false;
  closePeer(); draw();
  setTimeout(() => { if (s === session && code) connect(); }, wait + Math.random() * 1200);
}
function closePeer() {
  linked = false; isHub = false; hubConn = null; conns = new Map();
  if (peer) { const p = peer; peer = null; p.destroy(); }
}

// Nobody is holding the room: become its hub
function claim(me) {
  closePeer();
  const p = peer = new Peer(hubId());
  const giveUp = setTimeout(() => { if (me === session && !isHub) retry(me); }, 12000);
  p.on('open', () => {
    if (me !== session || isHub) return;
    clearTimeout(giveUp);
    if (st) st = { ...st, t: st.t - offset }; // carry the position over to this clock
    offset = 0; isHub = linked = true;
    countPeople(); draw();
    if (joined && st && !player) mountPlayer();
  });
  p.on('connection', c => {
    c.on('data', m => me === session && fromGuest(c, m));
    c.on('close', () => { conns.delete(c); countPeople(); });
  });
  p.on('disconnected', () => { if (me === session) setTimeout(() => { if (me === session && !p.destroyed && p.disconnected) p.reconnect(); }, 2000); });
  p.on('error', e => {
    if (me !== session) return;
    if (e.type === 'unavailable-id') { clearTimeout(giveUp); retry(me, 500); } // someone else won
    else if (!isHub) { clearTimeout(giveUp); retry(me, 3000); }
  });
}

function fromGuest(c, m) {
  if (!m || typeof m !== 'object' || c.dropped) return;
  const info = conns.get(c) || { since: 0 };
  info.seen = Date.now();
  conns.set(c, info);
  // Spam: in any 5 seconds, changes after the 6th are ignored, and after 40 messages the sender is disconnected
  if (info.seen - info.since > 5000) { info.since = info.seen; info.msgs = info.acts = 0; }
  if (++info.msgs > 40) { c.dropped = true; conns.delete(c); c.close(); countPeople(); return; }
  if (m.k !== 'ping' && ++info.acts > 6) return;
  if (m.k === 'ping') {
    if (info.joined !== !!m.joined) { info.joined = !!m.joined; countPeople(); }
    c.send({ k: 'pong', c: m.c, h: Date.now(), n: people });
  } else if (m.k === 'hello') {
    const theirs = cleanState(m.st);
    if (theirs && (!st || theirs.rev > st.rev)) commit(theirs);
    else c.send({ k: 'st', st });
  } else if (m.k === 'act') applyAct(m.a);
}
function fromHub(m) {
  if (!m || typeof m !== 'object') return;
  if (m.k === 'pong' && Number.isFinite(m.c) && Number.isFinite(m.h)) {
    const t = Date.now(), rtt = t - m.c;
    const old = offset;
    samples = [...samples.slice(-7), { rtt, off: m.h + rtt / 2 - t }];
    offset = samples.reduce((a, b) => b.rtt < a.rtt ? b : a).off; // the fastest reply is the most accurate
    lastPong = t;
    people = num(m.n, 1);
    if (!linked) {
      linked = true;
      hubConn.send({ k: 'hello', st: st && { ...st, t: st.t - old + offset } });
    }
    drawStatus();
  } else if (m.k === 'st') {
    const s = cleanState(m.st);
    if (s) setState(s); else draw();
  }
}
function ping() { if (hubConn?.open) hubConn.send({ k: 'ping', c: Date.now(), joined }); }
function countPeople() {
  if (!isHub) return;
  people = (joined ? 1 : 0) + [...conns.values()].filter(i => i.joined).length;
  drawStatus();
}

setInterval(() => {
  if (!code) return;
  if (isHub) {
    for (const [c, i] of conns) if (Date.now() - i.seen > 15000) { conns.delete(c); c.close(); countPeople(); }
  } else if (hubConn?.open) {
    if (Date.now() - lastPong > 9000) retry(session); else ping();
  }
}, 2000);

// ---------- keeping this person's player in step ----------
async function mountPlayer() {
  const mine = box = document.createElement('div');
  player = null; playerErr = ''; held = false; starts = 0; lead = 0; measure = false; misses = 0;
  vol.connect(null); // off until the new player is ready
  const info = detect(st.set.url);
  mine.className = 'player' + (info.h === 'aspect' ? ' video' : '');
  $('#roomPlayer').replaceChildren(mine);
  eye.disconnect(); onScreen = waiting = false; eye.observe(mine);
  // Mixcloud only finishes loading once its tab has been on screen, so report a slow player but keep waiting for it
  const slow = setTimeout(() => playerFailed(mine, new Error(`${SOURCES[info.src].name} hasn't loaded yet. It should start when this tab is on screen.`)), 25000);
  try {
    const p = await MAKE[info.src](mine, info);
    if (box !== mine) return;
    player = p; playerErr = ''; lastCmd = 0;
    vol.connect(p.knob);
    sync();
  } catch (e) { playerFailed(mine, e); }
  finally { clearTimeout(slow); }
}
function playerFailed(which, e) { if (box === which) { playerErr = e.message; player = null; drawStatus(); } }

let syncing = false;
async function sync() {
  if (syncing || !joined || !st || !player) return;
  syncing = true;
  const p = player;
  try {
    const at = await p.pos(), want = expected();
    if (!(dur > 0)) dur = await p.dur();
    if (p !== player) return;
    const state = p.state(), t = Date.now(), since = t - lastCmd;
    if (state === 'playing') held = false; // resumed with the player's own button
    const over = dur > 0 && want >= dur - 1;
    waiting = st.playing && !over && !held && state === 'paused' && box.classList.contains('video') && (document.hidden || !onScreen);

    if (!st.playing || over) {
      if (state === 'playing' && since > 700) { p.pause(); lastCmd = t; }
    } else if (held || waiting || state === 'ended') {
      // leave it alone
    } else if (state === 'paused') {
      // Commands take a moment. If it still isn't playing, the browser blocked it or the person paused it.
      if (since > 2500) {
        if (starts >= 2) { held = true; measure = false; } // time spent paused isn't seek delay
        else { starts++; p.play(); lastCmd = t; }
      }
    } else if (state === 'playing') {
      if (since > 2500) starts = 2; // it has played: a later pause is the person's own choice
      const drift = at - want;
      if (measure && t - lastSeek > 2500) { // learn how long this player takes to seek, and aim ahead by that
        if (Math.abs(drift) < 5) lead = Math.min(5, Math.max(0, lead - drift));
        measure = false;
      }
      const wait = Math.min(3500 * 2 ** misses, 30000); // back off if a player can't hold position
      if (Math.abs(drift) > 0.6 && t - lastSeek > wait) {
        p.seek(want + lead); lastSeek = lastCmd = t; measure = true; misses++;
      } else if (Math.abs(drift) <= 0.6 && t - lastSeek > 4000) misses = 0;
    }
    Room.debug = { at, want, drift: at - want, state, lead, held, isHub, people, rev: st.rev, offset };
  } catch (e) { console.warn('room sync', e); }
  finally { syncing = false; drawStatus(); }
}
setInterval(sync, 500);

// ---------- screen ----------
const clock = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };

function buildShell() {
  el.innerHTML = `
    <div class="roomHead"><h2>Listening room</h2><span id="roomStatus" role="status"></span>
      <button type="button" class="ghost" id="roomCopy">Copy room link</button>
      <button type="button" class="ghost" id="roomLeave">Leave</button></div>
    <p id="roomLocal" class="hint" hidden>This site is only running on your computer, so the link won't open for other people until you put the site online.</p>
    <div id="roomNow"></div>
    <div id="roomJoin"><button type="button" id="roomJoinBtn">Join and listen</button></div>
    <div id="roomPlayer"></div>
    <div id="roomHeld" hidden><span id="roomHeldMsg"></span><button type="button" id="roomCatch"></button></div>
    <div id="roomCtl">
      <button type="button" id="roomPP">Pause for everyone</button>
      <button type="button" class="ghost" id="roomBack" aria-label="Back 30 seconds">−30s</button>
      <input type="range" id="roomSeek" min="0" max="1" step="1" value="0" aria-label="Position in the set">
      <button type="button" class="ghost" id="roomFwd" aria-label="Forward 30 seconds">+30s</button>
      <span id="roomTime"></span>
    </div>
    <div id="roomVol"></div>`;
  vol = window.Volume.bar('room', 'Your volume'); // yours only: never sent to the room
  $('#roomVol').append(vol.el);
  $('#roomLocal').hidden = !/^(localhost|127\.|\[::1\]|$)/.test(location.hostname);
  $('#roomCopy').onclick = async e => {
    const b = e.currentTarget, u = new URL(location.href); u.hash = '';
    try { await navigator.clipboard.writeText(u.href); b.textContent = 'Link copied'; }
    catch { b.textContent = 'Copy it from the address bar'; }
    setTimeout(() => b.textContent = 'Copy room link', 2500);
  };
  $('#roomLeave').onclick = leave;
  $('#roomJoinBtn').onclick = join;
  $('#roomCatch').onclick = () => { if (waiting && !playerErr) return box.scrollIntoView({ block: 'center' }); if (playerErr) return mountPlayer(); held = false; starts = 1; lastCmd = Date.now(); lastSeek = 0; player?.play(); drawStatus(); };
  $('#roomPP').onclick = () => act({ type: st.playing ? 'pause' : 'play' });
  $('#roomBack').onclick = () => act({ type: 'seek', pos: expected() - 30 });
  $('#roomFwd').onclick = () => act({ type: 'seek', pos: Math.min(expected() + 30, dur || Infinity) });
  const r = $('#roomSeek');
  r.oninput = () => { dragging = true; $('#roomTime').textContent = `${clock(+r.value)} / ${clock(dur)}`; };
  r.onchange = () => { dragging = false; act({ type: 'seek', pos: +r.value }); };
}
function draw() {
  if (!code) return;
  $('#roomNow').innerHTML = st
    ? `<h3>${esc(st.set.djs.join(' b2b ') || st.set.title)}</h3><p>${esc(st.set.title)} · ${SOURCES[detect(st.set.url).src].name}</p>`
    : linked ? '<p>Nothing is playing yet. Choose “Play for the room” on any set below.</p>' : '';
  $('#roomJoin').hidden = joined || !st;
  $('#roomVol').hidden = !joined || !st;
  $('#roomCtl').hidden = !joined || !st;
  if (st) $('#roomPP').textContent = st.playing ? 'Pause for everyone' : 'Play for everyone';
  drawStatus();
}
function drawStatus() {
  if (!code) return;
  $('#roomStatus').textContent = !linked ? 'Connecting…' : `${people} listening`;
  $('#roomHeld').hidden = !(playerErr || waiting || (held && st?.playing));
  $('#roomHeldMsg').textContent = playerErr || (waiting && 'This set starts when the player is on screen.') || 'Paused for you only. The room is still playing.';
  $('#roomCatch').textContent = playerErr ? 'Try again' : waiting ? 'Show the player' : 'Catch up with the room';
  for (const b of $('#roomCtl').querySelectorAll('button,input')) b.disabled = !linked;
  if (st && !dragging) {
    const pos = dur > 0 ? Math.min(expected(), dur) : expected();
    $('#roomSeek').max = Math.max(1, Math.floor(dur));
    $('#roomSeek').value = pos;
    $('#roomTime').textContent = dur > 0 ? `${clock(pos)} / ${clock(dur)}` : clock(pos);
  }
}

// ---------- entering and leaving ----------
function setUrl(c) {
  const u = new URL(location.href);
  if (c) u.searchParams.set('room', c); else u.searchParams.delete('room');
  history.replaceState(null, '', u);
}
function enter(c) {
  code = c;
  st = null; offset = 0; joined = false;
  try { st = cleanState(JSON.parse(sessionStorage.getItem(saveKey()))); } catch {}
  el.hidden = false;
  document.body.classList.add('inroom');
  buildShell();
  window.DJApp.render(); // closes any solo player and switches the card buttons
}
function join() {
  joined = true;
  countPeople(); ping();
  draw();
  if (st) mountPlayer();
}
function leave() {
  session++;
  closePeer();
  code = null; st = null; joined = false; player = null; box = null; offset = 0;
  el.hidden = true; el.replaceChildren();
  document.body.classList.remove('inroom');
  setUrl(null);
  window.DJApp.render();
}
function newCode() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(12))].map(b => abc[b % abc.length]).join('');
}

const Room = window.Room = {
  // "Listen together" / "Play for the room" on a set card
  play(s) {
    const set = cleanSet(s);
    if (!set) return;
    if (!code) {
      const c = newCode();
      setUrl(c);
      enter(c);
      joined = true;
      setState({ rev: 1, set, playing: true, pos: 0, t: Date.now() });
      connect();
    } else {
      if (!linked) return;
      if (!joined) { joined = true; countPeople(); ping(); }
      act({ type: 'set', set });
    }
    window.scrollTo(0, 0);
  }
};
window.addEventListener('pagehide', () => { if (code) closePeer(); });
window.addEventListener('pageshow', e => { if (e.persisted && code) connect(); });

const invited = new URLSearchParams(location.search).get('room');
if (invited && /^[a-z0-9]{6,32}$/.test(invited)) { enter(invited); draw(); connect(); }
}
