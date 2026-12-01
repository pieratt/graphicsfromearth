// Magpie — local archive server. Zero dependencies; run with `node server.mjs`.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { keyFor, platformOf, resolveSource } from './lib/match.mjs';
import { startResearch } from './lib/research.mjs';
import { copyFiles } from './lib/clipboard.mjs';
import { spawn, execFile } from 'node:child_process';

const PORT = Number(process.env.MAGPIE_PORT || 4747);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.MAGPIE_DATA || path.join(ROOT, 'data');
const IMAGES = path.join(DATA, 'images');
const DB_FILE = path.join(DATA, 'db.json');
const PUBLIC = path.join(ROOT, 'public');
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);

fs.mkdirSync(IMAGES, { recursive: true });

// ---------- storage ----------
let db = { sources: [] };
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch {}
for (const s of db.sources) {
  // A research run can't survive a restart.
  if (s.research?.status === 'running') s.research = { status: 'error', error: 'Interrupted by a server restart.' };
}

const listeners = new Set();
const tell = (text) => { for (const l of listeners) l.write(`event: progress\ndata: ${JSON.stringify(String(text).slice(0, 200))}\n\n`); };

// ---------- deleting, and taking it back ----------
// Deleted images are moved to data/trash, never erased, and the last 50 deletions (one image, or
// one "delete the rest") can be undone, newest first. The list is forgotten when Magpie restarts;
// the files stay in the trash folder either way.
const undoStack = [];
async function removeImages(source, going) {
  if (!going.length) return;
  const dir = path.join(DATA, 'trash', `${source.id}-${Date.now()}`);
  await fsp.mkdir(dir, { recursive: true });
  const gone = new Set(going);
  const entry = {
    sourceId: source.id, dir,
    images: source.images.map((img, index) => ({ img, index })).filter((x) => gone.has(x.img)),
    batches: source.batches.map((batch, index) => ({ batch, index })),
    cover: source.cover || '', queue: queueOf(source),
  };
  for (const img of going) await fsp.rename(path.join(IMAGES, source.id, img.file), path.join(dir, img.file)).catch(() => {});
  source.images = source.images.filter((i) => !gone.has(i));
  if (source.cover && !source.images.some((i) => i.id === source.cover)) source.cover = '';
  source.batches = source.batches.filter((b) => source.images.some((i) => i.batchId === b.id));
  undoStack.push(entry);
  if (undoStack.length > 50) undoStack.shift();
}
async function undoDelete() {
  const entry = undoStack.pop();
  if (!entry) return { error: 'Nothing to undo' };
  const source = db.sources.find((s) => s.id === entry.sourceId);
  if (!source) return { error: 'That source no longer exists' };
  await fsp.mkdir(path.join(IMAGES, source.id), { recursive: true });
  let restored = 0;
  for (const { img, index } of entry.images) { // in their original order, so each index is right again
    const ok = await fsp.rename(path.join(entry.dir, img.file), path.join(IMAGES, source.id, img.file)).then(() => true, () => false);
    if (!ok) continue;
    source.images.splice(Math.min(index, source.images.length), 0, img);
    restored++;
  }
  for (const { batch, index } of entry.batches) if (!source.batches.includes(batch) && source.images.some((i) => i.batchId === batch.id)) source.batches.splice(Math.min(index, source.batches.length), 0, batch);
  if (!source.cover && entry.cover && source.images.some((i) => i.id === entry.cover)) source.cover = entry.cover;
  source.queue = [...new Set([...entry.queue.filter((q) => source.images.some((i) => i.id === q)), ...queueOf(source)])].slice(0, QUEUE_MAX);
  await fsp.rmdir(entry.dir).catch(() => {});
  save();
  return { restored, name: source.name, sourceId: source.id };
}

// ---------- the public site ----------
// What the public site would show, boiled down to a fingerprint: it differs from the one saved at
// the last publish exactly when there is something new to put live.
const SIG_FILE = path.join(DATA, 'published.sig');
function publicSignature() {
  const shown = db.sources.filter((s) => s.public).map((s) => [s.id, s.name, s.handle, s.bio, s.cover || '', s.order || [], (s.featured || []).filter((f) => s.images.some((i) => i.id === f)), s.links, s.batches.map((b) => b.pageUrl), s.images.filter((i) => i.kind !== 'screenshot').map((i) => i.id), s.research?.result || null]);
  return crypto.createHash('sha256').update(JSON.stringify(shown)).digest('hex');
}
const unpublished = () => { try { return fs.readFileSync(SIG_FILE, 'utf8').trim() !== publicSignature(); } catch { return db.sources.some((s) => s.public); } };

// Rebuilds the public site from the sources marked Public and puts it live: web copies of new
// images go to Vercel Blob, then site/ is committed and pushed, which Vercel deploys.
let publishing = false;
function publish() {
  if (publishing) return { error: 'Already publishing' };
  publishing = true;
  const sig = publicSignature();
  const done = (text) => { publishing = false; tell(text); setTimeout(() => { if (!publishing) tell(''); }, 8000); for (const l of listeners) l.write('data: change\n\n'); };
  const git = (...args) => new Promise((resolve, reject) => execFile('git', args, { cwd: ROOT }, (e, out, err) => (e ? reject(new Error((err || out || String(e)).trim().split('\n').pop())) : resolve(out))));
  tell('Publishing: preparing images…');
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'publish.mjs')], { cwd: ROOT, env: { ...process.env, MAGPIE_DATA: DATA } });
  let last = '';
  const onLine = (buf) => { for (const line of String(buf).split('\n')) if (line.trim()) { last = line.trim(); tell(`Publishing: ${last}`); } };
  child.stdout.on('data', onLine);
  child.stderr.on('data', onLine);
  child.on('error', (e) => done(`Publishing failed: ${e.message}`));
  child.on('close', async (code) => {
    if (code !== 0) return done(`Publishing stopped: ${last || 'see the terminal'}`);
    try {
      await git('add', 'site');
      const changed = await git('diff', '--cached', '--quiet', '--', 'site').then(() => false, () => true);
      if (changed) {
        tell('Publishing: sending the site to Vercel…');
        await git('commit', '-m', 'Publish site', '--', 'site');
        await git('push');
      }
      fs.writeFileSync(SIG_FILE, sig);
      done(changed ? 'Published. The live site updates in about a minute.' : 'Nothing new to publish: the live site is already up to date.');
    } catch (e) { done(`Images are uploaded, but the site could not be pushed: ${e.message}`); }
  });
  return { started: true };
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  }, 50);
  for (const res of listeners) res.write('data: change\n\n');
}

const id = () => crypto.randomBytes(6).toString('hex');
const now = () => new Date().toISOString();
const findSource = (sid) => db.sources.find((s) => s.id === sid);
const QUEUE_MAX = 20; // images X accepts in one post
// The posting queue, minus anything that has since been deleted or moved away.
const queueOf = (s) => (s.queue || []).filter((qid) => s.images.some((i) => i.id === qid));
// A long file name identifies a picture on its own (CDNs serve one picture from many addresses);
// a short one like "1.jpg" needs its folder too.
const srcKey = (u) => { try { const x = new URL(u); const name = path.basename(x.pathname); return name.length >= 20 ? name : x.hostname + x.pathname; } catch { return u; } };

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };

function addLinks(source, links) {
  for (const l of links || []) {
    if (!l?.url || !/^https?:/i.test(l.url)) continue;
    if (!source.links.some((x) => x.url === l.url)) source.links.push({ url: l.url, label: l.label || '' });
  }
}
function addKeys(source, keys) {
  for (const k of keys) if (k && !source.keys.includes(k)) source.keys.push(k);
}

// A fingerprint of the extension's files, so a loaded copy can tell it is out of date.
function extensionVersion() {
  const dir = path.join(ROOT, 'extension');
  const hash = crypto.createHash('sha256');
  for (const f of fs.readdirSync(dir).sort()) hash.update(f).update(fs.readFileSync(path.join(dir, f)));
  return hash.digest('hex').slice(0, 16);
}
// Set when a capture arrives from a copy of the extension older than the files on disk
// (one too old to update itself), so the archive can say so instead of quietly missing images.
let extensionStale = false;

// ---------- capture ----------
function captureStart(body) {
  extensionStale = body.ext !== extensionVersion();
  const page = body.page || {};
  const profile = body.profile || {};
  const pageKey = keyFor(profile.identityUrl || page.url);
  const linkKeys = (profile.links || []).map((l) => keyFor(l.url)).filter(Boolean);
  let source = resolveSource(db.sources, { pageKey, linkKeys, hintSourceId: body.hintSourceId });
  const created = !source;

  if (!source) {
    source = { id: id(), name: '', handle: '', platform: '', bio: '', avatar: '', links: [], keys: [], notes: '', profileTrusted: false, createdAt: now(), batches: [], images: [], research: null };
    db.sources.unshift(source);
  }
  // A platform profile (e.g. an Instagram bio) outranks whatever a generic page told us.
  const overwrite = profile.trusted && !source.profileTrusted;
  for (const f of ['name', 'handle', 'platform', 'bio']) {
    if (profile[f] && (overwrite || !source[f])) source[f] = String(profile[f]).slice(0, 4000);
  }
  // The profile's own bio is always the freshest word on it.
  if (profile.trusted && profile.bio) source.bio = String(profile.bio).slice(0, 4000);
  if (profile.trusted) source.profileTrusted = true;
  if (!source.name) source.name = page.title || pageKey || 'Untitled';
  addKeys(source, [pageKey]);
  if (profile.trusted) addKeys(source, linkKeys);
  if (profile.identityUrl) addLinks(source, [{ url: profile.identityUrl, label: profile.platform || '' }]);
  else if (page.url && !platformOf(pageKey)) { try { addLinks(source, [{ url: new URL(page.url).origin, label: 'site' }]); } catch {} }
  addLinks(source, profile.links);
  source.updatedAt = now();

  const batch = { id: id(), pageUrl: page.url || '', pageTitle: page.title || '', capturedAt: now() };
  source.batches.unshift(batch);

  const have = new Set(source.images.map((i) => srcKey(i.srcUrl)));
  const seen = new Set();
  const want = [];
  (body.images || []).forEach((img, i) => {
    const k = srcKey(img.url);
    if (have.has(k) || seen.has(k)) return;
    seen.add(k);
    want.push(i);
  });
  save();
  return { sourceId: source.id, batchId: batch.id, created, want, wantAvatar: !source.avatar && !!profile.avatarUrl };
}

async function storeImage(source, batchId, meta, buf, contentType) {
  const ext = EXT[(contentType || '').split(';')[0].trim().toLowerCase()];
  if (!ext) return { skipped: 'not an image' };
  const dir = path.join(IMAGES, source.id);
  await fsp.mkdir(dir, { recursive: true });
  if (meta.kind === 'avatar') {
    const file = `avatar.${ext}`;
    await fsp.writeFile(path.join(dir, file), buf);
    source.avatar = file;
    save();
    return { ok: true };
  }
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  if (source.images.some((i) => i.hash === hash)) return { skipped: 'duplicate' };
  const shot = meta.kind === 'screenshot';
  if (shot) {
    // A page has one screenshot: a newer one replaces the last.
    for (const old of source.images.filter((i) => i.kind === 'screenshot' && i.postUrl === meta.postUrl)) {
      await fsp.rm(path.join(dir, old.file), { force: true });
      source.images = source.images.filter((i) => i !== old);
      if (source.queue) source.queue = source.queue.filter((q) => q !== old.id);
    }
  }
  const imgId = id();
  const file = `${imgId}.${ext}`;
  await fsp.writeFile(path.join(dir, file), buf);
  source.images.push({ id: imgId, batchId, file, hash, bytes: buf.length, srcUrl: meta.url || '', postUrl: meta.postUrl || '', alt: (meta.alt || '').slice(0, 500), w: meta.w || 0, h: meta.h || 0, capturedAt: now(), ...(shot ? { kind: 'screenshot' } : {}) });
  source.updatedAt = now();
  save();
  return { ok: true, id: imgId };
}

function captureFinish({ sourceId, batchId }) {
  const source = findSource(sourceId);
  if (!source) return { added: 0, sourceId: null };
  const added = source.images.filter((i) => i.batchId === batchId).length;
  if (!added) source.batches = source.batches.filter((b) => b.id !== batchId);
  if (!source.images.length && !source.batches.length) {
    db.sources = db.sources.filter((s) => s !== source);
    fs.rmSync(path.join(IMAGES, source.id), { recursive: true, force: true });
    save();
    return { added: 0, sourceId: null };
  }
  save();
  return { added, sourceId: source.id, total: source.images.length };
}

// ---------- organise ----------
async function moveFiles(from, to, files) {
  await fsp.mkdir(path.join(IMAGES, to), { recursive: true });
  for (const f of files) await fsp.rename(path.join(IMAGES, from, f), path.join(IMAGES, to, f)).catch(() => {});
}

async function merge(fromId, intoId) {
  const a = findSource(fromId), b = findSource(intoId);
  if (!a || !b || a === b) return false;
  const hashes = new Set(b.images.map((i) => i.hash));
  const keep = a.images.filter((i) => !hashes.has(i.hash));
  await moveFiles(a.id, b.id, keep.map((i) => i.file));
  b.images.push(...keep);
  b.batches.push(...a.batches.filter((bt) => keep.some((i) => i.batchId === bt.id)));
  b.batches.sort((x, y) => y.capturedAt.localeCompare(x.capturedAt));
  b.queue = [...queueOf(b), ...queueOf(a)].slice(0, QUEUE_MAX);
  addKeys(b, a.keys);
  addLinks(b, a.links);
  for (const f of ['name', 'handle', 'platform', 'bio', 'notes']) if (!b[f]) b[f] = a[f];
  if (!b.research && a.research) b.research = a.research;
  if (!b.avatar && a.avatar) { await moveFiles(a.id, b.id, [a.avatar]); b.avatar = a.avatar; }
  b.updatedAt = now();
  db.sources = db.sources.filter((s) => s !== a);
  fs.rmSync(path.join(IMAGES, a.id), { recursive: true, force: true });
  save();
  return true;
}

async function split(sourceId, batchId) {
  const a = findSource(sourceId);
  const batch = a?.batches.find((b) => b.id === batchId);
  if (!batch) return null;
  const moving = a.images.filter((i) => i.batchId === batchId);
  const key = keyFor(batch.pageUrl);
  let host = ''; try { host = new URL(batch.pageUrl).host.replace(/^www\./, ''); } catch {}
  const b = { id: id(), name: batch.pageTitle || host || 'Untitled', handle: '', platform: '', bio: '', avatar: '', links: batch.pageUrl ? [{ url: batch.pageUrl, label: '' }] : [], keys: key ? [key] : [], notes: '', profileTrusted: false, createdAt: now(), updatedAt: now(), batches: [batch], images: moving, research: null };
  await moveFiles(a.id, b.id, moving.map((i) => i.file));
  a.images = a.images.filter((i) => i.batchId !== batchId);
  a.batches = a.batches.filter((x) => x !== batch);
  // The page only stays tied to the old source if another of its batches came from there.
  if (key && !a.batches.some((x) => keyFor(x.pageUrl) === key)) a.keys = a.keys.filter((k) => k !== key);
  db.sources.unshift(b);
  save();
  return b.id;
}

// ---------- http ----------
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const out = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': isBuf || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(out);
}
function readBody(req, limit = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const readJson = async (req) => JSON.parse((await readBody(req, 5 * 1024 * 1024)).toString('utf8') || '{}');

// Only this machine's own pages and the extension may change anything: a website
// you happen to visit must not be able to write into the archive.
function trustedWrite(req) {
  const o = req.headers.origin;
  if (o?.startsWith('chrome-extension://')) return true;
  if (o && !ALLOWED_HOSTS.has(o.replace(/^http:\/\//, ''))) return false;
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  return true;
}

async function serveFile(res, file, cache) {
  try {
    const buf = await fsp.readFile(file);
    send(res, 200, buf, { 'Content-Type': MIME[path.extname(file).slice(1)] || 'application/octet-stream', 'Cache-Control': cache });
  } catch { send(res, 404, 'Not found'); }
}

const server = http.createServer(async (req, res) => {
  try {
    if (!ALLOWED_HOSTS.has(req.headers.host)) return send(res, 403, 'Forbidden');
    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = url.pathname;
    const seg = p.split('/').filter(Boolean);

    if (req.method === 'GET') {
      if (p === '/api/sources') return send(res, 200, { sources: db.sources, extensionStale, unpublished: unpublished(), canUndo: undoStack.length });
      if (p === '/api/extension-version') return send(res, 200, { version: extensionVersion() });
      if (p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write('retry: 2000\n\n');
        listeners.add(res);
        req.on('close', () => listeners.delete(res));
        return;
      }
      if (p === '/go') {
        // Outbound links pass through here so the extension can tell which source a tab came from.
        const u = url.searchParams.get('u') || '';
        if (!/^https?:\/\//i.test(u)) return send(res, 400, 'Bad link');
        return send(res, 200, `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Opening…</title><script>location.replace(${JSON.stringify(u).replace(/</g, '\\u003c')})</script>`, { 'Content-Type': MIME.html });
      }
      if (seg[0] === 'img' && seg.length === 3) {
        const [sid, file] = [path.basename(seg[1]), path.basename(seg[2])];
        return serveFile(res, path.join(IMAGES, sid, file), 'private, max-age=31536000, immutable');
      }
      const file = p === '/' ? 'index.html' : path.normalize(p).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]/, '');
      const full = path.join(PUBLIC, file);
      if (!full.startsWith(PUBLIC)) return send(res, 403, 'Forbidden');
      return serveFile(res, full, 'no-cache');
    }

    if (!trustedWrite(req)) return send(res, 403, { error: 'forbidden' });

    if (req.method === 'POST' && p === '/api/capture/start') return send(res, 200, captureStart(await readJson(req)));
    if (req.method === 'POST' && p === '/api/capture/finish') return send(res, 200, captureFinish(await readJson(req)));
    if (req.method === 'POST' && p === '/api/publish') return send(res, 200, publish());
    if (req.method === 'POST' && p === '/api/undo') return send(res, 200, await undoDelete());
    if (req.method === 'POST' && p === '/api/progress') {
      // What the extension is doing right now, passed straight on to the open archive windows.
      const text = String((await readJson(req)).text || '').slice(0, 200);
      tell(text);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/capture/image') {
      const source = findSource(url.searchParams.get('source'));
      if (!source) return send(res, 404, { error: 'no source' });
      const meta = JSON.parse(decodeURIComponent(req.headers['x-magpie-meta'] || '%7B%7D'));
      return send(res, 200, await storeImage(source, url.searchParams.get('batch'), meta, await readBody(req), req.headers['content-type']));
    }
    if (req.method === 'POST' && p === '/api/capture/image-url') {
      // Fallback for images the extension could not fetch itself (hotlink protection).
      const body = await readJson(req);
      const source = findSource(body.source);
      if (!source || !/^https?:\/\//i.test(body.meta?.url || '')) return send(res, 404, { error: 'no source' });
      const r = await fetch(body.meta.url, { headers: { Referer: body.referer || '', 'User-Agent': req.headers['user-agent'] || '' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) return send(res, 200, { skipped: `http ${r.status}` });
      return send(res, 200, await storeImage(source, body.batch, body.meta, Buffer.from(await r.arrayBuffer()), r.headers.get('content-type')));
    }

    if (seg[0] === 'api' && seg[1] === 'sources' && seg[2]) {
      const source = findSource(seg[2]);
      if (!source) return send(res, 404, { error: 'no source' });
      if (req.method === 'PATCH' && seg.length === 3) {
        const body = await readJson(req);
        for (const f of ['name', 'handle', 'bio', 'notes']) if (typeof body[f] === 'string') source[f] = body[f].slice(0, 4000);
        if (typeof body.public === 'boolean') source.public = body.public; // shown on the published site
        // The image chosen to stand for this source; an id that isn't one of its images clears it.
        if (typeof body.cover === 'string') source.cover = source.images.some((i) => i.id === body.cover) ? body.cover : '';
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === 'DELETE' && seg.length === 3) {
        db.sources = db.sources.filter((s) => s !== source);
        fs.rmSync(path.join(IMAGES, source.id), { recursive: true, force: true });
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === 'DELETE' && seg[3] === 'images' && seg[4]) {
        const img = source.images.find((i) => i.id === seg[4]);
        if (img) { await removeImages(source, [img]); save(); }
        return send(res, 200, { ok: true });
      }
      // Keepers: the images picked as worth keeping, so that everything else can go in one step.
      // Featured: images shown at double width in the grid.
      if (req.method === 'PUT' && seg[3] === 'featured') {
        const ids = (await readJson(req)).ids;
        source.featured = [...new Set(Array.isArray(ids) ? ids : [])].filter((fid) => source.images.some((i) => i.id === fid));
        save();
        return send(res, 200, { featured: source.featured });
      }
      // A hand-made order for the grid: image ids in the sequence they should appear. Empty clears it.
      if (req.method === 'PUT' && seg[3] === 'order') {
        const ids = (await readJson(req)).ids;
        source.order = [...new Set(Array.isArray(ids) ? ids : [])].filter((oid) => source.images.some((i) => i.id === oid));
        save();
        return send(res, 200, { order: source.order });
      }
      if (req.method === 'PUT' && seg[3] === 'keep') {
        const ids = (await readJson(req)).ids;
        source.keep = [...new Set(Array.isArray(ids) ? ids : [])].filter((kid) => source.images.some((i) => i.id === kid));
        save();
        return send(res, 200, { keep: source.keep });
      }
      // Remove every image that is not a keeper, in the queue, or the cover. The files are moved
      // to data/trash rather than erased, so a mistake can be undone by hand.
      if (req.method === 'POST' && seg[3] === 'prune') {
        // Either the reverse of the keepers, or exactly the images named in { drop: [ids] }.
        const drop = (await readJson(req).catch(() => ({})))?.drop;
        let keep;
        if (Array.isArray(drop)) {
          keep = new Set(source.images.filter((i) => !drop.includes(i.id)).map((i) => i.id));
        } else {
          keep = new Set([...(source.keep || []), ...queueOf(source), source.cover].filter(Boolean));
          if (!(source.keep || []).some((kid) => source.images.some((i) => i.id === kid))) return send(res, 400, { error: 'Pick at least one image to keep first' });
        }
        const going = source.images.filter((i) => !keep.has(i.id));
        await removeImages(source, going);
        if (!Array.isArray(drop)) source.keep = []; // the picking is done: what is left is simply the source's images
        save();
        return send(res, 200, { deleted: going.length, kept: source.images.length });
      }
      if (req.method === 'PUT' && seg[3] === 'queue') {
        const ids = (await readJson(req)).ids;
        const valid = [...new Set(Array.isArray(ids) ? ids : [])].filter((qid) => source.images.some((i) => i.id === qid));
        source.queue = valid.slice(0, QUEUE_MAX);
        save();
        return send(res, 200, { queue: source.queue });
      }
      if (req.method === 'POST' && seg[3] === 'queue' && seg[4] === 'copy') {
        const files = queueOf(source).map((qid) => path.join(IMAGES, source.id, source.images.find((i) => i.id === qid).file));
        try { return send(res, 200, { copied: await copyFiles(files) }); }
        catch (e) { return send(res, 200, { error: e.message }); }
      }
      if (req.method === 'POST' && seg[3] === 'merge') return send(res, 200, { ok: await merge(source.id, (await readJson(req)).into) });
      if (req.method === 'POST' && seg[3] === 'batches' && seg[5] === 'split') return send(res, 200, { sourceId: await split(source.id, seg[4]) });
      if (req.method === 'POST' && seg[3] === 'research') {
        if (source.research?.status === 'running') return send(res, 200, { ok: true });
        startResearch(source, { cwd: path.join(DATA, 'research-tmp'), save, addKeys, addLinks, keyFor });
        return send(res, 200, { ok: true });
      }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Magpie archive → http://localhost:${PORT}`));
