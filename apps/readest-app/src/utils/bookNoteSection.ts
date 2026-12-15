import * as CFI from 'foliate-js/epubcfi.js';
import { Book, BookNote } from '@/types/book';
import { TOCItem } from '@/libs/document';
import { readNoteFields } from './vaultFrontMatter';

/**
 * Keeps two sections at the end of a book's own note (for example the note the
 * Google Books plugin made in the vault's Books folder):
 *
 *   ## Contents            the book's table of contents, read from the file
 *   ## Readest Highlights  highlights and notes, grouped by chapter
 *
 * Everything above those headings is the user's and is never changed. The
 * sections are plain Markdown (no block ids or app links) so they read well
 * wherever the note is copied, such as Capacities.
 */

export const CONTENTS_HEADING = '## Contents';
export const HIGHLIGHTS_HEADING = '## Readest Highlights';

const MAX_TOC_DEPTH = 3;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

export const buildTocMarkdown = (toc: TOCItem[], depth = 0): string[] => {
  const out: string[] = [];
  for (const item of toc) {
    const label = clean(item.label || '');
    if (label) out.push(`${'  '.repeat(depth)}- ${label}`);
    if (item.subitems?.length && depth + 1 < MAX_TOC_DEPTH) {
      out.push(...buildTocMarkdown(item.subitems, label ? depth + 1 : depth));
    }
  }
  return out;
};

export type ChapterFinder = (cfi: string) => TOCItem | null | undefined;
/** The citation line for a highlight, e.g. "(Kahneman, 2011, p. 41)". */
export type CitationFor = (note: BookNote) => string | undefined;

export const buildHighlightsMarkdown = (
  booknotes: BookNote[],
  findChapter: ChapterFinder,
  cite?: CitationFor,
): string[] => {
  const notes = booknotes.filter(
    (n) => !n.deletedAt && n.type === 'annotation' && (n.text?.trim() || n.note?.trim()),
  );
  const groups = new Map<string, { id: number; label: string; notes: BookNote[] }>();
  for (const note of notes) {
    let item: TOCItem | null | undefined;
    try {
      item = findChapter(note.cfi);
    } catch {
      item = undefined;
    }
    const key = item?.href || '';
    if (!groups.has(key))
      groups.set(key, { id: item?.id ?? 0, label: item?.label || '', notes: [] });
    groups.get(key)!.notes.push(note);
  }
  const ordered = [...groups.values()].sort((a, b) => a.id - b.id);
  const lines: string[] = [];
  for (const g of ordered) {
    g.notes.sort((a, b) => {
      try {
        return CFI.compare(a.cfi, b.cfi);
      } catch {
        return a.createdAt - b.createdAt;
      }
    });
    if (ordered.length > 1 || g.label) lines.push('', `### ${clean(g.label) || 'Highlights'}`);
    for (const note of g.notes) {
      lines.push('');
      if (note.text?.trim()) {
        lines.push(
          ...note.text
            .trim()
            .split(/\r?\n/)
            .map((l) => `> ${l}`),
        );
        const citation = cite?.(note);
        if (citation) lines.push(`> — ${citation}`);
        else if (note.page) lines.push(`> — p. ${note.page}`);
      }
      if (note.note?.trim()) lines.push('', note.note.trim());
    }
  }
  return lines;
};

/** The managed sections, or '' when there is nothing to write. */
export const buildManagedSection = (
  booknotes: BookNote[],
  toc: TOCItem[],
  findChapter: ChapterFinder = () => undefined,
  cite?: CitationFor,
): string => {
  const parts: string[] = [];
  const tocLines = buildTocMarkdown(toc);
  if (tocLines.length) parts.push(CONTENTS_HEADING, '', ...tocLines);
  const hl = buildHighlightsMarkdown(booknotes, findChapter, cite);
  if (hl.length) {
    if (parts.length) parts.push('');
    parts.push(HIGHLIGHTS_HEADING, ...hl);
  }
  return parts.join('\n');
};

const isManagedHeading = (line: string) => {
  const t = line.trim();
  return t === CONTENTS_HEADING || t === HIGHLIGHTS_HEADING;
};

/**
 * Put `section` at the end of `content`, replacing the old managed sections.
 * They run from the first managed heading to the end of the note, so anything
 * the user writes must go above them.
 */
export const replaceManagedSection = (content: string, section: string): string => {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  // Skip front matter so a heading-like line inside it is never matched.
  let start = 0;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) start = end + 1;
  }
  let at = -1;
  for (let i = start; i < lines.length; i++) {
    if (isManagedHeading(lines[i]!)) {
      at = i;
      break;
    }
  }
  const keep = (at === -1 ? lines : lines.slice(0, at)).join('\n').replace(/\s+$/, '');
  const out = section ? `${keep}\n\n${section}\n` : `${keep}\n`;
  return out.replace(/\n/g, eol);
};

// ------------------------------------------------------------------ matching

const normTitle = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Every ISBN-like number in a string, as bare digits (ISBN-10 also as ISBN-13). */
export const isbnsIn = (s: string | undefined | null): string[] => {
  if (!s) return [];
  const out = new Set<string>();
  for (const m of s.matchAll(/(?:97[89][-\s]?)?(?:\d[-\s]?){9}[\dXx]/g)) {
    const d = m[0].replace(/[^0-9Xx]/g, '').toUpperCase();
    if (d.length === 13) out.add(d);
    if (d.length === 10) {
      out.add(d);
      const core = `978${d.slice(0, 9)}`;
      let sum = 0;
      for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 ? 3 : 1);
      out.add(core + String((10 - (sum % 10)) % 10));
    }
  }
  return [...out];
};

export interface NoteIndexEntry {
  path: string;
  title: string;
  isbns: string[];
  /** The book hash in the note's `readest:` field: an exact link. */
  readest: string;
  authors: string[];
}

/** Read the title, ISBNs and link from a note's front matter (title falls back to the file name). */
export const indexEntryFor = (path: string, content: string): NoteIndexEntry => {
  const { props, readest } = readNoteFields(content);
  const base = path.split(/[\\/]/).pop()!.replace(/\.md$/i, '');
  return {
    path,
    title: props.title || base,
    isbns: isbnsIn(props.isbn),
    readest,
    authors: props.authors,
  };
};

export const bookIsbns = (book: Book): string[] => {
  const md = book.metadata;
  const alt = md?.altIdentifier;
  const altStr =
    typeof alt === 'string'
      ? alt
      : Array.isArray(alt)
        ? alt.join(' ')
        : alt && typeof alt === 'object'
          ? JSON.stringify(alt)
          : '';
  return [...new Set([...isbnsIn(md?.isbn), ...isbnsIn(md?.identifier), ...isbnsIn(altStr)])];
};

/**
 * Pick the note for a book: same ISBN first, then the same title, then a title
 * that differs only by a subtitle. Returns undefined when it is ambiguous, so a
 * wrong note is never written to.
 */
export const matchBookNote = (book: Book, index: NoteIndexEntry[]): NoteIndexEntry | undefined => {
  const linked = index.filter((e) => e.readest && e.readest === book.hash);
  if (linked.length === 1) return linked[0];
  const isbns = new Set(bookIsbns(book));
  if (isbns.size) {
    const hits = index.filter((e) => e.isbns.some((i) => isbns.has(i)));
    if (hits.length === 1) return hits[0];
  }
  const titles = [book.title, book.sourceTitle]
    .filter((t): t is string => !!t)
    .map(normTitle)
    .filter(Boolean);
  if (!titles.length) return undefined;
  const exact = index.filter((e) => titles.includes(normTitle(e.title)));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;
  // "Title: Subtitle" on one side only
  const prefixed = index.filter((e) => {
    const n = normTitle(e.title);
    return titles.some(
      (t) => n.length > 3 && t.length > 3 && (n.startsWith(`${t} `) || t.startsWith(`${n} `)),
    );
  });
  return prefixed.length === 1 ? prefixed[0] : undefined;
};

const words = (s: string) =>
  new Set(
    normTitle(s)
      .split(' ')
      .filter((w) => w.length > 1),
  );

/**
 * Notes that may be this book, best first, for the user to choose from: title
 * word overlap, plus author and ISBN agreement.
 */
export const rankBookNotes = (
  query: { title: string; authors?: string[]; isbn?: string },
  index: NoteIndexEntry[],
  limit = 8,
): NoteIndexEntry[] => {
  const q = words(query.title);
  const qAuthors = (query.authors ?? []).map((a) => normTitle(a).split(' ').pop() ?? '');
  const qIsbns = new Set(isbnsIn(query.isbn));
  const scored = index.map((e) => {
    const t = words(e.title);
    let common = 0;
    for (const w of q) if (t.has(w)) common++;
    let score = q.size && t.size ? common / Math.max(q.size, t.size) : 0;
    if (normTitle(e.title) === normTitle(query.title)) score += 1;
    if (e.isbns.some((i) => qIsbns.has(i))) score += 2;
    if (qAuthors.some((a) => a && e.authors.some((ea) => normTitle(ea).includes(a)))) score += 0.5;
    return { e, score };
  });
  return scored
    .filter((x) => x.score >= 0.34)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.e);
};
