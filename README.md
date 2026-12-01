# Magpie

See something, love it, keep it. A Chrome button that collects the full-size images and bio from the page you're on into a local archive, grouped by artist.

## Run it

```bash
npm start
```

The archive is at http://localhost:4747. Everything is stored in `data/` (images plus `db.json`); nothing leaves your machine except the optional background research.

## Install the button (once)

1. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension/` folder.
3. Pin Magpie to the toolbar. Shortcut: `Alt+Shift+M`.

## Use it

- On a page you love, click the button. The images are saved and the archive window opens on that source.
- Click the button on an empty tab (or right-click it and choose "Open the Magpie archive") to open the archive without collecting anything.
- Click it again on the same page later and only new images are added.
- Follow a link from a source in the archive (their bio link, their site) and click the button there: the new batch is filed under the same source. Tabs opened from that tab carry the association along.
- A different profile on the same platform always becomes a new source.
- If grouping guesses wrong: **Not the same source** on a batch splits it out, **Merge into…** combines two sources.
- **Dig deeper** asks Claude to research the person (public, professional information only) and adds any accounts it confirms to the source. It runs the `claude` command line tool, which must be installed and signed in.
- Images from the same post share one tile, labelled with how many there are. Click it to open them as a carousel (arrow keys to move, Esc to close); the same tools are there on hover.
- Hover an image and click **+** to add it to that source’s queue (up to 20). The dock at the bottom shows the queue: drag to reorder, **Copy N images** puts them all on the clipboard at once, and one ⌘V in the post composer attaches them. macOS only.
- Hover an image for **Copy** (paste straight into a post), **Save**, and a link back to the original post.

### Portfolio sites

On any site that isn't a shared platform, one click also reads the site's own pages linked from the page you're on (up to 60) and takes their full-size images, without opening them. Images are grouped by the page they belong to. Each click brings back at most 400 new images; click again to carry on. Right-click the button and choose "Collect only this page" to skip the link-following.

### Extract

Every link in the archive has an **Extract** button. It opens the link in a window of its own, collects it into the source you're looking at exactly as a click on the button would, then closes the window. Progress shows at the top of the archive.

## How grouping works

See `lib/match.mjs`. Each source keeps identity keys: `instagram.com/handle` on shared platforms, the bare hostname for independent sites. A capture joins a source when its page matches a key, when its tab was reached from that source, or when the page links to exactly one known profile.

## Notes

- Instagram: Magpie reads the post data Instagram's own page loads. On a profile, a click scrolls the page to load up to 120 more posts, then collects every image of every loaded post, including all carousel slides at full size. Click again to go 120 posts deeper; it stops at the end of the profile. With a single post open, it collects just that post. Videos are skipped.
- After installing or updating the extension, reload any open Instagram tabs once. Instagram changes its pages often, so this is the part most likely to need upkeep.
- `npm test` runs the grouping tests.

## The public site

graphicsfromearth.com is a read-only copy of this archive, served by Vercel from the `site` folder.

1. On a source, scroll to its bio and press **Make public**. Only sources marked this way are published.
2. Run `npm run publish`. It makes web copies of those sources' images (JPEGs and WebPs up to 2400px are used as they are; PNGs and anything larger become WebP), uploads the new ones to Vercel Blob, removes ones no longer published, and rewrites `site/`.
3. Commit and push `site/`. Vercel puts it live.

Uploading needs the Blob store's token in a file named `.env` beside `package.json` (it is never committed):

```
BLOB_READ_WRITE_TOKEN=...
```

It also needs `cwebp` (`brew install webp`). Without a token, `npm run publish` only builds `dist/`, a complete local copy you can open with any static file server.
