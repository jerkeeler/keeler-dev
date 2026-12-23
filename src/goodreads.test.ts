import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getRecentBooks, parseBooks } from './goodreads.ts';

const covers = 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books';
const widget = [
  String.raw`var widget_code = '<div class=\"gr_grid_container\">\n`,
  String.raw`<a href=\"https://www.goodreads.com/review/show/123\">`,
  String.raw`<img alt=\"Carl\'s Doomsday Scenario\" src=\"${covers}/1608612407l/56377548._SY75_.jpg\" /><\/a>\n`,
  String.raw`<img alt=\"A &amp; B\" src=\"${covers}/123l/456._SX98_.jpg\" /><\/div>'`,
  '\ndocument.write(widget_code)',
].join('');

test('reads the escaped grid in shelf order and links to public books instead of reviews', () => {
  assert.deepEqual(parseBooks(widget), [
    {
      title: "Carl's Doomsday Scenario",
      cover: 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1608612407l/56377548._SX300_.jpg',
      url: 'https://www.goodreads.com/book/show/56377548',
    },
    {
      title: 'A & B',
      cover: 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/123l/456._SX300_.jpg',
      url: 'https://www.goodreads.com/book/show/456',
    },
  ]);
});

test('limits the shelf to three books even if the widget returns more', () => {
  const extra = String.raw`<img alt=\"Another\" src=\"${covers}/123l/789._SY75_.jpg\" />`;
  const books = parseBooks(widget.replace('<\\/div>', extra.repeat(2) + '<\\/div>'));
  assert.equal(books.length, 3);
  assert.equal(books[2].title, 'Another');
});

test('ignores unexpected images and missing titles', () => {
  const invalid = widget.replace('i.gr-assets.com', 'example.org').replace('A &amp; B', '');
  assert.deepEqual(parseBooks(invalid), []);
});

test('requests three finished books with the newest additions first', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(widget));
  const books = await getRecentBooks();
  assert.equal(books.length, 2);
  const [url, options] = request.mock.calls[0].arguments;
  assert.ok(url instanceof URL);
  assert.equal(url.pathname, '/review/grid_widget/185271518');
  assert.equal(url.searchParams.get('shelf'), 'read');
  assert.equal(url.searchParams.get('sort'), 'date_added');
  assert.equal(url.searchParams.get('order'), 'd');
  assert.equal(url.searchParams.get('num_books'), '3');
  assert.ok(url.searchParams.get('widget_id'));
  assert.ok(options?.signal instanceof AbortSignal);
});

test('lets the page fall back to the shelf on HTTP, markup, and network failures', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  assert.deepEqual(await getRecentBooks(), []);
  request.mock.mockImplementation(async () => new Response('<html>Sign in</html>'));
  assert.deepEqual(await getRecentBooks(), []);
  request.mock.mockImplementation(async () => {
    throw new Error('Sensitive upstream error');
  });
  assert.deepEqual(await getRecentBooks(), []);
  assert.equal(warn.mock.callCount(), 3);
  for (const call of warn.mock.calls) {
    assert.deepEqual(call.arguments, ['Could not load recent books from Goodreads. Linking to the shelf instead.']);
  }
});
