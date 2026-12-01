// Deciding whether a newly captured page belongs to a source already in the archive.

// Sites where many people share one hostname, so identity is host + profile path.
const PLATFORMS = new Set([
  'instagram.com', 'x.com', 'tiktok.com', 'threads.net', 'threads.com', 'bsky.app', 'facebook.com',
  'behance.net', 'dribbble.com', 'are.na', 'pinterest.com', 'flickr.com', 'vimeo.com', 'youtube.com',
  'artstation.com', 'deviantart.com', 'cara.app', 'linkedin.com', 'github.com', 'soundcloud.com',
  'linktr.ee', 'beacons.ai', 'bio.site', 'etsy.com', 'patreon.com', 'ko-fi.com', 'tumblr.com', 'medium.com',
]);
// Profile lives one level deeper: linkedin.com/in/name, bsky.app/profile/name, etsy.com/shop/name…
const NESTED = new Set(['in', 'profile', 'shop', 'channel', 'c', 'user', 'people', 'company', 'blog']);
// Paths that are not a person.
const RESERVED = new Set([
  'p', 'reel', 'reels', 'explore', 'stories', 'home', 'i', 'search', 'accounts', 'direct', 'tv', 'watch',
  'hashtag', 'intent', 'share', 'sharer', 'about', 'login', 'signup', 'settings', 'notifications', 'messages',
  'compose', 'tags', 'tag', 'discover', 'feed', 'pin', 'ideas', 'photos', 'gallery', 'results', 'playlist',
]);

/** A stable identity key for a URL: "instagram.com/handle" on platforms, bare hostname elsewhere. */
export function keyFor(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  let host = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
  if (host === 'twitter.com') host = 'x.com';
  if (!PLATFORMS.has(host)) return host;
  const segs = u.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s).toLowerCase());
  if (!segs.length) return null;
  const first = segs[0].replace(/^@/, '');
  if (NESTED.has(first)) return segs[1] ? `${host}/${first}/${segs[1].replace(/^@/, '')}` : null;
  if (RESERVED.has(first)) return null;
  return `${host}/${first}`;
}

/** "instagram.com" for platform keys, null for an independent site. */
export function platformOf(key) {
  return key && key.includes('/') ? key.split('/')[0] : null;
}

/**
 * Pick the existing source a capture belongs to, or null for a new one.
 *   1. The page itself is already known to a source.
 *   2. The tab was reached from a source (the extension's hint), unless the page is clearly a
 *      different person: another profile on a platform where that source already has one.
 *   3. The page links to exactly one known source (an artist's site linking to their Instagram).
 */
export function resolveSource(sources, { pageKey, linkKeys = [], hintSourceId }) {
  if (pageKey) {
    const direct = sources.find((s) => s.keys.includes(pageKey));
    if (direct) return direct;
  }
  const hinted = hintSourceId && sources.find((s) => s.id === hintSourceId);
  if (hinted) {
    const platform = platformOf(pageKey);
    const conflict = platform && hinted.keys.some((k) => platformOf(k) === platform);
    if (!conflict) return hinted;
  }
  const linked = new Set();
  for (const k of linkKeys) for (const s of sources) if (s.keys.includes(k)) linked.add(s);
  if (linked.size === 1) {
    const [only] = linked;
    const platform = platformOf(pageKey);
    if (!(platform && only.keys.some((k) => platformOf(k) === platform))) return only;
  }
  return null;
}
