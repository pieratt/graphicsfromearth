import { collectPage, loadMorePosts } from './collect.js';

const ORIGIN = 'http://localhost:4747';
const MIN_SIDE = 320;       // anything smaller is an icon or thumbnail, not something to post
const CONCURRENCY = 4;
const POSTS_PER_CLICK = 120; // how much further into an Instagram profile one click reaches
const MAX_PAGES = 60;        // how many of a site's own linked pages one click reads
const MAX_IMAGES = 400;      // and how many new pictures it brings back at most

const post = (path, body) =>
  fetch(ORIGIN + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => {
    if (!r.ok) throw new Error(`Magpie server said ${r.status}`);
    return r.json();
  });

function badge(tabId, text, color = '#1c1b19') {
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
}

// ---------- which source did this tab come from? ----------
// Remembered per tab so that a click-through from an artist's bio link, and anything opened
// from there, files into the same source block.
const tabKey = (tabId) => `tab:${tabId}`;
const getHint = async (tabId) => (await chrome.storage.session.get(tabKey(tabId)))[tabKey(tabId)] || null;
const setHint = (tabId, sourceId) => chrome.storage.session.set({ [tabKey(tabId)]: sourceId });

function hintFromGoUrl(url) {
  if (!url?.startsWith(`${ORIGIN}/go?`)) return null;
  return new URL(url).searchParams.get('s');
}
chrome.tabs.onCreated.addListener(async (tab) => {
  const fromArchive = hintFromGoUrl(tab.pendingUrl || tab.url);
  if (fromArchive) return setHint(tab.id, fromArchive);
  if (tab.openerTabId != null) {
    const inherited = await getHint(tab.openerTabId);
    if (inherited) setHint(tab.id, inherited);
  }
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  const fromArchive = hintFromGoUrl(info.url);
  if (fromArchive) setHint(tabId, fromArchive);
});
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(tabKey(tabId)));

// ---------- keeping itself current ----------
// The extension runs from the magpie/extension folder. When those files change, Chrome keeps
// using the copy it loaded until told otherwise, so ask the local server for a fingerprint of
// the folder and reload when it no longer matches the one seen at load.
let lastCheck = 0;
const diskVersion = async () => (await (await fetch(`${ORIGIN}/api/extension-version`)).json()).version;
// Chrome has just loaded these files from disk: remember which copy that was.
chrome.runtime.onInstalled.addListener(async () => {
  try { await chrome.storage.local.set({ loadedVersion: await diskVersion() }); } catch { await chrome.storage.local.remove('loadedVersion'); }
});
async function reloadIfUpdated() {
  if (Date.now() - lastCheck < 15000) return false;
  lastCheck = Date.now();
  try {
    const version = await diskVersion();
    const { loadedVersion } = await chrome.storage.local.get('loadedVersion');
    if (!loadedVersion) { await chrome.storage.local.set({ loadedVersion: version }); return false; }
    if (version && version !== loadedVersion) { chrome.runtime.reload(); return true; }
  } catch {}
  return false;
}
reloadIfUpdated();
chrome.tabs.onActivated.addListener(() => { reloadIfUpdated(); });

// ---------- archive window ----------
// With a source, shows that source. Without one, shows the archive as it was left; emptyTabId
// is a blank tab it may load into when no archive tab is open yet.
async function openArchive(sourceId, emptyTabId) {
  const url = `${ORIGIN}/${sourceId ? `#s=${sourceId}` : ''}`;
  const tabs = (await chrome.tabs.query({ url: `${ORIGIN}/*` })).filter((t) => !t.url.startsWith(`${ORIGIN}/go?`));
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, sourceId ? { url, active: true } : { active: true });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else if (emptyTabId != null) {
    await chrome.tabs.update(emptyTabId, { url });
  } else {
    await chrome.windows.create({ url, type: 'normal', width: 1360, height: 940 });
  }
}

// ---------- capture ----------
async function fetchImage(img) {
  const r = await fetch(img.url, { credentials: 'include' });
  if (!r.ok) throw new Error(`http ${r.status}`);
  const blob = await r.blob();
  if (!blob.type.startsWith('image/')) throw new Error('not an image');
  return blob;
}

async function tooSmall(blob, img) {
  try {
    const bmp = await createImageBitmap(blob);
    const small = bmp.width < MIN_SIDE || bmp.height < MIN_SIDE;
    img.w = bmp.width; img.h = bmp.height; // the size of what was actually fetched
    bmp.close();
    return small;
  } catch { return false; }  // undecodable here (e.g. AVIF): keep it and let the archive show it
}

async function upload(start, img, blob) {
  const meta = encodeURIComponent(JSON.stringify(img));
  const r = await fetch(`${ORIGIN}/api/capture/image?source=${start.sourceId}&batch=${start.batchId}`, {
    method: 'POST', headers: { 'Content-Type': blob.type, 'X-Magpie-Meta': meta }, body: blob,
  });
  return r.json();
}

// On an Instagram profile, keep scrolling so the page loads more of its posts: up to
// POSTS_PER_CLICK new ones per click, stopping early at the end of the profile. Clicking again
// carries on from there.
async function loadProfile(tabId) {
  let start = null, stalls = 0;
  for (let step = 0; step < 60; step++) {
    const [{ result: r }] = await chrome.scripting.executeScript({ target: { tabId }, func: loadMorePosts, world: 'MAIN' });
    if (!r || r.skip) return;
    start ??= r.before;
    badge(tabId, String(r.count));
    stalls = r.grew ? 0 : stalls + 1;
    if (r.ended || stalls >= 2 || r.count - start >= POSTS_PER_CLICK) break;
  }
  await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: () => { window.scrollTo(0, window.__magpieY || 0); window.__magpieY = null; } });
}

// ---------- following a site's own pages ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Same rule as the collector and the server: a long file name identifies a picture on its own
// (CDNs serve one picture from many addresses); a short one like "1.jpg" needs its folder too.
function imageKey(u) {
  try { const x = new URL(u); const name = x.pathname.split('/').pop(); return name.length >= 20 ? name : x.hostname + x.pathname; } catch { return u; }
}

// Read a page without opening it: fetch its HTML and let the collector parse it inside the tab.
async function readPage(tabId, url) {
  const r = await fetch(url, { credentials: 'include' });
  if (!r.ok || !(r.headers.get('content-type') || '').includes('html')) return [];
  const html = await r.text();
  if (html.length > 6e6) return [];
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: collectPage, args: [{ html, url: r.url }] });
  return result?.images || [];
}

// For sites that only draw their pictures once the page runs: open it in a background tab.
async function openAndRead(url, windowId) {
  const t = await chrome.tabs.create({ url, active: false, windowId });
  try {
    for (let i = 0; i < 30 && (await chrome.tabs.get(t.id)).status !== 'complete'; i++) await sleep(500);
    await sleep(2000);
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: collectPage });
    return result?.images || [];
  } finally { chrome.tabs.remove(t.id).catch(() => {}); }
}

async function pool(n, items, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } }));
}

async function followPages(tab, found) {
  const urls = found.pages.slice(0, MAX_PAGES);
  const results = urls.map(() => []);
  let done = 0;
  await pool(3, urls, async (url, i) => {
    try { results[i] = await readPage(tab.id, url); } catch {}
    badge(tab.id, `${++done}/${urls.length}`);
  });
  // Mostly empty pages means the site fills them in as it runs: read those the slow way.
  const empty = urls.map((_, i) => i).filter((i) => !results[i].length);
  if (empty.length > urls.length / 2) {
    done = 0;
    const some = empty.slice(0, 25);
    await pool(2, some, async (i) => {
      try { results[i] = await openAndRead(urls[i], tab.windowId); } catch {}
      badge(tab.id, `${++done}/${some.length}`);
    });
  }
  // Linked pages first, so a picture shown here and on its own page files under its own page.
  const seen = new Set(), images = [];
  for (const img of [...results.flat(), ...found.images]) {
    const k = imageKey(img.url);
    if (seen.has(k)) continue;
    seen.add(k);
    images.push(img);
  }
  return images;
}

// A line of progress for the archive window, which is where an extraction is watched from.
const progress = (text) => { post('/api/progress', { text }).catch(() => {}); };

async function loaded(tabId) {
  for (let i = 0; i < 40 && (await chrome.tabs.get(tabId)).status !== 'complete'; i++) await sleep(500);
  await sleep(1200);
}

// ---------- "Extract" from the archive ----------
// Opens the link in a window of its own, collects it into the given source (images, the site's
// linked pages), then closes the window.
let extracting = false;
async function extract(sourceId, url) {
  if (extracting) return progress('Still busy with the last extraction');
  extracting = true;
  let win;
  try {
    progress('Opening the page…');
    win = await chrome.windows.create({ url, focused: false, type: 'normal', width: 1440, height: 960 });
    const tabId = win.tabs[0].id;
    if (sourceId) await setHint(tabId, sourceId);
    await loaded(tabId);
    const result = await capture(await chrome.tabs.get(tabId), { quiet: true });
    progress(result ? `Done: ${result.added} new image${result.added === 1 ? '' : 's'} saved` : 'Nothing could be collected from that page');
  } catch (e) {
    console.error(e);
    progress('The extraction stopped early');
  } finally {
    extracting = false;
    if (win) chrome.windows.remove(win.id).catch(() => {});
    setTimeout(() => progress(''), 6000);
  }
}
chrome.runtime.onMessage.addListener((m, sender) => {
  if (m?.type === 'extract' && sender.url?.startsWith(ORIGIN) && /^https?:\/\//.test(m.url || '')) extract(m.sourceId, m.url);
});
// The archive may already be open when the extension loads: give that window its bridge too.
chrome.runtime.onInstalled.addListener(async () => {
  for (const t of await chrome.tabs.query({ url: `${ORIGIN}/*` })) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['bridge.js'] }).catch(() => {});
});

// quiet: started from the archive, so no dialogs and no jumping to the archive afterwards.
async function capture(tab, { single = false, quiet = false } = {}) {
  lastCheck = 0;
  // Nothing to collect on an empty tab, a browser page or the archive itself: just show the archive.
  if (!/^https?:/.test(tab.url || '') || tab.url.startsWith(ORIGIN)) { reloadIfUpdated(); return openArchive(null, /^(chrome:\/\/newtab\/?|about:blank)?$/.test(tab.url || '') ? tab.id : undefined); }
  if (await reloadIfUpdated()) return; // picks up the new version; the next click uses it
  badge(tab.id, '…');
  let found;
  try {
    // On Instagram the collector reads what ig-hook.js recorded, which lives in the page's own world.
    const world = /(^|\.)instagram\.com$/.test(new URL(tab.url).hostname) ? 'MAIN' : 'ISOLATED';
    if (world === 'MAIN') await loadProfile(tab.id);
    [{ result: found }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: collectPage, world });
    if (found?.needsReload) {
      badge(tab.id, '↻', '#a33');
      if (!quiet) await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { if (confirm('Magpie needs this Instagram tab reloaded once before it can see full posts.\n\nReload now? Then click the button again.')) location.reload(); } });
      return;
    }
    if (quiet) progress('Reading the site’s pages…');
    if (!single && found.pages?.length) found.images = await followPages(tab, found);
  } catch {
    badge(tab.id, '✕', '#a33');
    chrome.action.setTitle({ tabId: tab.id, title: 'Magpie can’t read this kind of page.' });
    return;
  }

  let start;
  try {
    start = await post('/api/capture/start', { ...found, pages: undefined, outside: undefined, hintSourceId: await getHint(tab.id), ext: (await chrome.storage.local.get('loadedVersion')).loadedVersion });
  } catch {
    badge(tab.id, 'off', '#a33');
    if (!quiet) chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => alert('Magpie isn’t running.\n\nStart it with “npm start” in the magpie folder, then click the button again.') }).catch(() => {});
    return;
  }

  // Capped per click; what is already saved is skipped, so clicking again carries on.
  const queue = start.want.slice(0, MAX_IMAGES).map((i) => found.images[i]);
  let done = 0;
  const worker = async () => {
    for (let img; (img = queue.shift());) {
      try {
        const blob = await fetchImage(img, found.page.url);
        if (!(await tooSmall(blob, img))) await upload(start, img, blob);
      } catch {
        // The site refused us directly; let the local server try with the page as referrer.
        await post('/api/capture/image-url', { source: start.sourceId, batch: start.batchId, meta: img, referer: found.page.url }).catch(() => {});
      }
      badge(tab.id, String(++done));
      if (quiet && done % 5 === 0) progress(`Saving images: ${done}`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  if (start.wantAvatar) {
    try {
      const avatar = { url: found.profile.avatarUrl, kind: 'avatar' };
      await upload(start, avatar, await fetchImage(avatar, found.page.url));
    } catch {}
  }

  if (!quiet) await openArchive(start.sourceId);
  progress('');

  const result = await post('/api/capture/finish', { sourceId: start.sourceId, batchId: start.batchId });
  if (result.sourceId) await setHint(tab.id, result.sourceId);
  badge(tab.id, result.added ? `+${result.added}` : '0');
  chrome.action.setTitle({ tabId: tab.id, title: result.added ? `Collected ${result.added} new image${result.added === 1 ? '' : 's'}` : 'Nothing new to collect on this page' });
  return result;
}

// Right-click the button for the one-page version.
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll(); // drops entries left by earlier versions
  chrome.contextMenus.create({ id: 'single', title: 'Collect only this page (don’t follow its links)', contexts: ['action'] }, () => void chrome.runtime.lastError);
  chrome.contextMenus.create({ id: 'archive', title: 'Open the Magpie archive', contexts: ['action'] }, () => void chrome.runtime.lastError);
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'archive') return void openArchive();
  if (info.menuItemId === 'single' && tab) capture(tab, { single: true }).catch((e) => { console.error(e); badge(tab.id, '✕', '#a33'); });
});
chrome.action.onClicked.addListener((tab) => { capture(tab).catch((e) => { console.error(e); badge(tab.id, '✕', '#a33'); }); });
