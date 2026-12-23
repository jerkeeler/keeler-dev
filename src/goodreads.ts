import { fromHtml } from 'hast-util-from-html';
import { visit } from 'unist-util-visit';

const bookLimit = 4;
const userId = '185271518';
const shelfQuery = 'shelf=read&sort=date_added&order=d';
const coverBase = 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/';
export const readShelf = `https://www.goodreads.com/review/list/${userId}?${shelfQuery}`;

type Book = {
  title: string;
  cover: string;
  url: string;
};

export function parseBooks(widget: string): Book[] {
  // Decode the widget's HTML string without executing third-party JavaScript.
  const markup = widget.match(/var widget_code = '(.*)'/)?.[1];
  if (!markup) return [];

  const html = JSON.parse(`"${markup.replaceAll("\\'", "'")}"`);
  const books: Book[] = [];
  visit(fromHtml(html, { fragment: true }), 'element', ({ tagName, properties }) => {
    if (tagName !== 'img') return;
    const { alt, src } = properties;
    if (typeof alt !== 'string' || !alt.trim() || typeof src !== 'string') return;

    // Widget links point to reviews. The cover filename contains the public book ID.
    if (!src.startsWith(coverBase)) return;
    const bookId = src.match(/\/(\d+)(?:\._S[XY]\d+_)?\.jpg$/)?.[1];
    if (!bookId) return;
    books.push({
      title: alt,
      cover: src.replace(/\._S[XY]\d+_/, '._SX300_'),
      url: `https://www.goodreads.com/book/show/${bookId}`,
    });
  });
  return books.slice(0, bookLimit);
}

export async function getRecentBooks(): Promise<Book[]> {
  const url = new URL(`https://www.goodreads.com/review/grid_widget/${userId}?${shelfQuery}`);
  url.searchParams.set('num_books', String(bookLimit));
  // Goodreads caches the shelf by widget ID.
  url.searchParams.set('widget_id', String(Date.now()));

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const books = parseBooks(await response.text());
    if (!books.length) throw new Error('No book covers found');
    return books;
  } catch {
    console.warn('Could not load recent books from Goodreads. Linking to the shelf instead.');
    return [];
  }
}
