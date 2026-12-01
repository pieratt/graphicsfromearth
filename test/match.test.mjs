import test from 'node:test';
import assert from 'node:assert/strict';
import { keyFor, resolveSource } from '../lib/match.mjs';

test('keyFor: platform profiles, posts and independent sites', () => {
  assert.equal(keyFor('https://www.instagram.com/postmillitant/'), 'instagram.com/postmillitant');
  assert.equal(keyFor('https://www.instagram.com/PostMillitant/?hl=en'), 'instagram.com/postmillitant');
  assert.equal(keyFor('https://www.instagram.com/p/Cabc123/'), null);
  assert.equal(keyFor('https://twitter.com/someone'), 'x.com/someone');
  assert.equal(keyFor('https://www.tiktok.com/@someone'), 'tiktok.com/someone');
  assert.equal(keyFor('https://bsky.app/profile/someone.bsky.social'), 'bsky.app/profile/someone.bsky.social');
  assert.equal(keyFor('https://www.artist-site.com/work/series-2'), 'artist-site.com');
  assert.equal(keyFor('chrome://extensions'), null);
  assert.equal(keyFor('not a url'), null);
});

const artist = { id: 'a', keys: ['instagram.com/postmillitant', 'artist-site.com'] };
const other = { id: 'b', keys: ['instagram.com/someoneelse'] };
const sources = [artist, other];

test('a page already tied to a source goes back to it', () => {
  assert.equal(resolveSource(sources, { pageKey: 'artist-site.com' }), artist);
  assert.equal(resolveSource(sources, { pageKey: 'instagram.com/someoneelse', hintSourceId: 'a' }), other);
});

test('a click-through from a source files into that source', () => {
  assert.equal(resolveSource(sources, { pageKey: 'gallery-showing-them.com', hintSourceId: 'a' }), artist);
  assert.equal(resolveSource(sources, { pageKey: 'behance.net/postmillitant', hintSourceId: 'a' }), artist);
  assert.equal(resolveSource(sources, { pageKey: null, hintSourceId: 'a' }), artist);
});

test('a different profile on the same platform is a new source, even from the same tab', () => {
  assert.equal(resolveSource(sources, { pageKey: 'instagram.com/brandnew', hintSourceId: 'a' }), null);
});

test('a site that links to exactly one known profile joins it; ambiguous links do not', () => {
  assert.equal(resolveSource(sources, { pageKey: 'new-portfolio.com', linkKeys: ['instagram.com/postmillitant'] }), artist);
  assert.equal(resolveSource(sources, { pageKey: 'blog.com', linkKeys: ['instagram.com/postmillitant', 'instagram.com/someoneelse'] }), null);
  assert.equal(resolveSource(sources, { pageKey: 'unrelated.com' }), null);
});
