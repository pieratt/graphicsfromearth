// Publishes the sources marked Public. Run with: npm run publish
//
//   dist/   a complete local copy of the public site, images included (not in git; also the
//           cache of resized images, so a second run only does what is new)
//   site/   what Vercel serves: the page and its data file, with images pointing at Vercel Blob
//
// Images are uploaded to Vercel Blob when BLOB_READ_WRITE_TOKEN is set (in the environment or in
// a .env file beside package.json). Without it only dist/ is built, for looking at locally.
//
// Images are re-encoded as WebP with cwebp (brew install webp). Nothing is enlarged; only the
// long edge of images bigger than LARGE is brought down. Copies already made are reused.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// A .env file beside package.json, if there is one (KEY=value lines).
for (const line of (await fsp.readFile(path.join(ROOT, '.env'), 'utf8').catch(() => '')).split('\n')) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/.exec(line);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
const TOKEN = process.env.BLOB_READ_WRITE_TOKEN || '';
const DATA = process.env.MAGPIE_DATA || path.join(ROOT, 'data');
const OUT = process.env.MAGPIE_DIST || path.join(ROOT, 'dist');
const SITE = path.join(ROOT, 'site');
const LARGE = { edge: 2400, q: 90 };  // what opens in the lightbox
const SMALL = { edge: 720, q: 80 };   // what the grids show
const JOBS = 6;

const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, (e, _o, err) => (e ? rej(new Error(String(err || e).slice(0, 200))) : res())));
const exists = (p) => fsp.access(p).then(() => true, () => false);

async function convert(src, dest, { edge, q }, w, h) {
  if (await exists(dest)) return false;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const args = ['-quiet', '-q', String(q), '-m', '4', '-mt'];
  if (Math.max(w, h) > edge) args.push('-resize', ...(w >= h ? [String(edge), '0'] : ['0', String(edge)]));
  await run('cwebp', [...args, src, '-o', dest]);
  return true;
}

const db = JSON.parse(await fsp.readFile(path.join(DATA, 'db.json'), 'utf8'));
const sources = db.sources.filter((s) => s.public);

const jobs = [];
const keep = new Set(); // every file that belongs in dist/img
const published = sources.map((s) => {
  const dir = path.join(DATA, 'images', s.id);
  const outDir = path.join(OUT, 'img', s.id);
  const item = (file, w, h) => {
    // The large copy is the original file itself whenever that is already a sensible web image
    // (a JPEG or WebP no bigger than LARGE): re-encoding it would only lose quality. PNGs and
    // oversized images become WebP. Animated GIFs are copied as they are. The grid copy is
    // always a small WebP (the app derives its name from the large one's).
    const gif = /\.gif$/i.test(file);
    const asIs = gif || (/\.(jpe?g|webp)$/i.test(file) && w && h && Math.max(w, h) <= LARGE.edge);
    const name = asIs ? file : file.replace(/\.\w+$/, '') + '.webp';
    const big = path.join(outDir, name), small = path.join(outDir, 't', gif ? file : file.replace(/\.\w+$/, '') + '.webp');
    keep.add(big); keep.add(small);
    jobs.push(async () => {
      const src = path.join(dir, file);
      const copy = async (d) => { if (!(await exists(d))) { await fsp.mkdir(path.dirname(d), { recursive: true }); await fsp.copyFile(src, d); } };
      if (asIs) await copy(big); else await convert(src, big, LARGE, w, h);
      if (gif) await copy(small); else await convert(src, small, SMALL, w, h);
    });
    return name;
  };
  const images = s.images.filter((i) => i.kind !== 'screenshot').map((i) => ({ id: i.id, file: item(i.file, i.w || 0, i.h || 0), w: i.w, h: i.h, alt: i.alt || '', postUrl: i.postUrl || '', batchId: i.batchId }));
  return {
    id: s.id, name: s.name, handle: s.handle, platform: s.platform, bio: s.bio, links: s.links, keys: s.keys, createdAt: s.createdAt,
    avatar: s.avatar ? item(s.avatar, 0, 0) : '', cover: s.cover || '', queue: [], keep: [],
    featured: (s.featured || []).filter((f) => images.some((i) => i.id === f)),
    order: (s.order || []).filter((f) => images.some((i) => i.id === f)),
    batches: s.batches.map((b) => ({ id: b.id, pageUrl: b.pageUrl, capturedAt: b.capturedAt })).filter((b) => images.some((i) => i.batchId === b.id)),
    images,
    research: s.research?.result ? { status: 'done', result: s.research.result } : null,
  };
});

// Resize, a few at a time.
let done = 0, failed = 0;
const total = jobs.length;
await Promise.all(Array.from({ length: JOBS }, async () => {
  for (let job; (job = jobs.shift());) {
    try { await job(); } catch (e) { failed++; console.warn('  skipped one image:', e.message); }
    if (++done % 500 === 0) console.log(`Checked ${done} of ${total} images`);
  }
}));

// Drop copies of anything no longer published.
async function prune(dir) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { await prune(p); if (!(await fsp.readdir(p)).length) await fsp.rmdir(p); }
    else if (!keep.has(p)) await fsp.rm(p);
  }
}
await prune(path.join(OUT, 'img'));

// The page itself: the archive's own files, switched to read-only.
async function writeSite(dir, imgBase) {
  await fsp.mkdir(dir, { recursive: true });
  for (const f of ['style.css', 'app.js']) await fsp.copyFile(path.join(ROOT, 'public', f), path.join(dir, f));
  const html = (await fsp.readFile(path.join(ROOT, 'public', 'index.html'), 'utf8'))
    .replace('<script type="module" src="/app.js">', `<script>window.GFE_STATIC = ${JSON.stringify({ img: imgBase })};</script>\n<script type="module" src="app.js">`)
    .replace('href="/style.css"', 'href="style.css"');
  await fsp.writeFile(path.join(dir, 'index.html'), html);
  await fsp.writeFile(path.join(dir, 'data.json'), JSON.stringify({ sources: published }));
}
await writeSite(OUT, 'img');

// Vercel Blob: send what is not there yet, take away what is no longer published.
if (TOKEN) {
  const { put, list, del } = await import('@vercel/blob');
  const rel = (p) => path.relative(OUT, p).split(path.sep).join('/'); // img/<source>/<file>
  const want = new Map([...keep].map((p) => [rel(p), p]));
  const there = new Map();
  for (let cursor; ;) {
    const page = await list({ prefix: 'img/', cursor, limit: 1000, token: TOKEN });
    for (const b of page.blobs) there.set(b.pathname, b.url);
    if (!page.hasMore) break;
    cursor = page.cursor;
  }
  const missing = [...want].filter(([name, file]) => !there.has(name) && fs.existsSync(file));
  const toSend = missing.length;
  console.log(`Uploading ${toSend} new file${toSend === 1 ? '' : 's'} (${there.size} already there)`);
  const types = { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif' };
  let sent = 0, base = '';
  for (const url of there.values()) { base = url.slice(0, url.indexOf('/img/')) + '/img'; break; }
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let next; (next = missing.shift());) {
      const [name, file] = next;
      for (let attempt = 1; ; attempt++) {
        try {
          const r = await put(name, await fsp.readFile(file), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: types[name.split('.').pop().toLowerCase()], cacheControlMaxAge: 31536000, token: TOKEN });
          if (!base) base = r.url.slice(0, r.url.indexOf('/img/')) + '/img';
          break;
        } catch (e) {
          if (attempt >= 4) { failed++; console.warn('  could not upload', name, String(e.message).slice(0, 120)); break; }
          await new Promise((r) => setTimeout(r, 1500 * attempt));
        }
      }
      if (++sent % 50 === 0) console.log(`Uploaded ${sent} of ${toSend}`);
    }
  }));
  const gone = [...there].filter(([name]) => !want.has(name)).map(([, url]) => url);
  for (let i = 0; i < gone.length; i += 500) await del(gone.slice(i, i + 500), { token: TOKEN });
  if (gone.length) console.log(`Removed ${gone.length} file${gone.length === 1 ? '' : 's'} no longer published`);
  if (!base && want.size) { console.error('Nothing reached Vercel Blob, so site/ was left as it was.'); process.exit(1); }
  await writeSite(SITE, base || 'img');
  console.log('Site files written');
} else {
  console.log('No BLOB_READ_WRITE_TOKEN found, so nothing was uploaded and site/ was left as it was. dist/ has the local copy.');
}

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
console.log(`Published ${published.length} source${published.length === 1 ? '' : 's'}, ${published.reduce((n, s) => n + s.images.length, 0)} images, ${(size(OUT) / 1e6).toFixed(0)} MB in ${path.relative(process.cwd(), OUT) || OUT}${failed ? ` (${failed} images skipped)` : ''}`);
