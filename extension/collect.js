// Runs inside the page when the Magpie button is clicked. Must be fully self-contained:
// Chrome serialises this one function and injects it.
//
// With opts.html it reads that page instead of the one on screen: the button fetches the pages a
// site links to and hands each one over, so a whole portfolio is collected from one click.
export async function collectPage(opts) {
  const live = !opts?.html;
  const doc = live ? document : new DOMParser().parseFromString(opts.html, 'text/html');
  const base = live ? location.href : opts.url;
  const abs = (u) => { try { return new URL(u, base).href; } catch { return ''; } };
  const meta = (sel) => doc.querySelector(sel)?.content?.trim() || '';
  const bare = (h) => h.replace(/^www\./, '');
  const pageOf = (u) => { try { const x = new URL(u, base); return bare(x.hostname) + x.pathname.replace(/\/$/, ''); } catch { return ''; } };
  const here = pageOf(base);
  const images = [];
  const seen = new Set();
  const add = (img) => {
    if (!img.url || !/^https?:/.test(img.url)) return;
    let key; try { const x = new URL(img.url); const name = x.pathname.split('/').pop(); key = name.length >= 20 ? name : x.hostname + x.pathname; } catch { key = img.url; }
    if (seen.has(key)) return;
    seen.add(key);
    images.push(img);
  };

  // Largest candidate from a srcset ("url 640w, url 1080w" or "url 1x, url 2x").
  const bestOf = (srcset) => {
    const all = [];
    for (const part of (srcset || '').split(/,\s+(?=\S)/)) {
      const [u, d] = part.trim().split(/\s+/);
      if (u) all.push({ u, n: parseFloat(d) || 1, isW: /w$/.test(d || '') });
    }
    if (!all.length) return null;
    all.sort((x, y) => x.n - y.n);
    // The largest, except that past 2000 wide the first one over that is plenty for a post.
    return all.find((c) => c.isW && c.n >= 2000) || all[all.length - 1];
  };

  // Sites that serve one picture at any size: ask for a large one rather than the page's thumbnail.
  const upsize = (u) => {
    try {
      const x = new URL(u);
      if (x.hostname === 'cdn.sanity.io') {
        const m = /-(\d+)x\d+\.(\w+)(\/|$)/.exec(x.pathname);
        x.search = `?w=${Math.min(+m?.[1] || 2400, 2400)}&fit=max&q=90${/^(avif|webp)$/.test(m?.[2] || '') ? '&fm=jpg' : ''}`;
      } else if (/squarespace-cdn\.com$/.test(x.hostname)) x.search = '?format=2500w';
      else if (x.hostname === 'freight.cargo.site') x.pathname = x.pathname.replace(/^\/(w|t)\/[^/]+(\/q\/\d+)?\//, '/t/original/');
      return x.href;
    } catch { return u; }
  };
  const junk = /(sprite|favicon|gravatar|emoji|placeholder|spinner|tracking-pixel)/i;

  function domImages(root, { minSide }) {
    for (const el of root.querySelectorAll('img')) {
      const set = bestOf(el.getAttribute('srcset') || el.dataset.srcset || el.closest('picture')?.querySelector('source[srcset]')?.getAttribute('srcset'));
      let url = set?.u || el.dataset.src || el.dataset.original || el.dataset.lazySrc || el.currentSrc || el.getAttribute('src');
      let w = el.naturalWidth, hgt = el.naturalHeight;
      if (!live) {
        // Nothing is laid out or loaded here: go by what the markup says about size.
        const aw = +el.getAttribute('width') || 0, ah = +el.getAttribute('height') || 0;
        if ((aw && aw < 200) || (ah && ah < 200)) continue;
        if (!url || junk.test(url)) continue;
        const dim = /-(\d{3,5})x(\d{3,5})\.\w+(\?|$)/.exec(url);
        w = dim ? +dim[1] : 0; hgt = dim ? +dim[2] : 0;
      }
      if (set?.isW && set.n > w) { hgt = w ? Math.round(hgt * set.n / w) : 0; w = set.n; }
      // A thumbnail linking straight to an image file: take the full-size file.
      const a = el.closest('a[href]');
      const linked = a && /\.(jpe?g|png|webp|avif|gif)(\?|$)/i.test(a.getAttribute('href'));
      if (linked) { url = a.getAttribute('href'); w = hgt = 0; }
      const box = el.getBoundingClientRect();
      const known = w && hgt;
      if (known && (w < minSide || hgt < minSide || w / hgt > 5 || hgt / w > 5)) continue;
      if (live && !known && !linked && Math.max(box.width, box.height) < 150) continue;
      if (/\.svg(\?|$)/i.test(url || '') || (url || '').startsWith('data:')) continue;
      // A picture that links to another page of this site is that page's; the rest are this page's.
      const to = a && !linked ? abs(a.getAttribute('href')) : '';
      const post = (to && pageOf(to) !== here && sameSite(to) ? to : base).split('#')[0];
      add({ url: upsize(abs(url)), w: known ? w : 0, h: known ? hgt : 0, alt: el.alt || '', postUrl: post });
    }
    for (const el of root.querySelectorAll('[style*="background-image"]')) {
      const m = /url\(["']?([^"')]+)["']?\)/.exec(el.style.backgroundImage);
      const box = el.getBoundingClientRect();
      if (m && !m[1].startsWith('data:') && (live ? box.width >= 300 && box.height >= 300 : !junk.test(m[1]))) add({ url: upsize(abs(m[1])), w: 0, h: 0, alt: el.getAttribute('aria-label') || '', postUrl: base.split('#')[0] });
    }
  }

  const page = { url: base, title: doc.title };
  const hostname = bare(new URL(base).hostname);
  const sameSite = (u) => { try { return bare(new URL(u, base).hostname) === hostname; } catch { return false; } };

  // ---------- Instagram ----------
  if (live && hostname === 'instagram.com') {
    const store = window.__magpie; // filled by ig-hook.js from the data Instagram's own page loads
    if (!store) return { page, needsReload: true };

    const segs = location.pathname.split('/').filter(Boolean);
    const reserved = new Set(['p', 'reel', 'reels', 'explore', 'stories', 'direct', 'accounts', 'tv']);
    // Post URLs are /p/CODE/ or /handle/p/CODE/ (also when a post is open over the profile grid).
    const at = segs.findIndex((s) => s === 'p' || s === 'reel');
    const code = at >= 0 ? segs[at + 1] : null;
    const openPost = code ? store.posts.get(code) : null;
    const handle = (segs.length && !reserved.has(segs[0]) ? segs[0].toLowerCase() : '')
      || openPost?.username
      || (/ - ([a-z0-9._]+) on [A-Z]/.exec(meta('meta[name="description"]'))?.[1] || '');
    const profile = { platform: 'Instagram', handle, name: '', bio: '', links: [], avatarUrl: '', trusted: !!handle, identityUrl: handle ? `https://www.instagram.com/${handle}/` : '' };

    const u = store.users.get(handle);
    if (u) {
      profile.name = u.name || handle;
      profile.bio = [u.category, u.bio].filter(Boolean).join('\n');
      profile.avatarUrl = u.avatar;
      profile.links = [...new Set(u.links)].map((url) => ({ url, label: '' }));
    } else {
      // "Name (@handle) • Instagram photos and videos" / '… on Instagram: "the bio text"'
      // Only when those tags are about this person: they go stale as you move around Instagram.
      const title = meta('meta[property="og:title"]'), desc = meta('meta[name="description"]');
      const about = (t) => t.toLowerCase().includes(`(@${handle})`);
      profile.name = (about(title) && /^(.*?)\s*\(@/.exec(title)?.[1]) || handle;
      if (!code && about(desc)) profile.bio = /on Instagram: "([\s\S]*)"$/.exec(desc)?.[1] || '';
      if (!code) {
        const header = document.querySelector('main header');
        profile.avatarUrl = header?.querySelector('img[alt*="profile picture"]')?.src || '';
        // Bio links are wrapped in an Instagram redirect that carries the real address in "u".
        for (const a of header?.querySelectorAll('a[href*="l.instagram.com"]') || []) {
          try { const real = new URL(a.href).searchParams.get('u'); if (real) profile.links.push({ url: real, label: '' }); } catch {}
        }
      }
    }
    // Drop the tracking tags Instagram appends to outbound links.
    profile.links = profile.links.map((l) => {
      try {
        const x = new URL(l.url);
        for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid$|igsh)/.test(k)) x.searchParams.delete(k);
        return { ...l, url: x.href };
      } catch { return l; }
    });

    // One open post: every slide of that post. A profile: every slide of every post loaded so far.
    const posts = code ? (openPost ? [openPost] : []) : [...store.posts.values()].filter((p) => p.username === handle);
    for (const p of posts) {
      const postUrl = `https://www.instagram.com/p/${p.code}/`;
      for (const img of p.images) add({ ...img, postUrl });
    }
    if (!images.length) {
      // Nothing recorded for this view: take what is visible, minus avatars and interface art.
      domImages(document.querySelector(code ? 'article, main' : 'main') || document.body, { minSide: 300 });
      for (let i = images.length - 1; i >= 0; i--) if (/profile picture/i.test(images[i].alt)) images.splice(i, 1);
    }
    return { page, profile, images };
  }

  // ---------- any other site ----------
  const social = /(?:^|\.)(instagram\.com|x\.com|twitter\.com|tiktok\.com|threads\.net|threads\.com|bsky\.app|behance\.net|are\.na|dribbble\.com|vimeo\.com|youtube\.com|linkedin\.com|cara\.app|artstation\.com)$/;
  const links = [];
  for (const a of doc.querySelectorAll('a[href]')) {
    try {
      const u = new URL(a.getAttribute('href'), base);
      if (social.test(u.hostname) && u.pathname.length > 1 && !/\/(share|sharer|intent)\b/.test(u.pathname) && !links.some((l) => l.url === u.origin + u.pathname)) links.push({ url: u.origin + u.pathname, label: '' });
    } catch {}
    if (links.length >= 8) break;
  }
  const profile = {
    platform: '', handle: '', trusted: false, identityUrl: '', avatarUrl: '',
    name: meta('meta[property="og:site_name"]') || doc.title.split(/\s+[|–—·-]\s+/)[0].trim() || hostname,
    bio: meta('meta[name="description"]') || meta('meta[property="og:description"]'),
    links,
  };
  domImages(doc, { minSide: 320 });

  // The site's own pages linked from here, for the button to read as well. Not on shared
  // platforms, where the neighbouring pages belong to other people.
  // Other sites this page points to (a designer's client and project sites, say): `outside`.
  if (social.test(hostname)) return { page, profile, images };
  const pages = [], outside = [];
  {
    const got = new Set([here]);
    for (const a of doc.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href') || '';
      if (/^(#|mailto:|tel:|javascript:)/i.test(href) || a.hasAttribute('download')) continue;
      const u = abs(href).split('#')[0];
      if (!/^https?:/.test(u)) continue;
      const path = new URL(u).pathname;
      if (/\.(pdf|zip|jpe?g|png|gif|webp|avif|svg|mp4|mov|mp3|xml|rss|json)$/i.test(path)) continue;
      if (/\/(login|signin|sign-in|signup|register|cart|checkout|account|privacy|terms|cookies?|legal|search|feed|wp-admin|cdn-cgi)(\/|$)/i.test(path)) continue;
      const k = pageOf(u);
      if (got.has(k)) continue;
      got.add(k);
      if (sameSite(u)) pages.push(u);
      else if (!social.test(new URL(u).hostname) && !/\/(share|sharer|intent)\b/.test(path)) outside.push(u);
    }
  }
  return { page, profile, images, pages, outside };
}

// Runs inside an Instagram profile page, one step at a time: scrolls to the end of what is
// loaded so Instagram's own page fetches its next batch of posts, then reports how many posts
// ig-hook.js has seen. The button calls this repeatedly before collecting.
export async function loadMorePosts() {
  const store = window.__magpie;
  const segs = location.pathname.split('/').filter(Boolean);
  const reserved = new Set(['p', 'reel', 'reels', 'explore', 'stories', 'direct', 'accounts', 'tv']);
  if (!store || segs.length !== 1 || reserved.has(segs[0])) return { skip: true }; // only a profile's main grid
  const handle = segs[0].toLowerCase();
  const count = () => { let n = 0; for (const p of store.posts.values()) if (p.username === handle) n++; return n; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const before = count();
  if (window.__magpieY == null) window.__magpieY = window.scrollY;
  const ended = () => !!store.ended?.has(handle);
  if (ended()) return { before, count: before, grew: false, ended: true };
  window.scrollTo(0, document.documentElement.scrollHeight);
  const t0 = Date.now();
  while (Date.now() - t0 < 5000 && count() === before && !ended()) await sleep(250);
  await sleep(500 + Math.random() * 500); // an unhurried pace, like scrolling by hand
  return { before, count: count(), grew: count() > before, ended: ended() };
}
