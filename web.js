// Looks for an artist's sets on the web, from the visitor's browser, when the archive has none, and adds them to it.
// Mixcloud's search is open to any site. YouTube's needs a key (see config.js).
// SoundCloud's terms don't allow its results here, so it gets a link instead.
{
const cache = new Map(); // search -> promise of { sets, failed }
const done = new Map(); // search -> { ids, failed } once its sets have been added
let timer, current = '';

const norm = s => ' ' + s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) {
    const e = (await r.json().catch(() => ({}))).error || {};
    throw Object.assign(new Error('HTTP ' + r.status), { reason: [...(e.details || []), ...(e.errors || [])].map(x => x.reason).filter(Boolean).join(' ') });
  }
  return r.json();
}

// What to tell people when YouTube refuses a search
function youtubeProblem({ reason = '' }) {
  if (/API_KEY_INVALID|keyInvalid/.test(reason)) return 'YouTube wasn’t searched: the key in config.js isn’t valid.';
  if (/quota|RATE_LIMIT/i.test(reason)) return 'YouTube wasn’t searched: today’s free searches are used up. They reset at midnight Pacific time.';
  if (/SERVICE_DISABLED|accessNotConfigured/.test(reason)) return 'YouTube wasn’t searched: turn on “YouTube Data API v3” for the key’s project in Google Cloud.';
  if (/REFERRER|API_KEY_SERVICE_BLOCKED|ipRefererBlocked/i.test(reason)) return 'YouTube wasn’t searched: the key’s restrictions in Google Cloud don’t allow this site.';
  return 'YouTube couldn’t be searched just now.';
}
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname); // setup notes are for the site's owner, not visitors

// ---------- who is playing, read from the set's title ----------
// The uploader is never used as the artist. Returns { djs, about }: about is true when the artist is the one
// searched for, false when the title names someone else (a guest on a mix series, or a channel was searched).
// Returns null when the title doesn't say who is playing.
const SHOW = /\b(mix(es|tape)?|podcast|radio|show|episode|ep|vol(ume)?|session(s)?|series|residency|festival|boiler ?room|cercle|lot ?radio|h[oö]r|nts|rinse|fact|mixmag|dj ?mag|essential|solid steel|resident advisor|live ?stream|stream|records|recordings|presents|takeover|showcase|part|set|stage|club|tour)\b/i;
const DATE = /\b(19|20)\d\d\b|\d+[./-]\d+|\b\d{1,2}(st|nd|rd|th)\b/;
const same = (a, b) => norm(a) === norm(b);
const bare = s => norm(s).replace(/ /g, '');

function names(part) {
  return part
    .replace(/\s*[([].*?[)\]]/g, '')
    .replace(/^\s*(ft|feat)\.?\s+/i, '')
    .replace(/\s+(w\/|with|feat\.?|ft\.?|live|dj set|in the mix|mix|boiler room|for cercle|essential mix)(\s.*)?$/i, '')
    .split(/\s+(?:b2b|vs\.?|&|and)\s+|\s*,\s*(?:&\s*|and\s+)?/i)
    .map(s => s.trim()).filter(Boolean);
}
function readTitle(title, q, uploader) {
  const text = title.replace(/\s*[([].*?[)\]]/g, ' ').replace(/\s+/g, ' ').trim() || title;
  const parts = text.split(/\s+[-–—|_]+\s+|\s+for\s+(?=cercle)|\s+\/{1,2}\s+|\s*@\s*|:\s+|\s+at\s+/i).map(s => s.trim()).filter(Boolean);
  // A channel or show was searched, not an artist
  const channel = SHOW.test(q) || /\b(audio|label|recs|music|collective|soundsystem)\b/i.test(q);
  if (!channel) {
    // "Ben UFO - Hessle Audio": a label was searched, and the title leads with a DJ the archive knows
    const isDJ = window.DJApp?.isDJ, lead = names(parts[0] || '');
    if (isDJ && !isDJ(q) && !/essential|guest/i.test(text) && lead.length && lead.length <= 5 && lead.every(isDJ)
      && parts.slice(1).some(part => norm(part).startsWith(norm(q)))) return { djs: lead, about: false };
    // "Four Tet b2b Ben UFO", "Floating Points & Four Tet", "Bicep"
    for (const part of parts) { const n = names(part); if (n.length <= 5 && n.some(x => same(x, q))) return { djs: n, about: true }; } // longer is a tracklist
    // "WARM by Ben UFO and Jackmaster"
    const by = text.match(/\bby\s+(.+)$/i);
    if (by) { const n = names(by[1]); if (n.length <= 5 && n.some(x => same(x, q))) return { djs: n, about: true }; }
    // "Bicep Boiler Room x AVA Festival DJ Set"
    const starts = parts.find(part => norm(part).startsWith(norm(q)) && !/\bpresents?\b/i.test(part));
    // "Carl Cox" isn't a set by "Carl": whatever follows the name has to be about the show
    if (starts && new RegExp('^\\W*' + SHOW.source, 'i').test(starts.slice(q.length))) return { djs: [starts.slice(0, q.length)], about: true };
  }
  // Someone else: the first part that isn't the show, the channel, a date or the words searched for
  const who = parts.find(part => {
    const plain = part.replace(/\s*[([].*?[)\]]/g, '');
    return /\p{L}/u.test(plain) && plain.length <= 60 && !SHOW.test(plain) && !DATE.test(plain) && !/\s#?\d+$/.test(plain)
      && !norm(plain).includes(norm(q)) && !bare(uploader).includes(bare(plain));
  });
  const n = who ? names(who) : [];
  return n.length && n.length <= 5 ? { djs: n, about: false } : null;
}
// When some sets are by the artist searched for, only those count. Otherwise it was a show or a label, and all do.
const keep = list => list.some(x => x.who.about) ? list.filter(x => x.who.about) : list;

// ---------- did the artist really play it? ----------
// Fans also name mixes after the artists whose tracks they used ("Tchami vs Oliver Heldens", "Aphex Twin (Ambient Mix)").
// A set counts when the artist uploaded it, or when it names an event, show, station, club or label.
const FAN = /\b(tribute|homage|appreciation of|inspired by|in the style of|style mix|fan ?(made|mix)|unofficial|best of|greatest|hits|top \d+|megamix|mash-?ups?|non-?stop|playlist|discography|production mix|all tracks|only tracks|(songs?|music|tracks|tunes) (by|of|from)|compiled by|(re)?mixed( live)? by|mix by|vinyl only mix|warm ?up (set )?(for|@)|opening set for|my (opening|warm)|(deep|future|tropical|tech|afro|melodic)? ?(house|techno|trance|edm|amapiano) (party )?mix (19|20)\d\d|mix \(?(19|20)\d\d ?- ?(19|20)\d\d)/i;
const FAN_NOTES = /\b(tribute (mix|to)|my (own )?(tribute|favou?rite (tracks|songs|tunes))|i (decided|wanted) to (put together|make|mix|create)|i('ve| have)? (put together|made|created|mixed|compiled|recorded) (this|a|an|my)|(mixed|compiled|selected) by me|fan ?(made|mix)|unofficial|first attempt at mixing|featuring (the )?(works|tracks|music|songs) (of|by))/i;
const PLAYED = /@|\blive\b|\bat\b|\b(boiler ?room|cercle|lot ?radio|h[oö]r|nts|rinse|bbc|radio|fm|sirius|kexp|essential mix|guest ?mix|exclusive( guest)? mix|promo mix|podcast|podcats|cast|resident advisor|ra[. ]?\d+|fact|xlr8r|mixmag|dj ?mag|fabric(live)?|dj-?kicks|global underground|dekmantel|awakenings|tomorrowland|ultra|umf|edc|coachella|creamfields|glastonbury|sonar|sonus|movement|time ?warp|lollapalooza|burning man|defqon|qlimax|amf|ade|festival|fest|club|warehouse|terrace|rooftop|beach|boat|cruise|closing|opening|takeover|residency|session|sessions|series|show|showcase|episode|state of trance|asot|group therapy|live ?stream|set|lab|nature ?one|mix mission|drumcode|afterlife)\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2}(st|nd|rd|th)?,? )?(19|20)\d\d|\d{1,2}[-./ ]\d{1,2}[-./ ]\d{2,4}|(19|20)\d\d[-./]\d\d/i;
const OFFICIAL = /\b(radio|fm|records?|recordings|label|festival|fest|club|magazine|(mix)?mag|podcasts?|events?|sessions?|ibiza|xlr8r|fact|fabric|ultra|insomniac|ukf|dmy|lwe|nts|rinse|boiler room|cercle|official)\b/i;
// A list of names is a tracklist or a radio show's playlist: "Show 642 | Lunice | Erykah Badu | Daedelus"
const listed = title => (title.match(/\s[|•]\s|,\s|\s-\s/g) || []).length >= 3 && !/@|\b(b2b|live|festival|defqon|qlimax|q-base|x-qlusive|freaqshow|guest mix)\b/i.test(title);
// "Mix for Jyoty" is by someone else, and "Madlib Mix" says nothing but whose tracks it uses
const about = (title, d) => norm(title).includes(' for ' + norm(d).trim() + ' ') || new RegExp('^ ' + norm(d).trim().replace(/[^\p{L}\p{N} ]/gu, '') + '( \\w+)? mix $', 'u').test(norm(title));
function played(title, djs, uploader, notes = '') {
  const own = djs.some(d => bare(uploader).replace(/(official|music|dj)$/, '') === bare(d).replace(/^dj/, '') || same(uploader, d));
  if (own) return true;
  const rest = djs.reduce((t, d) => t.replace(new RegExp('(?<!(inspired|songs?|music|tracks|tunes|style|tribute) )\\bby ' + d.replace(/[^\p{L}\p{N} ]/gu, '.'), 'iu'), ''), title); // "mixed by Pete Tong" is fine on a Pete Tong set
  return !FAN.test(rest) && !FAN_NOTES.test(notes) && !norm(notes).includes(' mixed by ' + norm(uploader).trim() + ' ') && !listed(title) && !djs.some(d => about(title, d)) && (rest !== title || PLAYED.test(title) || OFFICIAL.test(uploader));
}

async function mixcloud(q) {
  const d = await getJson(`https://api.mixcloud.com/search/?type=cloudcast&limit=60&q=${encodeURIComponent(q)}`);
  return keep(d.data
    .filter(r => r.audio_length >= 1200 && norm(r.name).includes(norm(q)))
    .map(r => ({ r, who: readTitle(r.name, q, r.user.name) }))
    .filter(x => x.who && played(x.r.name, x.who.djs, x.r.user.name)))
    // NTS shows don't play on other sites, so they go last
    .sort((a, b) => (a.r.user.username === 'NTSRadio') - (b.r.user.username === 'NTSRadio') || b.r.play_count - a.r.play_count)
    .map(({ r, who }) => ({
      title: r.name, djs: who.djs, url: 'https://www.mixcloud.com' + r.key, date: r.created_time.slice(0, 10),
      notes: `${Math.round(r.audio_length / 60)} min, uploaded by ${r.user.name}`,
      ...(r.user.username === 'NTSRadio' && { embed: false })
    }));
}

async function youtube(q, key) {
  const d = await getJson('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams({
    part: 'snippet', type: 'video', videoEmbeddable: 'true', videoDuration: 'long', maxResults: 15, q: q + ' dj set', key
  }));
  const plain = s => new DOMParser().parseFromString(s, 'text/html').body.textContent; // titles arrive HTML-escaped
  const info = d.items.length ? await lookUp(d.items.map(i => i.id.videoId), key) : new Map(); // leaves out videos made for kids
  return keep(d.items
    .filter(i => info.has(i.id.videoId))
    .map(i => ({ id: i.id.videoId, title: plain(i.snippet.title), by: plain(i.snippet.channelTitle), date: i.snippet.publishedAt.slice(0, 10) }))
    .filter(v => norm(v.title + ' ' + v.by).includes(norm(q)) && !/full album|official (music )?video|aftermovie|reaction/i.test(v.title))
    .map(v => ({ v, who: readTitle(v.title, q, v.by) }))
    .filter(x => x.who && played(x.v.title, x.who.djs, x.v.by, info.get(x.v.id).about)))
    .map(({ v, who }) => ({ title: v.title, djs: who.djs, url: 'https://www.youtube.com/watch?v=' + v.id, date: v.date, notes: 'Uploaded by ' + v.by, via: 'youtube', got: Date.now() }));
}
// Current details of YouTube videos, by id. Videos that were deleted, made private or made for kids are left out.
async function lookUp(ids, key = window.DJ_CONFIG?.youtubeKey?.trim()) {
  if (!key) throw new Error('No YouTube key');
  const found = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const d = await getJson('https://www.googleapis.com/youtube/v3/videos?' + new URLSearchParams({ part: 'snippet,status', id: ids.slice(i, i + 50).join(), key }));
    for (const v of d.items) if (v.status.embeddable && !v.status.madeForKids) {
      found.set(v.id, { title: v.snippet.title, date: v.snippet.publishedAt.slice(0, 10), notes: 'Uploaded by ' + v.snippet.channelTitle, about: v.snippet.description });
    }
  }
  return found;
}
function find(q) {
  const k = norm(q);
  if (!cache.has(k)) {
    const key = window.DJ_CONFIG?.youtubeKey?.trim();
    const jobs = [['Mixcloud', mixcloud(q)], ...(key ? [['YouTube', youtube(q, key)]] : [])];
    cache.set(k, Promise.allSettled(jobs.map(j => j[1])).then(res => {
      const failed = jobs.flatMap(([name], i) => res[i].status === 'fulfilled' ? []
        : name === 'YouTube' ? youtubeProblem(res[i].reason) : `${name} couldn’t be searched just now.`);
      if (failed.length) cache.delete(k); // let the next search try again
      return { sets: res.flatMap(r => r.value || []), failed };
    }));
  }
  return cache.get(k);
}

// What to add from a search: at most 12 from Mixcloud, not counting the ones already in the archive
function pick(sets) {
  let n = 0;
  return sets.filter(s => s.via === 'youtube' || (!window.DJApp.knows(s) && ++n <= 12));
}

// Mixcloud's search leaves out the uploader's notes, which often say a mix is a tribute, so read them before adding a set
async function checked(sets) {
  const ok = await Promise.all(sets.map(async s => {
    if (s.via === 'youtube') return true; // already checked
    try {
      const r = await getJson(s.url.replace('www.mixcloud.com', 'api.mixcloud.com'));
      return played(s.title, s.djs, r.user.name, r.description || '');
    } catch { return true; }
  }));
  return sets.filter((s, i) => ok[i]);
}

async function run(q) {
  const box = document.querySelector('#web');
  if (!box) return;
  const { esc, addSets, render } = window.DJApp;
  box.innerHTML = `<p class="empty" role="status">Searching the web for “${esc(q)}”…</p>`;
  const { sets, failed } = await find(q), fresh = await checked(pick(sets));
  if (current !== q || !box.isConnected) return; // they've typed something else since
  done.set(norm(q), { ids: addSets(fresh), failed });
  render(); // shows the new sets in the list, then calls show() below
}

// SoundCloud doesn't allow its results on this site, so this opens its own search, for sets over 30 minutes
function soundcloudLink(q) {
  const { norm: plain, ALSO } = window.DJApp, name = Object.keys(ALSO).find(n => plain(n) === plain(q));
  return `<a class="scBtn" href="https://soundcloud.com/search/sounds?q=${encodeURIComponent((ALSO[name] || q) + ' dj set')}&amp;filter.duration=epic" target="_blank" rel="noopener">Search SoundCloud</a>`;
}

function report(box, q) {
  const { ids, failed } = done.get(norm(q));
  box.innerHTML = reportHtml(q, ids.length, failed);
  if (ids.length) box.querySelector('.undo').onclick = () => { done.set(norm(q), { ids: [], failed }); window.DJApp.removeSets(ids); };
}
function reportHtml(q, n, failed) {
  const { esc } = window.DJApp, enc = encodeURIComponent(q);
  return `<p class="hint" role="status">${n
      ? `Added ${n} set${n > 1 ? 's' : ''} from the web for “${esc(q)}”. They’re saved in this browser. <button type="button" class="ghost undo">Undo</button>`
      : `No new sets found on the web for “${esc(q)}”.`}</p>
    ${failed.map(f => `<p class="hint">${f}</p>`).join('')}
    ${LOCAL && !window.DJ_CONFIG?.youtubeKey?.trim() ? '<p class="hint">YouTube wasn’t searched: it needs a free key in config.js. The steps are in README.md. (Only you see this note.)</p>' : ''}
    <p class="webMore">Keep looking on
      <a href="https://www.youtube.com/results?search_query=${enc}+dj+set" target="_blank" rel="noopener">YouTube</a>
      <a href="https://www.mixcloud.com/search/?q=${enc}" target="_blank" rel="noopener">Mixcloud</a> ${soundcloudLink(q)}</p>`;
}

// ---------- "Search the web for more" under one DJ's sets ----------
const more = new Map(); // DJ -> { busy } while searching, then { ids, failed }
const button = label => `<button type="button" class="ghost go">${label}</button>`;

function moreHtml(name) {
  const m = more.get(name);
  if (!m) return `<p class="find">${button('Search the web for more')} ${soundcloudLink(name)}</p>`;
  if (m.busy) return '<p class="hint" role="status">Searching the web…</p>';
  return reportHtml(name, m.ids.length, m.failed) + (m.failed.length ? button('Try again') : '');
}
async function searchMore(name) {
  const { addSets, showFound, slug, norm: plain, ALSO } = window.DJApp;
  const boxes = () => [...document.querySelectorAll('#main .more')].filter(b => b.dataset.name === name);
  const draw = () => boxes().forEach(b => (b.innerHTML = moreHtml(name)));
  const earlier = more.get(name)?.ids || [];
  more.set(name, { busy: true });
  draw();
  const alias = ALSO[name], { sets, failed } = await find(alias || name);
  // Only sets this DJ plays: a search can also turn up other people's
  const theirs = sets.map(s => alias ? { ...s, djs: s.djs.map(d => plain(d) === alias ? name : d) } : s)
    .filter(s => s.djs.some(d => slug(d) === slug(name)));
  const ids = addSets(await checked(pick(theirs)));
  more.set(name, { ids: [...earlier, ...ids], failed });
  draw();
  showFound(boxes()[0], ids);
}
document.addEventListener('click', e => {
  const b = e.target.closest('.more .go, .more .undo');
  if (!b) return;
  const { name } = b.closest('.more').dataset;
  if (b.matches('.go')) return searchMore(name);
  const { ids } = more.get(name);
  more.delete(name);
  window.DJApp.removeSets(ids);
});

window.WebSearch = {
  readTitle, played, lookUp, moreHtml,
  // Called after each render while there is something in the search box
  show(q, nothingHere) {
    clearTimeout(timer);
    current = q;
    const box = document.querySelector('#web');
    if (!box || q.length < 2) return;
    if (done.has(norm(q)) && !done.get(norm(q)).failed.length) report(box, q);
    else if (done.has(norm(q))) { report(box, q); done.delete(norm(q)); } // the next search tries again
    else if (nothingHere) timer = setTimeout(run, 1200, q); // wait until they stop typing, since what's found is saved
    else {
      box.innerHTML = `<p class="find"><button type="button" class="ghost">Search the web for more</button> ${soundcloudLink(q)}</p>`;
      box.querySelector('button').onclick = () => run(q);
    }
  }
};
}
