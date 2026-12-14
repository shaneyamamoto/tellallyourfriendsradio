# Tell All Your Friends Radio

A static site that collects DJ sets from YouTube and Mixcloud, sorted by DJ.

- **Home**: every DJ, grouped by letter. Each DJ's solo sets are grouped by source, followed by their B2B sets.
- Clicking a DJ's name on a set opens that DJ's section. `#dj-name` at the end of the address links straight to it.
- **Listening rooms** (`?room=code`): everyone with the link hears the same set at the same moment.
- Players load only when you click **Play here**, so a large library stays fast.
- **Volume**: every player has its own slider, and the speaker icon mutes it (`volume.js`). In a listening room the slider changes only your own sound.

## Adding sets

Edit `sets.js`. Paste the normal page URL and the source is detected for you:

```js
{ title: "Live at X", djs: ["DJ One", "DJ Two"], url: "https://www.mixcloud.com/...", date: "2025-06-01", where: "Berlin" }
```

More than one name in `djs` makes it a b2b. You can also use **Add a set** on the page. Those sets are saved in your browser only, so click **Copy library** and paste the result into `sets.js` to keep them.

Other links (Bandcamp, NTS and so on) are listed under "Other links" with an open button. They don't play inline.

## Popular DJs

`popular.js` holds about 2,800 Mixcloud sets by popular DJs, gathered on 2026-12-14 with a search for each DJ. The names come from the DJ Mag Top 100 (2026), Nylon's dance list, Techno Airlines' directory and a hand-picked list across genres. Many are fan uploads, marked "Uploaded by". YouTube and SoundCloud sets were removed because they had been collected from feeds, which those sites don't allow.

Each DJ has at most a few sets per source. Artists are read from the titles, so expect the odd mistake: delete a set's line to remove it. Dates are usually upload dates. The daily scan reads this file but never changes it, and it doesn't search again for these DJs.

## Listening rooms

Click **Listen together** on a set, then **Copy room link** and send it. People who open it click **Join and listen**.

- Anyone in the room can play, pause, skip or change the set for everyone. Anyone with the link can join.
- Pausing inside the player itself pauses only you. **Catch up with the room** brings you back.
- If the person who started the room leaves, someone else's browser takes over. A room ends when everyone has left.
- Sets marked `embed: false` can't be played in a room.

The code is in `room.js`. Browsers connect directly to each other using PeerJS, whose free public service introduces them, so there is no server to run. Because connections are direct, people in a room can technically see each other's IP address, and some strict work or school networks may block it.

## The providers' rules

Checked on 2026-12-14. This is a careful reading, not legal advice, and terms change.

- **Keep the site personal and non-commercial.** No ads, sponsors or paid access. Mixcloud allows its players only on personal, non-commercial sites. For anything bigger, ask support@mixcloud.com first.
- **SoundCloud is only a search button.** Its terms don't allow its player or search results on a site that collects sets without its written consent, so SoundCloud links are left out of the list and can't be added.
- **The scan doesn't read YouTube or SoundCloud.** Their terms don't allow automated access outside their official APIs. The channel lists are kept under `off` in `scan-config.json`.
- **YouTube search results are refreshed or deleted within 30 days**, and **Copy library** leaves them out. To keep one for good, add it yourself with **Add a set**.
- **Don't cover, shrink or hide the players**, and never put `config.js` in the repository: YouTube doesn't allow keys in open source projects.
- `privacy.html` gives `contact@tayfradio.com` as the contact address. Namecheap forwards it, so keep that working.

Terms: [YouTube API policies](https://developers.google.com/youtube/terms/developer-policies), [YouTube player rules](https://developers.google.com/youtube/terms/required-minimum-functionality), [SoundCloud](https://soundcloud.com/terms-of-use), [Mixcloud](https://www.mixcloud.com/terms/).

## Security

- `index.html` lists the only addresses the page may load from or send to (`Content-Security-Policy`). To use a new player or service, add its address there.
- `serve.ps1` answers only this computer, and hands out only the site's own pages, styles and scripts.
- The YouTube key is limited to one API and to this site's address. Its Google Cloud project has no billing account. Keep it that way: without one, Google can't charge for it.
- Never put passwords, card details or other keys in this folder. Everything in the site's `.js` files is readable by visitors.

## Daily scan

`scan.ps1` looks for new sets and writes them to `found.js`, which the site shows alongside `sets.js` and `popular.js`. It never changes `sets.js`. New finds carry a "New" label for a week.

| Source | What it adds |
| --- | --- |
| Mixcloud | For each DJ in `sets.js`: their own uploads and FACT mixes, if the DJ's name is in the title |

Settings are in `scan-config.json`:

- `addNewDjs`: `true` also adds DJs you don't have yet, when a source posts them. `false` adds sets only for DJs you already have.
- `ignore`: links to remove for good, for example `["https://www.youtube.com/watch?v=..."]`.
- `mixcloud`: uploaders to trust besides the DJs themselves. `off` lists the channels that are no longer scanned.

When it runs:

- **On this computer:** once a day while `serve.ps1` is running. To scan right now: `powershell -ExecutionPolicy Bypass -File scan.ps1`
- **On GitHub:** every day at 06:17 UTC through `.github/workflows/daily-scan.yml`, with your computer off. See "Putting it online".

The date on a found set is usually the upload date.

## Web search

When a search finds nothing in the archive, the site searches Mixcloud from the visitor's browser and adds what it finds to the archive in that browser only. **Undo** removes everything that search added, and **Remove** on a card removes one set. Removed sets aren't added back. When the archive already has matches, **Search the web for more** does the same. That button is also at the top of every DJ section, where it adds only sets that DJ plays. Each new YouTube search uses part of the key's free daily allowance (about 100 searches a day, shared by all visitors).

Artists are read from the set titles, never from the uploader. A set is skipped when its title doesn't say who is playing. Fan-made mixes are skipped too: unless the artist uploaded it, a set has to name a real event, show, station, club or label, and its title and description can't read like a tribute or a tracklist (`played()` in `web.js`).

To include YouTube you need a free key from Google. Until there is one, only Mixcloud is searched.

1. Go to https://console.cloud.google.com and create a project.
2. Open **APIs & Services > Library**, find **YouTube Data API v3** and click **Enable**.
3. Open **APIs & Services > Credentials** and choose **Create credentials > API key**.
4. Restrict the key. Under application restrictions choose **Websites** and add `http://localhost:8765/*`, plus your site's address once it's online. Under API restrictions choose **YouTube Data API v3**.
5. Put the key between the quotes in `config.js` (create it if it's missing: `window.DJ_CONFIG = { youtubeKey: "" };`), save, and reload the site.

The free allowance is about 100 searches a day, shared by everyone who uses the site. SoundCloud doesn't allow its results on a site like this, so every search and DJ section has a **Search SoundCloud** button that opens SoundCloud's own search instead.

## Running it

YouTube embeds need the page served over http (not opened as a file):

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

Then open http://localhost:8765.

## Putting it online

GitHub hosts the site for free (GitHub Pages) and runs the daily scan. The free plan needs a **public** repository, so anyone can read the code. Your YouTube key isn't in it: `.gitignore` keeps `config.js` out, and GitHub stores the key as a secret.

1. On GitHub, create an empty public repository (no README, no .gitignore).
2. In its **Settings > Secrets and variables > Actions**, add a repository secret called `YOUTUBE_KEY` with your key.
3. In **Settings > Pages**, set Source to **GitHub Actions**.
4. Push this folder to a branch called `main`. Use git for this, not GitHub's upload page: the upload page ignores `.gitignore` and would publish `config.js`. Commit with your GitHub `noreply` address (Settings > Emails), because commit addresses are public.
5. In Google Cloud, add the site's address to the key's allowed websites, for example `https://USERNAME.github.io/*`.

Every push publishes the site, and so does the daily scan. The key is still readable on the live site, as any browser key is. Its restrictions are what protect it.

### Your own domain

1. In **Settings > Pages > Custom domain**, enter `tayfradio.com`. Do this before step 2, so nobody else can claim the domain on GitHub.
2. Where you bought the domain, add four `A` records for `@`: `185.199.108.153`, `185.199.109.153`, `185.199.110.153` and `185.199.111.153`. Add a `CNAME` record for `www` pointing to `USERNAME.github.io`.
3. When GitHub shows the domain as working (up to a day), tick **Enforce HTTPS**.
4. In Google Cloud, add `https://tayfradio.com/*` and `https://www.tayfradio.com/*` to the key's allowed websites.
