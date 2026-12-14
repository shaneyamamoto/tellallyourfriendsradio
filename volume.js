// Volume control for one embedded player. Used by the players on set cards (app.js) and in listening rooms (room.js).
// Each player has its own level. A new player starts at the level last chosen in this browser.
{
const scripts = {};
function loadScript(src, sri) {
  return scripts[src] ||= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src;
    if (sri) { s.integrity = sri; s.crossOrigin = 'anonymous'; }
    s.onload = ok;
    s.onerror = () => { delete scripts[src]; s.remove(); no(new Error('Could not load ' + src)); };
    document.head.append(s);
  });
}

// One interface over the three players' volume, always 0 to 100
const KNOB = {
  youtube: p => ({
    set: v => { if (v) { p.unMute(); p.setVolume(v); } else p.mute(); },
    get: () => p.isMuted() ? 0 : p.getVolume() // YouTube has its own volume button, so follow it
  }),
  soundcloud: w => ({ set: v => w.setVolume(v) }),
  mixcloud: w => {
    // Mixcloud goes back to its own saved level around when the sound starts, so keep checking while it plays
    let v = 100;
    w.events.progress.on(async () => { if (Math.abs(await w.getVolume() - v / 100) > 0.005) w.setVolume(v / 100); });
    return { set: x => { v = x; w.setVolume(v / 100); } };
  }
};

// Get control of a player that is already on the page
const ATTACH = {
  async youtube(f) {
    await loadScript('https://www.youtube.com/iframe_api');
    await new Promise(r => window.YT.ready(r));
    return new Promise(ok => { const p = new YT.Player(f, { events: { onReady: () => ok(p) } }); });
  },
  async soundcloud(f) {
    await loadScript('https://w.soundcloud.com/player/api.js');
    const w = SC.Widget(f);
    await new Promise(ok => w.bind(SC.Widget.Events.READY, ok));
    return w;
  },
  async mixcloud(f) {
    await loadScript('https://widget.mixcloud.com/media/js/widgetApi.js');
    const w = Mixcloud.PlayerWidget(f);
    await w.ready;
    return w;
  }
};

const icon = waves => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor"/>${waves}</svg>`;
const ON = icon('<path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12"/>'), OFF = icon('<path d="m16 9 6 6m0-6-6 6"/>');

// iPhones and iPads don't let web pages change the volume
const fixed = (() => { const a = document.createElement('audio'); a.volume = 0.5; return a.volume !== 0.5; })();

// name: where to remember the level. Returns the bar to show, and connect(knob) for when the player is ready.
function bar(name, label) {
  const key = 'djsets.volume.' + name;
  const el = document.createElement('div');
  el.className = 'vol';
  if (fixed) { el.textContent = 'Use your device’s volume buttons.'; return { el, connect() {}, fail() {} }; }
  el.innerHTML = '<button type="button"></button><input type="range" min="0" max="100" step="1"><output></output>';
  const [btn, range, out] = el.children;
  range.setAttribute('aria-label', label);
  let level = 100, muted = false, knob = null, lastSet = 0, timer;
  try { level = Math.min(100, Math.max(1, parseInt(localStorage.getItem(key), 10) || 100)); } catch {}
  const heard = () => muted ? 0 : level;
  function draw() {
    range.value = heard();
    out.textContent = heard() + '%';
    const name = heard() ? 'Mute' : 'Unmute';
    if (btn.title !== name) { btn.innerHTML = heard() ? ON : OFF; btn.title = name; btn.setAttribute('aria-label', name); }
    btn.disabled = range.disabled = !knob;
  }
  function change(v, save) {
    if (v > 0) { level = v; muted = false; } else muted = true; // keep the old level for Unmute
    if (save && v > 0) try { localStorage.setItem(key, v); } catch {}
    draw();
  }
  function apply() { lastSet = Date.now(); knob?.set(heard()); }
  range.oninput = () => { change(+range.value, true); apply(); };
  btn.onclick = () => { change(heard() ? 0 : level); apply(); };
  draw();
  return {
    el,
    connect(k) {
      clearInterval(timer);
      knob = k;
      apply(); draw();
      if (k?.get) timer = setInterval(() => {
        if (!el.isConnected) return clearInterval(timer);
        const v = Math.round(k.get());
        if (Date.now() - lastSet > 1500 && Number.isFinite(v) && v !== heard()) change(v, true);
      }, 700);
    },
    fail() { el.textContent = 'Volume control didn’t load. Use the player’s own controls.'; }
  };
}

window.Volume = {
  loadScript, KNOB, bar,
  // For a player on a set card
  forFrame(f, src, label) {
    const b = bar('player', label);
    ATTACH[src](f).then(p => b.connect(KNOB[src](p)), () => b.fail());
    return b.el;
  }
};
}
