/**
 * Places to fill a book's properties from when it has none: Google Books
 * (the same free search the Obsidian Book Search plugin uses) and the book
 * file itself (a PDF's Info fields and the text on its first page).
 */
import { Book } from '@/types/book';
import { BookDoc } from '@/libs/document';
import {
  CitationProps,
  TextLine,
  emptyProps,
  guessFromFirstPage,
  isJunkAuthor,
  splitAuthors,
  titleFromFileName,
} from '@/utils/bookCitation';

interface GoogleVolume {
  volumeInfo?: {
    title?: string;
    subtitle?: string;
    authors?: string[];
    publisher?: string;
    publishedDate?: string;
    industryIdentifiers?: { type: string; identifier: string }[];
  };
}

/** Search Google Books by ISBN, or by title (and first author). */
export const searchGoogleBooks = async (q: {
  title: string;
  authors?: string[];
  isbn?: string;
}): Promise<CitationProps[]> => {
  const isbn = q.isbn?.split(/[,\s]+/).find((x) => /\d{9}/.test(x.replace(/-/g, '')));
  const terms = isbn
    ? `isbn:${isbn.replace(/-/g, '')}`
    : [`intitle:${q.title}`, q.authors?.[0] ? `inauthor:${q.authors[0]}` : '']
        .filter(Boolean)
        .join(' ');
  const url = `https://www.googleapis.com/books/v1/volumes?maxResults=10&printType=books&q=${encodeURIComponent(terms)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Google Books: ${res.status}`);
  const data = (await res.json()) as { items?: GoogleVolume[] };
  return (data.items ?? [])
    .map(({ volumeInfo: v }) => {
      if (!v?.title) return null;
      const ids = v.industryIdentifiers ?? [];
      const isbn13 = ids.find((i) => i.type === 'ISBN_13')?.identifier;
      const isbn10 = ids.find((i) => i.type === 'ISBN_10')?.identifier;
      return {
        ...emptyProps(),
        type: 'book',
        title: v.title,
        subtitle: v.subtitle ?? '',
        authors: v.authors ?? [],
        publisher: v.publisher ?? '',
        date: v.publishedDate ?? '',
        isbn: [isbn10, isbn13].filter(Boolean).join(','),
      } as CitationProps;
    })
    .filter((p): p is CitationProps => !!p);
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const num = (re: RegExp, s: string) => Number.parseFloat(re.exec(s)?.[1] ?? '') || 0;

/** The first page's text as lines with their font size, from pdf.js's text layer. */
const firstPageLines = async (bookDoc: BookDoc): Promise<TextLine[]> => {
  const doc = await bookDoc.sections[0]?.createDocument();
  const spans = Array.from(doc?.querySelectorAll('.textLayer span') ?? []);
  const lines: TextLine[] = [];
  for (const span of spans) {
    const text = span.textContent ?? '';
    if (!text.trim()) continue;
    const style = span.getAttribute('style') ?? '';
    const size =
      num(/--font-height:\s*([\d.]+)px/, style) || num(/font-size:[^;]*?([\d.]+)px/, style) || 1;
    const top = num(/top:\s*([\d.]+)/, style);
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.top - top) < 0.6) {
      last.text += /\s$/.test(last.text) || /^\s/.test(text) ? text : ` ${text}`;
      last.size = Math.max(last.size, size);
    } else {
      lines.push({ text, size, top });
    }
  }
  return lines;
};

/**
 * Best guess from the file: a PDF's own Title/Author fields when they look
 * real, else its first page, else the file name. Fields that can't be found
 * stay empty.
 */
export const guessFromFile = async (
  book: Book,
  bookDoc: BookDoc | null | undefined,
): Promise<Partial<CitationProps>> => {
  const out: Partial<CitationProps> = {};
  const md = bookDoc?.metadata;
  const fileTitle = typeof md?.title === 'string' ? md.title.trim() : '';
  const fileAuthors = typeof md?.author === 'string' ? splitAuthors(md.author) : [];
  const fileName = book.originalFilename || book.sourceTitle || book.title;
  const nameTitle = titleFromFileName(fileName ?? '');
  const junkTitle =
    !fileTitle ||
    /^(untitled|microsoft word|document\d*|slide \d+|\d+)/i.test(fileTitle) ||
    /\.(docx?|pptx?|pdf|indd|tex)$/i.test(fileTitle);

  if (!junkTitle) out.title = fileTitle;
  if (fileAuthors.length && !fileAuthors.every(isJunkAuthor)) out.authors = fileAuthors;

  if (bookDoc && book.format === 'PDF') {
    try {
      const lines = await firstPageLines(bookDoc);
      const g = guessFromFirstPage(lines);
      // The Info title is often stale or cut short ("Author Guidelines for 8"):
      // keep it only if the first page shows it, else use the page's title.
      const pageText = norm(lines.map((l) => l.text).join(' '));
      if (g.title && (!out.title || !pageText.includes(norm(out.title)))) out.title = g.title;
      if (!out.authors?.length && g.authors?.length) out.authors = g.authors;
      if (g.date) out.date = g.date;
    } catch {
      /* no text layer (a scan): fall through to the file name */
    }
  }
  if (!out.title && nameTitle) out.title = nameTitle;
  if (typeof md?.published === 'string' && !out.date) out.date = md.published;
  return out;
};
