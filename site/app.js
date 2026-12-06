// Magpie archive window. All captured text is inserted as text, never as HTML.
let sources = [];
let filter = '';
const $ = (s) => document.querySelector(s);

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

// The published site is this same page, read-only: it reads one data file, its images are
// resized copies, and nothing on it can change the archive.
const STATIC = window.GFE_STATIC || null; // { img: base address of the published images }
if (STATIC) document.documentElement.classList.add('static');

const api = (path, method = 'GET', body) => STATIC ? (path === '/api/sources' ? fetch('data.json').then((r) => r.json()) : Promise.resolve({})) :
  fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) }).then(async (r) => {
    const data = await r.json();
    // The page is newer than the server it is talking to.
    if (r.status === 404 && data.error === 'not found') data.error = 'Magpie needs a restart to finish updating: stop it and run npm start again';
    return data;
  });

// Two panes, one each side of the list: side 0 (left, "s" in the address) and side 1 (right, "r").
// Each opens a source of its own. A phone has only the first.
const phone = matchMedia('(max-width: 820px)');
const KEYS = ['s', 'r'];
const params = () => new URLSearchParams(location.hash.slice(1));
const idOn = (side) => (side && phone.matches ? null : params().get(KEYS[side]));
// One side can be expanded to fill the window ("x" in the address); the list then sits at the
// far edge and the other side waits, as it was, until the expanded one is collapsed.
const expanded = () => (phone.matches ? null : { 0: 0, 1: 1 }[params().get('x')] ?? null);
const setExpanded = (side) => { const p = params(); if (side == null) p.delete('x'); else p.set('x', String(side)); location.hash = p.toString(); };
// Where the list stands between the two sides when neither is expanded: 0.5 is the middle.
// Dragging either edge of the list moves it, and the choice is remembered on this computer.
const SPLIT_KEY = 'gfe-split';
const splitNow = () => { let f = NaN; try { f = parseFloat(localStorage.getItem(SPLIT_KEY)); } catch {} return f > 0.04 && f < 0.96 ? f : 0.5; };
function applyExpanded() {
  const x = expanded();
  document.body.classList.toggle('x0', x === 0);
  document.body.classList.toggle('x1', x === 1);
  const f = splitNow();
  document.body.style.gridTemplateColumns = x == null && !phone.matches && Math.abs(f - 0.5) > 0.004 ? `minmax(0, ${f}fr) var(--side) minmax(0, ${1 - f}fr)` : '';
  syncTucks();
  return x;
}
// ✕ closes whatever this side has open and goes back to the resting layout: two sides with the
// list between them. It never hands the window to the other side, so pressing it twice cannot
// swap one full-width side for the other.
const closePane = (side) => { const p = params(); p.delete(KEYS[side]); p.delete('x'); location.hash = p.toString(); };
// The big buttons at the top of a pane. ✕ shows only where there is something to close: a source
// that is open here, or a side that fills the window. Expand shows on an open source in the
// two-sided layout; a side that is put away comes back from its strip at the window edge.
function paneButtons(side) {
  const isWide = expanded() === side, open = !!idOn(side);
  return [
    (open || isWide) && h('button', { className: 'hide', title: open ? 'Close this and go back to all sources' : 'Back to two sides, with the list between them', 'aria-label': 'Close', onclick: () => closePane(side) }, '✕'),
    open && h('button', { className: 'grow', title: isWide ? 'Back to two sides, with the list between them' : 'Give this side the whole window', onclick: () => setExpanded(isWide ? null : side) },
      isWide ? (side ? '→ Collapse' : 'Collapse ←') : (side ? '← Expand' : 'Expand →')),
  ].filter(Boolean);
}
// The strip a put-away side leaves at the window edge, labelled Show panel.
function syncTucks() {
  for (const b of document.querySelectorAll('.tuck')) {
    b.replaceChildren(h('span', {}, 'Show panel'));
  }
}
for (const b of document.querySelectorAll('.tuck')) b.addEventListener('click', () => setExpanded(null));
const hashFor = (side, id) => { const p = params(); if (id) p.set(KEYS[side], id); else p.delete(KEYS[side]); return `#${p}`; };
const go = (id, side = 0) => { location.hash = hashFor(side, id).slice(1); };
const paneEls = () => [$('#main'), $('#main2')];
// What scrolls: each pane on a wide screen, the window on a phone.
const getY = (main) => (phone.matches ? window.scrollY : main.scrollTop);
const setY = (main, y, smooth) => (phone.matches ? window : main).scrollTo({ top: y, behavior: smooth ? 'smooth' : 'instant' });
// small: the grid-sized copy, where the published site has one.
const imgUrl = (s, file, small) => (STATIC ? `${STATIC.img}/${s.id}/${small ? `t/${/\.gif$/i.test(file) ? file : file.replace(/\.\w+$/, '') + '.webp'}` : file}` : `/img/${s.id}/${file}`);
const out = (s, url) => (STATIC ? url : `/go?s=${s.id}&u=${encodeURIComponent(url)}`);
const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return u; } };
const pretty = (u) => { try { const x = new URL(u); return (x.host.replace(/^www\./, '') + x.pathname).replace(/\/$/, ''); } catch { return u; } };
const when = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const cssUrl = (u) => `background-image:url("${u}")`;

// The image that stands for a source: the one picked by hand, else its first real image.
const coverOf = (s) => (s.cover && s.images.find((i) => i.id === s.cover) || s.images.find((i) => i.kind !== 'screenshot') || {}).file || s.avatar || s.images[0]?.file || '';
// Each source gets the next colour along the spectrum, in the order it joined the archive, so
// adding a source extends the run instead of reshuffling the ones already there.
const HUE_START = 28, HUE_STEP = 23;
function toneOf(s) {
  const rank = sources.filter((x) => (x.createdAt || '') < (s.createdAt || '')).length;
  return { color: `oklch(0.63 0.115 ${(((HUE_START - rank * HUE_STEP) % 360) + 360) % 360})`, ink: '#fff' };
}
const colorOf = (s) => toneOf(s).color;
const paint = (s) => { const t = toneOf(s); return `--c:${t.color};--t:${t.ink}`; };
// Docked images are the featured ones: shown at double width, with the rest of the grid flowing
// around them. The public site gets the same list as "featured".
const featuredOf = (s) => ((STATIC ? s.featured : s.queue) || []).filter((id) => s.images.some((i) => i.id === id));

// ---------- Instagram ----------
// The dock as one Instagram post. Nothing is posted from here until "Post now" is pressed on
// the panel, which shows the very images and caption that will go up.
function instagramCaption(s) {
  const r = s.research?.result;
  const ig = (/instagram/i.test(s.platform || '') && s.handle) || (r?.accounts || []).find((a) => /instagram/i.test(`${a.platform} ${a.url}`))?.handle || '';
  const site = r?.website || s.links.map((l) => l.url).find((u) => !PLACES[host(u).toLowerCase()] && !PLATFORMS.test(host(u).toLowerCase().split('.').slice(-2).join('.')));
  return [`${s.name}${ig ? ` (@${String(ig).replace(/^@/, '')})` : ''}`, site ? pretty(site).split('/')[0] : ''].filter(Boolean).join('\n');
}
async function openInstagram(s) {
  document.querySelector('#igpanel')?.remove();
  let pad = localStorage.getItem('magpie-ig-pad') || 'FFFFFF';
  let prepared = null, busy = false;
  const caption = h('textarea', { rows: 5, maxLength: 2200, spellcheck: true }, instagramCaption(s));
  const strip = h('div', { className: 'ig-strip' });
  const note = h('p', { className: 'ig-note' });
  const post = h('button', { className: 'btn', disabled: true }, 'Post now');
  const close = () => panel.remove();
  const padBtn = (hex, label) => h('button', { className: `ig-pad${pad === hex ? ' on' : ''}`, 'data-pad': hex, onclick: () => { pad = hex; localStorage.setItem('magpie-ig-pad', hex); panel.querySelectorAll('.ig-pad').forEach((b) => b.classList.toggle('on', b.dataset.pad === hex)); make(); } }, label);
  const panel = h('div', { id: 'igpanel', onclick: (e) => { if (e.target === panel && !busy) close(); } },
    h('div', { className: 'ig-box' },
      h('header', {}, h('b', {}, 'Post to Instagram'), h('button', { className: 'quiet', onclick: () => { if (!busy) close(); } }, 'Cancel')),
      strip, note,
      h('div', { className: 'ig-row' }, h('span', {}, 'Space around images'), padBtn('FFFFFF', 'White'), padBtn('000000', 'Black')),
      h('label', {}, 'Caption', caption),
      h('div', { className: 'ig-row end' }, post)));
  document.body.append(panel);

  async function make() {
    prepared = null; post.disabled = true;
    strip.replaceChildren(h('span', { className: 'ig-wait' }, h('span', { className: 'spin' }), 'Preparing the images…'));
    const r = await api(`/api/sources/${s.id}/instagram/prepare`, 'POST', { pad });
    if (r.error) { strip.replaceChildren(h('span', { className: 'ig-wait' }, r.error)); return; }
    prepared = r;
    strip.replaceChildren(...r.images.map((i, n) => h('figure', {}, h('img', { src: imgUrl(s, i.file), alt: '' }), h('figcaption', {}, String(n + 1)))));
    const padded = r.images.filter((i) => i.padded).length;
    note.textContent = `${r.images.length} image${r.images.length === 1 ? '' : 's'}, shown exactly as they will be posted. Instagram gives a whole post the shape of its first image${padded ? `, so ${padded} ${padded === 1 ? 'has' : 'have'} space added around ${padded === 1 ? 'it' : 'them'} rather than being cropped` : ''}.`;
    post.disabled = false;
  }
  post.onclick = async () => {
    if (!prepared || busy) return;
    busy = true; post.disabled = true; post.textContent = 'Posting…';
    const r = await api(`/api/sources/${s.id}/instagram/publish`, 'POST', { files: prepared.images.map((i) => i.file), caption: caption.value });
    busy = false; status('');
    if (r.error) { post.disabled = false; post.textContent = 'Post now'; note.textContent = `Not posted: ${r.error}`; return; }
    panel.querySelector('.ig-box').replaceChildren(
      h('header', {}, h('b', {}, 'Posted'), h('button', { className: 'quiet', onclick: close }, 'Close')),
      h('p', { className: 'ig-note' }, 'It is up on Instagram. ', h('a', { href: r.permalink, target: '_blank' }, 'Open the post ↗')));
  };
  make();
}

// ---------- delete and undo ----------
let canUndo = 0;
function deleteImage(s, id) {
  s.images = s.images.filter((i) => i.id !== id); // gone at once; the server's version follows
  canUndo++;
  renderMain(); renderLightbox();
  api(`/api/sources/${s.id}/images/${id}`, 'DELETE');
}
async function undo() {
  if (STATIC) return;
  const r = await api('/api/undo', 'POST');
  toast(r.error || `Brought back ${r.restored} image${r.restored === 1 ? '' : 's'}${![idOn(0), idOn(1)].includes(r.sourceId) ? ` in ${r.name}` : ''}`);
}
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !e.target.isContentEditable && e.target.tagName !== 'INPUT') { e.preventDefault(); undo(); }
});

// ---------- custom order ----------
// Drag a thumbnail onto another to move it there. From the first drag on, the source keeps its
// images in the order you left them (new arrivals go to the end) instead of grouped by page.
let dragId = null;
function dropOn(s, targetId, after) {
  const from = dragId;
  dragId = null;
  if (!from || from === targetId) return;
  const seq = [...document.querySelectorAll('#main .tile')].map((t) => t.dataset.id).filter((id) => id !== from);
  const at = seq.indexOf(targetId);
  if (at < 0) return;
  seq.splice(at + (after ? 1 : 0), 0, from);
  s.order = seq;
  renderMain();
  api(`/api/sources/${s.id}/order`, 'PUT', { ids: seq });
}

// The image grid is a real grid with rows 1px tall: each tile spans as many rows as its image is
// tall at the current column width, and a featured tile spans two columns. Gaps left beside a
// wide tile are filled by the tiles that follow, so the page stays packed.
const GRID_COL = 256, GRID_GAP = 1;
function layoutTile(t, colW, cols) {
  const span = Math.min(Number(t.dataset.span) || 1, cols);
  const w = Number(t.dataset.w) || 1, hgt = Number(t.dataset.h) || 1;
  const width = colW * span + GRID_GAP * (span - 1);
  t.style.gridColumn = `span ${span}`;
  t.style.gridRowEnd = `span ${Math.max(40, Math.round(width * hgt / w)) + GRID_GAP}`;
}
function layoutGrids() {
  // The big name sits just under its pane's top bar, however tall that bar is.
  for (const b of document.querySelectorAll('.bigname')) { const bar = b.previousElementSibling; if (bar?.offsetHeight) b.style.top = `${bar.offsetHeight + (phone.matches ? 64 : 0)}px`; }
  for (const g of document.querySelectorAll('.grid')) {
    const W = g.clientWidth;
    if (!W) continue;
    const cols = Math.max(3, Math.floor((W + GRID_GAP) / (GRID_COL + GRID_GAP))); // never fewer than three across, phones included
    const colW = (W - GRID_GAP * (cols - 1)) / cols;
    g.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    for (const t of g.children) layoutTile(t, colW, cols);
  }
}
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layoutGrids, 80); });

function setCover(s, id) {
  s.cover = s.cover === id ? '' : id;
  render();
  api(`/api/sources/${s.id}`, 'PATCH', { cover: s.cover });
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1800);
}

async function copyText(text, label = 'Copied') {
  await navigator.clipboard.writeText(text);
  toast(label);
}

// X accepts a pasted image; the clipboard only reliably takes PNG, so convert on the way.
async function copyImage(url) {
  try {
    const blob = await (await fetch(url)).blob();
    let png = blob;
    if (blob.type !== 'image/png') {
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      c.getContext('2d').drawImage(bmp, 0, 0);
      png = await c.convertToBlob({ type: 'image/png' });
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    toast('Image copied — paste into X');
  } catch (e) {
    toast('Could not copy this image');
  }
}

function profileUrl(s) {
  const own = s.links.find((l) => s.handle && l.url.toLowerCase().includes(`/${s.handle.toLowerCase()}`));
  return (own || s.links[0])?.url || '';
}

function creditLine(s) {
  const r = s.research?.result;
  const x = r?.accounts.find((a) => /^(x|twitter)$/i.test(a.platform) || /\/\/(www\.)?(x|twitter)\.com\//i.test(a.url));
  const xHandle = x && (x.handle || x.url.split('/').filter(Boolean).pop() || '').replace(/^@/, '');
  const who = xHandle ? `${s.name} (@${xHandle})` : s.name;
  // Their addresses, without repeats: their own site first, then the profile it was collected
  // from, then the rest. A site is given once, by its front page: project pages, articles and
  // other inner pages are left out.
  const hostOf = (u) => host(u).toLowerCase();
  const isPlatform = (h) => !!PLACES[h] || PLATFORMS.test(h.split('.').slice(-2).join('.'));
  // Their own site: the one research found, else the first place this source was collected from.
  const own = new Set([r?.website || (s.keys[0] && `https://${s.keys[0]}`)].filter(Boolean).map(hostOf).filter((h) => !isPlatform(h)));
  const urls = [];
  const seen = new Set();
  for (let u of [r?.website, profileUrl(s), ...s.links.map((l) => l.url)]) {
    if (!u) continue;
    const h = hostOf(u);
    if (isPlatform(h)) {
      // On a platform the account page is the address; anything deeper is the platform's own page.
      let parts = [];
      try { parts = new URL(u).pathname.split('/').filter(Boolean); } catch {}
      if (parts.length > (/^(company|in|c|user|channel)$/.test(parts[0] || '') ? 2 : 1)) continue;
    } else {
      let inner = false;
      try { inner = new URL(u).pathname.replace(/\/+$/, '') !== ''; } catch {}
      if (inner && !own.has(h)) continue;           // an inner page of somebody else's site
      if (inner) u = new URL(u).origin + '/';        // an inner page of their own: the site itself
    }
    const k = pretty(u).toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    urls.push(u);
  }
  return [who, ...urls].join('\n');
}

// Short names for the top bar: IG, X, DRIBBBLE for known places, .COM for someone's own site.
const PLACES = { 'instagram.com': 'IG', 'x.com': 'X', 'twitter.com': 'X', 'linktr.ee': 'LINKTREE', 'are.na': 'ARE.NA', 'youtu.be': 'YOUTUBE', 'bsky.app': 'BLUESKY', 'threads.net': 'THREADS', 'threads.com': 'THREADS' };
const PLATFORMS = /^(dribbble|behance|linkedin|tiktok|youtube|vimeo|pinterest|facebook|tumblr|github|substack|medium|cargo|etsy|society6|patreon|twitch|soundcloud|bandcamp|spotify|flickr|artstation|deviantart|figma|readymag|cosmos|savee)\./;
function shortLabel(u) {
  const hst = host(u).toLowerCase();
  if (PLACES[hst]) return PLACES[hst];
  const parts = hst.split('.');
  if (PLATFORMS.test(parts.slice(-2).join('.'))) return parts.at(-2).toUpperCase();
  return `.${parts.at(-1).toUpperCase()}`;
}
// ---------- clickable text ----------
const PROFILE_BASE = { instagram: 'https://www.instagram.com/', x: 'https://x.com/', twitter: 'https://x.com/', tiktok: 'https://www.tiktok.com/@', threads: 'https://www.threads.net/@' };
// One pass over the text: full URLs, bare domains (linktr.ee/name), emails, then @usernames.
const LINKABLE = /(https?:\/\/[^\s<>"]+)|([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|((?:[a-z0-9-]+\.)+(?:com|net|org|io|co|ee|me|art|studio|design|xyz|app|dev|tv|fm|info|us|uk|de|fr|jp|ca|au|nl|it|es|se|ch|be|at|dk|no|ly|gg|shop|store|site|online|page|world|gallery|club|bio)(?:\/[^\s<>"]*)?)|(@[A-Za-z0-9_](?:[A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?)/gi;

/** Text as a list of text nodes and links. Usernames point at the source's platform unless research found that account elsewhere. */
// "Extract": have the Magpie button open a link by itself and collect it into this source —
// its images and those of the site's linked pages.
function extract(s, url) {
  if (!document.documentElement.dataset.magpieButton) return toast('Reload this window once so it can reach the Magpie button');
  window.postMessage({ magpie: 'extract', sourceId: s.id, url }, location.origin);
  status('Starting…');
}
const xbtn = (s, url) => h('button', {
  className: 'xbtn', title: `Collect ${url} into this source without visiting it: its images and those of its linked pages`,
  onclick: (e) => { e.preventDefault(); e.stopPropagation(); extract(s, url); },
}, 'Extract');
addEventListener('message', (e) => { if (e.source === window && e.data?.magpie === 'bridge-dead') { status(''); toast('Reload this window once so it can reach the Magpie button'); } });

let statusTimer = null;
function status(text) {
  const el = $('#status');
  clearTimeout(statusTimer);
  el.textContent = text;
  el.hidden = !text;
  if (text) statusTimer = setTimeout(() => { el.hidden = true; }, 90000); // never left up by a run that died
}

function linkify(text, s) {
  if (!text) return [];
  const nodes = [];
  const known = s.research?.result?.accounts || [];
  const base = PROFILE_BASE[(s.platform || 'instagram').toLowerCase()] || PROFILE_BASE.instagram;
  let last = 0;
  for (const m of text.matchAll(LINKABLE)) {
    let hit = m[0];
    const prevCh = text[m.index - 1] || '';
    if (m[4] && /[\w/.]/.test(prevCh)) continue;           // part of a longer word or path
    if (m[3] && (prevCh === '@' || /[\w.-]/.test(prevCh))) continue;
    if (!m[4]) hit = hit.replace(/[.,;:!?)\]'"’”]+$/, '');   // trailing punctuation belongs to the sentence
    let href;
    if (m[1]) href = hit;
    else if (m[2]) href = `mailto:${hit}`;
    else if (m[3]) href = `https://${hit}`;
    else {
      const handle = hit.slice(1).replace(/\.+$/, '');
      hit = `@${handle}`;
      const account = known.find((a) => (a.handle || '').replace(/^@/, '').toLowerCase() === handle.toLowerCase());
      href = account?.url || base + handle;
    }
    nodes.push(text.slice(last, m.index));
    nodes.push(m[2] ? h('a', { href }, hit) : h('a', { href: out(s, href), target: '_blank', title: href }, hit));
    if (!m[2]) nodes.push(xbtn(s, href));
    last = m.index + hit.length;
  }
  nodes.push(text.slice(last));
  return nodes;
}

// ---------- grid view ----------
// Every image is the default; 'posts' collapses each post to one tile.
const view = 'all'; // every image gets its own tile (the one-per-post view was removed)

// A source can be narrowed to one kind of thing: its images or its full-page screenshots.
const typeOf = new Map(); // source id -> 'all' | 'images' | 'shots'
const isShot = (i) => i.kind === 'screenshot';

// ---------- keepers ----------
// Saying yes is quicker than saying no: pick the images worth keeping, then drop the rest at once.
const pickMode = [false, false]; // per side: false | 'keep' (pick what stays) | 'drop' (pick what goes)
// The reverse of keepers: images marked to go. Only held while the page is open.
const dropSets = new Map(); // source id -> Set of image ids
const dropOf = (s) => [...(dropSets.get(s.id) || [])].filter((id) => s.images.some((i) => i.id === id));
async function dropPicked(s) {
  const ids = dropOf(s);
  if (!ids.length) return;
  if (!confirm(`Delete the ${ids.length.toLocaleString()} picked image${ids.length === 1 ? '' : 's'} from “${s.name}” and keep the other ${(s.images.length - ids.length).toLocaleString()}?\n\nThe deleted files are moved to magpie/data/trash.`)) return;
  const r = await api(`/api/sources/${s.id}/prune`, 'POST', { drop: ids });
  dropSets.delete(s.id);
  pickMode.fill(false);
  toast(r.error || `${r.deleted.toLocaleString()} deleted, ${r.kept.toLocaleString()} kept`);
}
const keepOf = (s) => (s.keep || []).filter((id) => s.images.some((i) => i.id === id));
function toggleKeep(s, id) {
  const k = keepOf(s);
  s.keep = k.includes(id) ? k.filter((x) => x !== id) : [...k, id];
  renderMain(); renderLightbox();
  api(`/api/sources/${s.id}/keep`, 'PUT', { ids: s.keep });
}
// What a prune would leave: the keepers, plus anything queued and the cover.
const safeIds = (s) => new Set([...keepOf(s), ...queueOf(s), s.cover].filter(Boolean));
async function prune(s) {
  const safe = safeIds(s);
  const going = s.images.filter((i) => !safe.has(i.id)).length;
  if (!going) return toast('Nothing to delete: every image is a keeper');
  if (!confirm(`Delete ${going.toLocaleString()} image${going === 1 ? '' : 's'} from “${s.name}” and keep ${(s.images.length - going).toLocaleString()}?\n\nKept: your keepers, anything in the queue, and the cover. The deleted files are moved to magpie/data/trash.`)) return;
  const r = await api(`/api/sources/${s.id}/prune`, 'POST');
  pickMode.fill(false);
  toast(r.error || `${r.deleted.toLocaleString()} deleted, ${r.kept.toLocaleString()} kept`);
}

// ---------- posting queue ----------
const QUEUE_MAX = 60; // the dock: shown at double width; a post takes the first 20
const queueOf = (s) => (s.queue || []).filter((id) => s.images.some((i) => i.id === id));

function setQueue(s, ids) {
  s.queue = ids;
  renderMain(); renderLightbox(); // show it at once; the server's confirmation follows
  api(`/api/sources/${s.id}/queue`, 'PUT', { ids });
}

function toggleQueued(s, id) {
  const q = queueOf(s);
  if (q.includes(id)) return setQueue(s, q.filter((x) => x !== id));
  if (q.length >= QUEUE_MAX) return toast(`The dock is full: it holds ${QUEUE_MAX} images`);
  setQueue(s, [...q, id]);
}

async function copyQueue(s) {
  const r = await api(`/api/sources/${s.id}/queue/copy`, 'POST');
  toast(r.error || `${r.copied} image${r.copied === 1 ? '' : 's'} copied — paste into your post with ⌘V`);
}

let dragFrom = null;
function dock(s, getCredit) {
  const q = queueOf(s);
  if (!q.length) return null;
  const n = q.length;
  return h('div', { className: 'dock' },
    h('div', { className: 'dock-head' },
      h('b', {}, 'Dock'), h('span', {}, `${n} of ${QUEUE_MAX}`),
      h('span', { className: 'dock-acts' },
        h('button', { title: 'Copy the docked images, to paste into a post', onclick: () => copyQueue(s) }, `Copy ${n} image${n === 1 ? '' : 's'}`),
        h('button', { onclick: () => copyText(getCredit(), 'Credit copied') }, 'Copy credit'),
        h('button', { title: 'See exactly what would be posted, then confirm', onclick: () => openInstagram(s) }, 'Post to Instagram'),
        h('button', { title: 'Take everything out of the dock', onclick: () => setQueue(s, []) }, 'Clear'))),
    h('div', { className: 'dock-strip' }, q.map((id, idx) => {
      const img = s.images.find((i) => i.id === id);
      return h('div', {
        className: 'dock-item', draggable: true, title: 'Drag to reorder',
        style: `aspect-ratio:${img.w || 1}/${img.h || 1}`,
        ondragstart: (e) => { dragFrom = idx; e.dataTransfer.effectAllowed = 'move'; },
        ondragover: (e) => { e.preventDefault(); },
        ondrop: (e) => {
          e.preventDefault();
          if (dragFrom == null || dragFrom === idx) return;
          const next = [...q];
          next.splice(idx, 0, next.splice(dragFrom, 1)[0]);
          dragFrom = null;
          setQueue(s, next);
        },
      }, h('img', { src: imgUrl(s, img.file), alt: '', loading: 'lazy', draggable: false }),
        h('span', { className: 'pos' }, String(idx + 1)),
        h('button', { title: 'Take out of the dock', onclick: () => toggleQueued(s, id) }, '✕'));
    })));
}

// Hovering a card on the front page flips through that source's images in random order.
let shuffle = null; // { timer, el, original }
function stopShuffle() {
  if (!shuffle) return;
  clearInterval(shuffle.timer);
  shuffle.el.style.backgroundImage = shuffle.original;
  shuffle = null;
}
function startShuffle(card, s, cover) {
  stopShuffle();
  const el = card.querySelector('.cover');
  const pool = s.images.filter((i) => i.kind !== 'screenshot' && i.file !== cover);
  if (!el || pool.length < 2) return;
  const mine = (shuffle = { el, original: el.style.backgroundImage, timer: 0 });
  let last = null, loading = false;
  const next = () => {
    if (loading) return; // never queue up behind a slow image
    let pick;
    do { pick = pool[Math.floor(Math.random() * pool.length)]; } while (pick === last);
    last = pick;
    loading = true;
    const img = new Image();
    img.onload = img.onerror = () => { loading = false; if (shuffle === mine && img.naturalWidth) el.style.backgroundImage = `url("${img.src}")`; };
    img.src = imgUrl(s, pick.file, true);
  };
  next();
  mine.timer = setInterval(next, 420);
}

// ---------- sidebar ----------
function renderSidebar() {
  const wide = expanded(); // with one side expanded, a whole row opens on that side
  // A side that is put away keeps its source, but the list only marks what is on screen.
  const open = [0, 1].map((side) => (wide == null || wide === side ? idOn(side) : null));
  const q = filter.toLowerCase();
  const list = sources.filter((s) => !q || `${s.name} ${s.handle} ${s.bio} ${s.keys.join(' ')}`.toLowerCase().includes(q));
  $('#count').textContent = sources.length ? String(sources.length) : '';
  // The first row leads home; it only shows on phones, where the title no longer does.
  const homeRow = h('a', { className: 'src home-row', href: '#' }, h('span', {}, h('b', {}, 'All sources'), h('small', {}, 'Front page')), h('span', { className: 'n' }, String(sources.length)));
  $('#sources').replaceChildren(homeRow, ...list.map((s) => {
    const cover = coverOf(s);
    // Each half of a row opens the source on its own side; clicking the open half closes it.
    const half = (side) => h('a', { className: `half ${wide == null ? (side ? 'r' : 'l') : 'full'}${open[side] === s.id ? ' on' : ''}`, href: hashFor(side, open[side] === s.id ? '' : s.id), title: open[side] === s.id ? `Close ${s.name} on the ${side ? 'right' : 'left'}` : `Open ${s.name} on the ${side ? 'right' : 'left'}`, 'aria-label': `${s.name}, ${side ? 'right' : 'left'} side` });
    return h('div', { className: `src${open.includes(s.id) ? ' on' : ''}`, style: paint(s),
      // Hovering a row picks its cover out on the front grids: every other cover fades back.
      onmouseenter: () => { for (const c of document.querySelectorAll('.card')) c.classList.toggle('dim', c.dataset.id !== s.id); },
      onmouseleave: () => { for (const c of document.querySelectorAll('.card.dim')) c.classList.remove('dim'); } },
      cover && h('span', { className: 'cover', style: cssUrl(imgUrl(s, cover, true)) }),
      h('span', {}, h('b', {}, s.name), h('small', {}, s.handle ? `@${s.handle}` : s.keys[0] || '')),
      h('span', { className: 'n' }, String(s.images.length)),
      wide == null ? [half(0), half(1)] : half(wide));
  }));
  syncThumb();
}

// The list's own scroll marker: where you are in a list too long for the window.
function syncThumb() {
  const n = $('#sources'), t = $('#navthumb');
  const over = n.scrollHeight - n.clientHeight;
  t.hidden = over <= 1 || phone.matches;
  if (t.hidden) return;
  const size = Math.max(24, n.clientHeight * n.clientHeight / n.scrollHeight);
  t.style.height = `${size}px`;
  t.style.top = `${n.offsetTop + (n.clientHeight - size) * (n.scrollTop / over)}px`;
}
$('#sources').addEventListener('scroll', syncThumb, { passive: true });
addEventListener('resize', syncThumb);

// ---------- research ----------
// The quick-read facts: each one appears only if the research could back it up.
function pointsList(p, s) {
  if (!p) return h('p', { className: 'fine' }, 'Run again to add the quick facts (active since, known for, worked with…).');
  const years = p.activeSince ? new Date().getFullYear() - Number(p.activeSince) : 0;
  const stated = !p.activeSinceBasis || /^stated/i.test(p.activeSinceBasis);
  const since = p.activeSince && `${stated ? '' : 'about '}${p.activeSince}${years > 0 ? ` · ${years} year${years === 1 ? '' : 's'}` : ''}${stated ? '' : ` (from ${p.activeSinceBasis})`}`;
  const rows = [
    ['In a line', p.oneLine], ['Makes', p.makes], ['Based', p.based], ['Active since', since],
    ['Known for', p.knownFor], ['Worked with', p.workedWith?.join(', ')], ['Background', p.background],
  ].filter(([, v]) => v);
  return rows.length ? h('ul', { className: 'points' }, rows.map(([k, v]) => h('li', {}, h('b', {}, k), h('span', {}, linkify(v, s))))) : null;
}

function researchPanel(s) {
  const r = s.research;
  if (STATIC && !r?.result) return null;
  const run = () => api(`/api/sources/${s.id}/research`, 'POST');
  const title = (extra) => h('h3', {}, 'Background', extra);

  if (!r) {
    return h('section', { className: 'panel' }, title(),
      h('p', { className: 'fine' }, 'Have Claude look this person up: who they are, what they make, where else they post.'),
      h('button', { className: 'btn primary', onclick: run }, 'Dig deeper'));
  }
  if (r.status === 'running') {
    return h('section', { className: 'panel' }, title(),
      h('p', {}, h('span', { className: 'spin' }), 'Researching… this usually takes a minute or two.'),
      h('p', { className: 'fine' }, 'You can keep browsing; the result will appear here.'));
  }
  if (r.status === 'error') {
    return h('section', { className: 'panel' }, title(),
      h('p', {}, 'The research did not finish.'),
      h('p', { className: 'fine' }, r.error),
      h('button', { className: 'btn', onclick: run }, 'Try again'));
  }
  const d = r.result;
  const row = (k, v) => v && [h('dt', {}, k), h('dd', {}, v)];
  const link = (u, text) => h('span', { className: 'xlink' }, h('a', { href: out(s, u), target: '_blank' }, text || pretty(u)), xbtn(s, u));
  return h('section', { className: 'panel' },
    title(h('button', { className: 'quiet', onclick: run }, 'Run again')),
    d.summary && h('p', {}, linkify(d.summary, s)),
    pointsList(d.points, s),
    h('dl', {},
      row('Name', d.name), row('Based', !d.points && d.location), row('Makes', !d.points && d.discipline),
      row('Website', d.website && link(d.website)),
      ...d.accounts.map((a) => row(a.platform || host(a.url), link(a.url, a.handle ? `@${a.handle.replace(/^@/, '')}` : null)))),
    d.notable.length ? h('ul', {}, d.notable.map((n) => h('li', {}, linkify(n, s)))) : null,
    d.notes && h('p', { className: 'fine' }, linkify(d.notes, s)),
    h('p', { className: 'fine' }, `Confidence: ${d.confidence}. Found by AI, so check before relying on it. `,
      d.sources.length ? ['Sources: ', ...d.sources.flatMap((u, i) => [i ? ', ' : '', link(u, host(u))])] : null));
}

// ---------- source view ----------
function renderMain(sides = [0, 1]) {
  const shown = [0, 1].map((side) => sources.find((x) => x.id === idOn(side)));
  const wide = expanded();
  const lead = wide == null ? shown[0] || shown[1] : shown[wide]; // a side that is put away does not name the page
  document.title = lead ? `${lead.name} · Graphics from Earth` : 'Graphics from Earth';
  // The lightbox and other overlays take the colour of the first open source.
  for (const [k, v] of [['--accent', lead && colorOf(lead)], ['--accent-ink', lead && toneOf(lead).ink]]) v ? document.documentElement.style.setProperty(k, v) : document.documentElement.style.removeProperty(k);
  paneEls().forEach((main, side) => { if (sides.includes(side)) renderPane(main, side, shown[side]); });
  layoutGrids();
  syncJump();
}
function renderPane(main, side, s) {
  if (side && phone.matches) { main.replaceChildren(); return; }
  if (!s) {
    main.style.removeProperty('--accent');
    main.style.removeProperty('--accent-ink');
    const was = main.dataset.id;
    delete main.dataset.id;
    if (!sources.length) delete main.dataset.home;
    if (!sources.length) {
      main.className = 'pane';
      main.replaceChildren(h('div', { className: 'empty' },
        h('h2', {}, 'See it. Love it. Keep it.'),
        !STATIC && h('ol', {},
          h('li', {}, h('span', {}, 'In Chrome, open ', h('code', {}, 'chrome://extensions'), ', turn on Developer mode, choose “Load unpacked” and select the ', h('code', {}, 'magpie/extension'), ' folder.')),
          h('li', {}, h('span', {}, 'Open a page you love: an Instagram profile, a portfolio, a studio site.')),
          h('li', {}, h('span', {}, 'Click the Magpie button in the toolbar. Everything on it lands here.')))));
      return;
    }
    // Home: every source as a cover, newest first (the order the sidebar uses).
    // Left alone when nothing it shows has changed, so work on the other side never disturbs it.
    const sig = JSON.stringify([phone.matches, expanded(), sources.map((x) => [x.id, x.name, x.handle, coverOf(x), x.images.length])]);
    if (main.dataset.home === sig) return;
    main.dataset.home = sig;
    main.className = 'pane is-home';
    // The covers run to the top of the window; a bar appears only when there is a ✕ to put in it.
    const close = paneButtons(side);
    main.replaceChildren(
      ...(close.length ? [h('div', { className: 'viewbar home-bar' }, ...close)] : []),
      // The covers are dealt out between the two sides, always the same way, so what one side
      // does never changes the other.
      h('div', { className: 'home' }, sources.filter((_, n) => phone.matches || expanded() === side || n % 2 === side).map((x) => {
        const cover = coverOf(x);
        return h('a', { className: 'card', 'data-id': x.id, href: hashFor(side, x.id), onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(x.id, side); }, style: paint(x), onmouseenter: (e) => startShuffle(e.currentTarget, x, cover), onmouseleave: stopShuffle },
          h('span', { className: 'cover', style: cover ? cssUrl(imgUrl(x, cover, true)) : '' }),
          h('span', { className: 'label' },
            h('b', {}, x.name),
            h('small', {}, [x.handle ? `@${x.handle}` : host(x.keys[0] || ''), `${x.images.length.toLocaleString()} images`].filter(Boolean).join(' · '))));
      })));
    if (was) setY(main, 0);
    return;
  }
  main.className = 'pane';
  delete main.dataset.home;
  const picking = pickMode[side];
  main.style.setProperty('--accent', colorOf(s)); // the pane takes its source's colour
  main.style.setProperty('--accent-ink', toneOf(s).ink);

  const others = sources.filter((x) => x !== s);
  const mergeSelect = others.length ? h('select', {
    className: 'btn', title: 'Combine this source with another one',
    onchange: async (e) => {
      const into = e.target.value; e.target.value = '';
      const target = sources.find((x) => x.id === into);
      if (target && confirm(`Merge “${s.name}” into “${target.name}”?`)) { await api(`/api/sources/${s.id}/merge`, 'POST', { into }); go(into, side); }
    },
  }, h('option', { value: '' }, 'Merge into…'), others.map((o) => h('option', { value: o.id }, o.name))) : null;

  const credit = h('div', { className: 'credit', contentEditable: STATIC ? 'false' : 'plaintext-only', spellcheck: false }, creditLine(s));

  const head = h('div', { className: 'head' },
    s.avatar && h('div', { className: 'avatar', style: cssUrl(imgUrl(s, s.avatar, true)) }),
    h('div', {},
      h('h2', {
        contentEditable: STATIC ? 'false' : 'plaintext-only', spellcheck: false, title: STATIC ? '' : 'Click to rename',
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
        onblur: (e) => { const name = e.target.textContent.trim(); if (name && name !== s.name) api(`/api/sources/${s.id}`, 'PATCH', { name }); },
      }, s.name),
      s.handle && h('div', { className: 'handle' }, `@${s.handle}${s.platform ? ` · ${s.platform}` : ''}`),
      s.bio && h('p', { className: 'bio' }, linkify(s.bio, s)),
      h('div', { className: 'chips' }, s.links.map((l) => h('span', { className: 'chip' }, h('a', { href: out(s, l.url), target: '_blank', title: l.url }, pretty(l.url)), xbtn(s, l.url))))),
    h('div', { className: 'tools' },
      h('button', { className: `btn${s.public ? ' is-public' : ''}`, title: s.public ? 'This source is included the next time you publish. Click to take it off the public site.' : 'Include this source the next time you publish the public site', onclick: () => { s.public = !s.public; renderMain(); api(`/api/sources/${s.id}`, 'PATCH', { public: s.public }); } }, s.public ? '✓ Public' : 'Make public'),
      mergeSelect,
      h('button', { className: 'btn', onclick: async () => { if (confirm(`Delete “${s.name}” and its ${s.images.length} saved images? They are moved to magpie/data/trash, not erased.`)) { await api(`/api/sources/${s.id}`, 'DELETE'); go('', side); } } }, 'Delete')));

  const panels = h('div', { className: 'panels' },
    researchPanel(s),
    h('section', { className: 'panel' }, h('h3', {}, 'Credit line'), credit,
      h('button', { className: 'btn', onclick: () => copyText(credit.textContent, 'Credit copied') }, 'Copy text')));

  const queue = queueOf(s);
  const allGroups = groupsOf(s);
  const hidden = s.images.length - allGroups.length; // images tucked behind a post's first one
  const nShots = s.images.filter(isShot).length;
  const nImages = s.images.length - nShots;
  const mixed = nShots > 0 && nImages > 0;
  const type = mixed ? typeOf.get(s.id) || 'all' : 'all';
  const tab = (t, label, n) => h('button', { className: type === t ? 'on' : '', 'data-t': t, onclick: () => { typeOf.set(s.id, t); renderMain(); } }, label, h('i', {}, n.toLocaleString()));
  const kept = keepOf(s);
  const rank = new Map((s.order || []).map((id, n) => [id, n]));
  const canDrag = !STATIC && view === 'all' && !picking;
  const featured = featuredOf(s);
  const dropped = dropOf(s);
  const safe = safeIds(s);
  const leftover = s.images.filter((i) => !safe.has(i.id)).length;
  const typeTabs = mixed && h('nav', { className: 'tabs types' }, tab('all', 'All', s.images.length), tab('images', 'Images', nImages), tab('shots', 'Full pages', nShots));
  // Everything only the owner can do sits in one strip at the foot of the page, so the top of every
  // view looks exactly as a visitor to the public site sees it.
  const admin = !STATIC && s.images.length ? h('div', { className: 'viewbar adminbar' },
    h('nav', { className: 'tabs pick' },
      h('button', { className: `pub${s.public ? ' on' : ''}`, title: s.public ? 'This source is on the public site (after the next publish). Click to take it off.' : 'Put this source on the public site at the next publish', onclick: () => { s.public = !s.public; renderMain(); api(`/api/sources/${s.id}`, 'PATCH', { public: s.public }); } }, s.public ? '✓ Public' : 'Make public'),
      canUndo > 0 && h('button', { className: 'undo', title: 'Bring back the last thing you deleted (⌘Z)', onclick: undo }, '↩ Undo'),
      rank.size > 0 && h('button', { title: 'Forget the order you made by dragging and go back to images grouped by page', onclick: () => { if (confirm('Go back to the automatic order for this source? Your hand-made order will be forgotten.')) { s.order = []; renderMain(); api(`/api/sources/${s.id}/order`, 'PUT', { ids: [] }); } } }, 'Reset order'),
      h('button', { className: picking === 'keep' ? 'on' : '', title: 'Click the images worth keeping; everything else can then be deleted in one go', onclick: () => { pickMode[side] = picking === 'keep' ? false : 'keep'; renderMain([side]); } }, picking === 'keep' ? 'Picking keepers' : 'Pick keepers', picking === 'keep' && kept.length > 0 && h('i', {}, kept.length.toLocaleString())),
      picking === 'keep' && kept.length > 0 && h('button', { className: 'prune', title: 'Delete every image that is not a keeper, queued, or the cover', onclick: () => prune(s) }, `Delete the other ${leftover.toLocaleString()}`),
      h('button', { className: picking === 'drop' ? 'on drop' : '', title: 'Click the images to get rid of; only those are deleted', onclick: () => { pickMode[side] = picking === 'drop' ? false : 'drop'; renderMain([side]); } }, picking === 'drop' ? 'Picking deletions' : 'Pick deletions', picking === 'drop' && dropped.length > 0 && h('i', {}, dropped.length.toLocaleString())),
      picking === 'drop' && dropped.length > 0 && h('button', { className: 'prune', title: 'Delete the picked images and keep everything else', onclick: () => dropPicked(s) }, `Delete these ${dropped.length.toLocaleString()}`))) : null;
  // One section per site: every capture of the same site (its different pages, repeat visits)
  // is shown together, with the images from each page kept side by side.
  const bySite = new Map();
  for (const b of s.batches) {
    // On a shared platform the account is the site: instagram.com/one and instagram.com/two stay apart.
    const hst = host(b.pageUrl).toLowerCase();
    const shared = PLACES[hst] || PLATFORMS.test(hst.split('.').slice(-2).join('.'));
    const k = shared ? pretty(b.pageUrl).toLowerCase().split('/').slice(0, 2).join('/') : hst;
    if (!bySite.has(k)) bySite.set(k, []);
    bySite.get(k).push(b);
  }
  const batches = [...bySite.values()].map((bs) => {
    const b = bs.reduce((a, c) => (c.pageUrl.length < a.pageUrl.length ? c : a)); // the shortest address stands for the site
    const mine = new Set(bs.map((x) => x.id));
    const latest = bs.map((x) => x.capturedAt).sort().at(-1);
    // A post sits with the capture that first saw it, even if later captures added more of its slides.
    const pageKey = (g) => (g[0].postUrl ? pretty(g[0].postUrl).toLowerCase() : '');
    const order = new Map();
    const every = allGroups.filter((g) => mine.has(g[0].batchId));
    for (const g of every) if (!order.has(pageKey(g))) order.set(pageKey(g), order.size);
    every.sort((x, y) => order.get(pageKey(x)) - order.get(pageKey(y))); // stable: pages stay in the order first seen
    const imgs = every.flat();
    if (!imgs.length) return null;
    const groups = type === 'all' ? every : every.map((g) => g.filter((i) => isShot(i) === (type === 'shots'))).filter((g) => g.length);
    const shown = groups.flat();
    if (!shown.length) return null;
    const shots = shown.filter(isShot).length;
    const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
    const counts = [shown.length - shots && plural(shown.length - shots, 'image', 'images'), shots && plural(shots, 'full page', 'full pages')].filter(Boolean).join(' · ');
    return h('section', { className: 'batch', 'data-label': shortLabel(b.pageUrl), 'data-host': pretty(b.pageUrl).toLowerCase().split('/').slice(0, 2).join('/') },
      h('header', {},
        h('a', { href: out(s, b.pageUrl), target: '_blank', title: b.pageUrl }, pretty(b.pageUrl)),
        xbtn(s, b.pageUrl),
        h('span', {}, `${counts} · ${when(latest)}`),
        bs.length === 1 && bySite.size > 1 && h('button', { className: 'quiet', title: 'This batch is someone else: move it to its own source', onclick: async () => { const r = await api(`/api/sources/${s.id}/batches/${b.id}/split`, 'POST'); if (r.sourceId) go(r.sourceId, side); } }, 'Not the same source')),
      // By post: one tile per post, opening its slides. Every image: each slide gets its own tile.
      h('div', { className: `grid${picking ? ` picking ${picking}` : ''}` }, (view === 'all' ? groups.flatMap((g) => g.map((i, idx) => ({ g, cover: i, idx, solo: true }))) : groups.map((g) => ({ g, cover: g[0], idx: 0, solo: g.length === 1 })))
        // A hand-made order wins over the by-page grouping; anything not placed yet follows it.
        .sort((x, y) => (rank.size ? (rank.get(x.cover.id) ?? 1e9) - (rank.get(y.cover.id) ?? 1e9) : 0))
        .map(({ g, cover, idx, solo }) => {
        const url = imgUrl(s, cover.file, true);
        const ids = g.map((i) => i.id);
        const coverQueued = queue.includes(cover.id);
        const nQueued = view === 'all' ? Number(coverQueued) : ids.filter((id) => queue.includes(id)).length;
        const stacked = view !== 'all' && g.length > 1;
        const shot = cover.kind === 'screenshot';
        // A tile stands for one image, or in "One per post" view for every image of its post.
        const ids2 = view === 'all' ? [cover.id] : ids;
        const isDropped = ids2.every((id) => dropped.includes(id));
        const unpickDrop = () => {
          const set = new Set(dropped);
          for (const id of ids2) isDropped ? set.delete(id) : set.add(id);
          dropSets.set(s.id, set);
          renderMain();
        };
        const isKept = ids2.every((id) => kept.includes(id));
        const pick = picking === 'drop' ? unpickDrop : () => {
          const k = keepOf(s);
          s.keep = isKept ? k.filter((x) => !ids2.includes(x)) : [...new Set([...k, ...ids2])];
          renderMain();
          api(`/api/sources/${s.id}/keep`, 'PUT', { ids: s.keep });
        };
        const isFeatured = featured.includes(cover.id);
        return h('figure', { className: `tile${nQueued ? ' queued' : ''}${shot ? ' shot' : ''}${isKept ? ' kept' : ''}${isFeatured ? ' featured' : ''}`, 'data-w': cover.w || 1, 'data-h': cover.h || 1, 'data-span': isFeatured ? 2 : 1, 'data-id': cover.id,
          draggable: canDrag,
          ondragstart: canDrag && ((e) => { dragId = cover.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', cover.id); e.currentTarget.classList.add('dragging'); }),
          ondragend: canDrag && ((e) => { e.currentTarget.classList.remove('dragging'); document.querySelectorAll('.drop-before, .drop-after').forEach((t) => t.classList.remove('drop-before', 'drop-after')); }),
          ondragover: canDrag && ((e) => { if (!dragId || dragId === cover.id) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); const after = e.clientX > r.left + r.width / 2; e.currentTarget.classList.toggle('drop-after', after); e.currentTarget.classList.toggle('drop-before', !after); }),
          ondragleave: canDrag && ((e) => e.currentTarget.classList.remove('drop-before', 'drop-after')),
          ondrop: canDrag && ((e) => { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); dropOn(s, cover.id, e.clientX > r.left + r.width / 2); }) },
          picking === 'drop'
            ? h('button', { className: `chk keep drop${isDropped ? ' on' : ''}`, title: isDropped ? 'Picked for deletion. Click to un-pick.' : 'Pick this for deletion', onclick: pick }, h('i', {}, isDropped ? '✕' : ''), 'Delete')
            : h('button', { className: `chk keep${isKept ? ' on' : ''}`, title: isKept ? 'Picked as a keeper. Click to un-pick.' : 'Pick this as a keeper', onclick: pick }, h('i', {}, isKept ? '✓' : ''), 'Keep'),
          h('button', { className: `big dock-chk${coverQueued ? ' on' : ''}`, 'aria-label': 'Dock', title: coverQueued ? `Docked, no. ${queue.indexOf(cover.id) + 1}: featured at double width. Click to take it out.` : 'Dock this image: feature it at double width and line it up for posting', onclick: () => toggleQueued(s, cover.id) }, h('i', {}, coverQueued ? '✓' : '')),
          solo && h('button', { className: 'big xdel', 'aria-label': 'Delete', title: 'Delete this image (⌘Z brings it back)', onclick: () => deleteImage(s, cover.id) }, '✕'),
          h('img', { src: isFeatured ? imgUrl(s, cover.file) : url, alt: cover.alt, loading: 'lazy', draggable: false, onload: (!cover.w || !cover.h) ? (e) => { const t = e.target.parentElement; t.dataset.w = e.target.naturalWidth; t.dataset.h = e.target.naturalHeight; layoutGrids(); } : null,
             title: stacked ? `Open all ${g.length} images from this post` : '', onclick: () => (picking ? pick() : openLightbox(s, ids, idx)) }),
          (stacked || (nQueued > 0 && view !== 'all')) && h('span', { className: 'stack' }, [stacked && `${g.length} images`, nQueued > 0 && `${nQueued} queued`].filter(Boolean).join(' · ')),
          h('div', { className: 'acts' }, imageTools(s, cover, { withDelete: false })));
      })));
  });

  // Keep whatever the user is typing in the credit box across live refreshes.
  const prev = main.querySelector('.credit');
  if (prev && main.dataset.id === s.id && document.activeElement === prev) credit.textContent = prev.textContent;
  const y = main.dataset.id === s.id ? getY(main) : 0;
  main.dataset.id = s.id;
  // Images first; who they are (name, bio, links, background, credit) sits at the foot of the page,
  // one click away through the floating button.
  const theDock = dock(s, () => credit.textContent);
  const back = h('button', { className: 'back', title: 'Close this source and show the covers on this side', onclick: () => go('', side) }, side && !phone.matches ? 'All →' : '← All');
  // The top bar opens with Bio, then a short link to each place this source lives.
  // Each collected place (IG, .COM, DRIBBBLE…) scrolls to its section further down this page.
  const sections = batches.filter(Boolean);
  const used = new Map();
  const hosts = new Set();
  // Repeat captures of the same place share one button, which goes to the first of them.
  const jumps = sections.filter((el) => !hosts.has(el.dataset.host) && hosts.add(el.dataset.host)).map((el) => {
    const n = (used.get(el.dataset.label) || 0) + 1;
    used.set(el.dataset.label, n);
    return h('button', { title: `Jump to ${el.querySelector('header a')?.textContent || 'this section'}`, onclick: () => el.scrollIntoView({ behavior: 'smooth' }) }, n > 1 ? `${el.dataset.label} ${n}` : el.dataset.label);
  });
  // Every pane opens with ✕ and Expand, then the way back and the jumps within this source.
  const bar = h('div', { className: 'viewbar' }, ...paneButtons(side), h('nav', { className: 'tabs places' }, back, jumps), typeTabs || '');
  // Whose page this is, in large type that stays put over the top of the grid as it scrolls.
  const bigName = h('div', { className: 'bigname', 'aria-hidden': 'true' }, h('span', {}, s.name));
  main.replaceChildren(bar, bigName, ...batches.filter(Boolean), admin || '', head, panels, theDock || '');
  layoutGrids();
  setY(main, y);
}

const atBio = (main) => { const hd = main.querySelector('.head'); return !!hd && hd.getBoundingClientRect().top < innerHeight * 0.6; };
function syncJump() { for (const main of paneEls()) { const b = main.querySelector('.jump'); if (b) b.textContent = atBio(main) ? '↑ Images' : 'Bio ↓'; } }
addEventListener('scroll', syncJump, { passive: true });
for (const main of paneEls()) main.addEventListener('scroll', syncJump, { passive: true });
phone.addEventListener('change', () => render());

// The buttons that act on one image; shared by the grid and the lightbox.
function imageTools(s, i, { withDelete = true, withQueue = false } = {}) {
  const url = imgUrl(s, i.file);
  const pos = queueOf(s).indexOf(i.id);
  // The page this image came from: its own post or project page, else the page it was collected on.
  const src = i.postUrl || s.batches.find((b) => b.id === i.batchId)?.pageUrl || '';
  return [
    withQueue && h('button', { className: pos >= 0 ? 'on' : '', onclick: () => toggleQueued(s, i.id) }, pos >= 0 ? `✓ In queue, no. ${pos + 1}` : '+ Add to queue'),
    withQueue && pickMode.includes('keep') && h('button', { className: keepOf(s).includes(i.id) ? 'kept' : '', title: 'Mark as a keeper (K)', onclick: () => toggleKeep(s, i.id) }, keepOf(s).includes(i.id) ? '✓ Keeper' : 'Keep'),
    h('button', { onclick: () => copyImage(url) }, 'Copy'),
    h('a', { href: url, download: `${(s.handle || s.name).replace(/[^\w.-]+/g, '-')}-${i.file}` }, 'Save'),
    src && h('a', { className: 'src-link', href: out(s, src), target: '_blank', title: `Open the page this came from: ${src}` }, 'Source'),
    h('button', { className: s.cover === i.id ? 'on' : '', title: s.cover === i.id ? 'This is the cover for this source. Click to go back to the automatic one.' : 'Use this image as the cover for this source', onclick: () => setCover(s, i.id) }, 'Cover'),
    withDelete && h('button', { className: 'del', title: 'Delete this image (⌘Z brings it back)', onclick: () => deleteImage(s, i.id) }, '✕'),
  ];
}

// Images that came from the same post (or share the same link on other sites) belong together.
function postKey(i) {
  if (!i.postUrl) return '';
  const m = /\/(?:p|reel)\/([^/?#]+)/.exec(i.postUrl);
  return m ? m[1] : i.postUrl;
}
function groupsOf(s) {
  const map = new Map();
  for (const i of s.images) {
    const k = postKey(i) || i.id;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(i);
  }
  return [...map.values()];
}

// ---------- lightbox: one post's images as a carousel ----------
let lb = null; // { sid, ids, idx }
function openLightbox(s, ids, idx) { lb = { sid: s.id, ids, idx }; renderLightbox(); }
function closeLightbox() { lb = null; renderLightbox(); }
function stepLightbox(d) {
  if (!lb) return;
  lb.idx = (lb.idx + d + lb.ids.length) % lb.ids.length;
  renderLightbox();
}

function renderLightbox() {
  const el = $('#lightbox');
  const s = lb && sources.find((x) => x.id === lb.sid);
  const imgs = s ? lb.ids.map((id) => s.images.find((i) => i.id === id)).filter(Boolean) : [];
  if (!imgs.length) { lb = null; el.hidden = true; el.replaceChildren(); return; }
  lb.ids = imgs.map((i) => i.id);
  lb.idx = Math.min(lb.idx, imgs.length - 1);
  const cur = imgs[lb.idx];
  const q = queueOf(s);
  const many = imgs.length > 1;
  const dim = h('span', { className: 'lb-dim' });
  el.hidden = false;
  el.replaceChildren(
    h('div', { className: 'lb-top' },
      h('span', {}, many ? `${lb.idx + 1} of ${imgs.length}` : '', dim),
      h('span', { className: 'lb-queue' }, q.length ? `Queue: ${q.length} of ${QUEUE_MAX}` : 'Queue is empty',
        q.length > 0 && h('button', { className: 'btn primary', onclick: () => copyQueue(s) }, `Copy ${q.length} image${q.length === 1 ? '' : 's'}`)),
      h('button', { className: 'lb-close', title: 'Close (Esc)', onclick: closeLightbox }, '✕')),
    h('div', { className: 'lb-stage', onclick: (e) => { if (e.target === e.currentTarget) closeLightbox(); } },
      many && h('button', { className: 'lb-nav', title: 'Previous (←)', onclick: () => stepLightbox(-1) }, '‹'),
      h('figure', { className: `lb-fig${cur.kind === 'screenshot' ? ' shot' : ''}` },
        h('img', { src: imgUrl(s, cur.file), alt: cur.alt, onload: (e) => { dim.textContent = `${many ? ' · ' : ''}${e.target.naturalWidth}×${e.target.naturalHeight}`; } }),
        h('div', { className: 'acts' }, imageTools(s, cur, { withQueue: true }))),
      many && h('button', { className: 'lb-nav', title: 'Next (→)', onclick: () => stepLightbox(1) }, '›')),
    many && h('div', { className: 'lb-strip' }, imgs.map((t, k) => h('button', {
      className: `lb-thumb${k === lb.idx ? ' on' : ''}${q.includes(t.id) ? ' queued' : ''}`,
      style: cssUrl(imgUrl(s, t.file, true)), title: `Image ${k + 1}`,
      onclick: () => { lb.idx = k; renderLightbox(); },
    }, q.includes(t.id) && h('span', {}, '✓')))));
  el.querySelector('.lb-thumb.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
addEventListener('keydown', (e) => {
  if (!lb || e.target.isContentEditable || e.target.tagName === 'INPUT') return;
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowLeft') stepLightbox(-1);
  if (e.key === 'ArrowRight') stepLightbox(1);
  if (pickMode.includes('keep') && (e.key === 'k' || e.key === 'K')) { const s = sources.find((x) => x.id === lb.sid); if (s) toggleKeep(s, lb.ids[lb.idx]); }
});

function render() { wasExpanded = applyExpanded(); renderSidebar(); renderMain(); renderLightbox(); }

async function load() {
  // Don't yank the page out from under an edit in progress.
  const editing = document.activeElement?.isContentEditable;
  const data = await api('/api/sources');
  sources = data.sources;
  $('#stale').hidden = !data.extensionStale;
  canUndo = data.canUndo || 0;
  if (!STATIC) {
    const pub = $('#publish');
    pub.hidden = false;
    pub.classList.toggle('dirty', !!data.unpublished);
    pub.textContent = data.unpublished ? 'Publish' : 'Live ✓';
    pub.title = data.unpublished ? 'Your Public sources have changed since the last publish. Click to put the changes live on graphicsfromearth.com.' : 'The live site matches your Public sources. Click to publish again anyway.';
  }
  if (editing) renderSidebar(); else render();
}

// On a phone the title is the dropdown: tapping it opens and closes the list instead of going home.
$('#sidebar header').addEventListener('click', (e) => { if (phone.matches) { e.preventDefault(); $('#sidebar').classList.toggle('open'); } });
$('#sources').addEventListener('click', () => $('#sidebar').classList.remove('open')); // picking one closes it
addEventListener('hashchange', () => $('#sidebar').classList.remove('open'));
// Only the side whose source changed is redrawn; the other is left exactly as it was.
// ---------- sliding the list ----------
// Either edge of the list is a handle. Dragging it slides the list across the window, one side
// growing as the other shrinks; pushed up against a window edge, the far side takes everything.
for (const edge of document.querySelectorAll('#sidebar .edge')) {
  edge.addEventListener('pointerdown', (e) => {
    if (phone.matches || e.button) return;
    e.preventDefault();
    try { edge.setPointerCapture(e.pointerId); } catch {}
    const bar = $('#sidebar'), W = bar.offsetWidth;
    const grab = e.clientX - bar.getBoundingClientRect().left; // where on the list it was caught
    let L = bar.getBoundingClientRect().left, raf = 0, moved = false;
    const place = () => { raf = 0; document.body.style.gridTemplateColumns = `${L}px var(--side) minmax(0, 1fr)`; layoutGrids(); };
    const move = (ev) => {
      if (!moved) { moved = true; document.body.classList.remove('x0', 'x1'); document.body.classList.add('sliding'); edge.classList.add('live'); }
      L = Math.max(0, Math.min(innerWidth - W, ev.clientX - grab));
      if (!raf) raf = requestAnimationFrame(place);
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      cancelAnimationFrame(raf);
      document.body.classList.remove('sliding'); edge.classList.remove('live');
      if (!moved) return;
      const room = innerWidth - W, SNAP = 96;
      const to = L < SNAP ? 1 : room - L < SNAP ? 0 : null;
      // Let go near the middle and it settles exactly there, so the even split is easy to get back.
      const f = Math.abs(L - room / 2) < 40 ? 0.5 : L / room;
      if (to == null) { try { localStorage.setItem(SPLIT_KEY, String(f)); } catch {} }
      if (expanded() === to) { applyExpanded(); renderMain(); } else setExpanded(to);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
  // A double click on either edge puts the list back in the middle.
  edge.addEventListener('dblclick', () => { if (phone.matches) return; try { localStorage.removeItem(SPLIT_KEY); } catch {} if (expanded() == null) { applyExpanded(); renderMain(); } else setExpanded(null); });
}

let wasExpanded = null;
addEventListener('hashchange', () => {
  const x = applyExpanded();
  renderSidebar();
  // Expanding or collapsing changes every pane's width, so both are laid out afresh.
  if (x !== wasExpanded) { wasExpanded = x; renderMain(); return; }
  renderMain([0, 1].filter((side) => (paneEls()[side].dataset.id || null) !== (idOn(side) || null)));
});
if (!STATIC) {
  $('#publish').addEventListener('click', async () => {
    status('Publishing…');
    const r = await api('/api/publish', 'POST');
    if (r.error) toast(r.error);
  });
  const events = new EventSource('/api/events');
  events.onmessage = load;
  events.addEventListener('progress', (e) => status(JSON.parse(e.data)));
}
load();
