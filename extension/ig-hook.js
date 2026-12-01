// Runs inside instagram.com pages from the moment they start loading. It makes no requests of
// its own: it only keeps a copy of the post and profile data Instagram's page already receives,
// so that a click on the Magpie button can collect every image of every post you've loaded
// (all slides of a carousel, at full size) instead of the one cropped thumbnail in the grid.
(() => {
  if (window.__magpie) return;
  const store = (window.__magpie = { posts: new Map(), users: new Map(), ended: new Set() });

  const largest = (media) => {
    const c = media?.image_versions2?.candidates;
    return c?.length ? c.reduce((a, b) => ((b.width || 0) > (a.width || 0) ? b : a)) : null;
  };

  function imagesOf(post) {
    const slides = post.carousel_media?.length ? post.carousel_media : [post];
    const out = [];
    for (const s of slides) {
      if (s.media_type === 2 || s.video_versions?.length) continue; // video
      const best = largest(s);
      if (best?.url) out.push({ url: best.url, w: best.width || 0, h: best.height || 0, alt: s.accessibility_caption || '' });
    }
    return out;
  }

  function walk(v, depth) {
    if (!v || typeof v !== 'object' || depth > 16) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }

    // A post: has a shortcode, an owner and media, and is not itself a slide of another post.
    if (typeof v.code === 'string' && v.user?.username && (v.image_versions2 || v.carousel_media) && !v.carousel_parent_id) {
      const images = imagesOf(v);
      const prev = store.posts.get(v.code);
      if (!prev || images.length > prev.images.length) {
        store.posts.set(v.code, { code: v.code, username: String(v.user.username).toLowerCase(), images, caption: v.caption?.text || '', takenAt: v.taken_at || 0 });
      }
      return;
    }
    // The last page of someone's posts: nothing further to load for them.
    if (Array.isArray(v.edges) && v.page_info?.has_next_page === false) {
      const owner = v.edges[0]?.node?.user?.username;
      if (owner) store.ended.add(String(owner).toLowerCase());
    }
    // A full profile (as opposed to the small user stubs attached to posts).
    if (typeof v.username === 'string' && typeof v.biography === 'string') {
      const key = v.username.toLowerCase();
      store.users.set(key, {
        ...(store.users.get(key) || {}),
        username: v.username,
        name: v.full_name || '',
        bio: v.biography,
        category: v.category_name || '',
        links: [v.external_url, ...(Array.isArray(v.bio_links) ? v.bio_links.map((l) => l?.url) : [])].filter((u) => typeof u === 'string' && u),
        avatar: v.hd_profile_pic_url_info?.url || v.profile_pic_url_hd || v.profile_pic_url || '',
      });
    }
    for (const k in v) walk(v[k], depth + 1);
  }

  function ingest(text) {
    if (typeof text !== 'string' || text.length < 80) return;
    if (!text.includes('image_versions2') && !text.includes('"biography"')) return;
    // Responses are one JSON document, or several separated by newlines when streamed.
    for (const part of text.replace(/^for \(;;\);/, '').split('\n')) {
      if (part.length < 2) continue;
      try { walk(JSON.parse(part), 0); } catch {}
    }
  }

  const X = XMLHttpRequest.prototype;
  const send = X.send;
  X.send = function (...args) {
    this.addEventListener('load', () => {
      try { if (this.responseType === '' || this.responseType === 'text') ingest(this.responseText); } catch {}
    });
    return send.apply(this, args);
  };

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      if ((res.headers.get('content-type') || '').includes('json')) res.clone().text().then(ingest).catch(() => {});
    } catch {}
    return res;
  };
})();
