/**
 * Book "properties" for citing, and APA-style citations built from them.
 *
 * APA with one house rule: a missing date is left out instead of "n.d.".
 *
 *   in text:   (Kahneman, 2011, p. 41)
 *              (Siemens AG, 2023, p. 12)
 *              (*Volume Profile Basics*, p. 12)
 *              (Kahneman, 2011, "The Lazy Controller," para. 12)
 *   reference: Kahneman, D. (2011). *Thinking, fast and slow*. FSG.
 */
import { Book } from '@/types/book';
import { BookMetadata } from '@/libs/document';

export type DocType = 'book' | 'article' | 'manual' | 'other';
export const DOC_TYPES: DocType[] = ['book', 'article', 'manual', 'other'];

/** Where the properties came from: decides the P badge colour. */
export type PropsSource = 'vault' | 'user' | 'online' | 'file' | 'guess';

export interface CitationProps {
  type: DocType;
  title: string;
  subtitle: string;
  authors: string[];
  publisher: string;
  date: string; // as written: "2011", "2011-05-03", "May 2011"
  isbn: string;
}

export const emptyProps = (): CitationProps => ({
  type: 'book',
  title: '',
  subtitle: '',
  authors: [],
  publisher: '',
  date: '',
  isbn: '',
});

/** Fork-only fields carried inside the (synced) book metadata. */
export interface CitationMetadata {
  docType?: DocType;
  citationAuthors?: string[];
  propsSource?: PropsSource;
}

const clean = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

// ------------------------------------------------------------------ authors

/** Placeholder names that PDF producers put in the Author field. */
const JUNK_AUTHOR =
  /^(?:unknown|anonymous|admin(?:istrator)?|user|owner|author|default|guest|test|n\/?a|none|microsoft(?: office)? user|windows user|word|acrobat|adobe.*|pdf.*|scanner|hp|dell|lenovo|pc|unknown author)$/i;

export const isJunkAuthor = (name: string) => {
  const n = clean(name);
  return !n || JUNK_AUTHOR.test(n) || /^[\W\d_]+$/.test(n) || /\.(docx?|pdf|tex|indd)$/i.test(n);
};

/** Split an author field into names. Commas between "Last, First" pairs are kept. */
export const splitAuthors = (value: string | string[] | undefined | null): string[] => {
  if (!value) return [];
  const parts = Array.isArray(value) ? value : value.split(/\s*(?:;|\n|&|\band\b)\s*/i);
  const out: string[] = [];
  for (const p of parts) {
    const s = clean(p);
    if (!s) continue;
    // "A B, C D, E F" (no single-word segments) is a list, "Last, First" is one name
    const segs = s.split(/\s*,\s*/).filter(Boolean);
    const looksLikeList = segs.length > 1 && segs.every((x) => x.includes(' '));
    if (looksLikeList) out.push(...segs);
    else out.push(s);
  }
  return out.filter((a) => !isJunkAuthor(a));
};

const CORPORATE =
  /\b(?:inc|ltd|llc|plc|corp|corporation|co|company|gmbh|ag|sa|bv|nv|pvt|limited|group|institute|university|association|society|foundation|council|committee|board|bank|exchange|agency|department|ministry|office|organi[sz]ation|press|publishing|labs?|technologies|systems|software|services)\b\.?/i;

export const isCorporate = (name: string, type?: DocType) =>
  // a manual's author is the company that wrote it
  CORPORATE.test(name) || type === 'manual';

const PARTICLES = new Set([
  'van',
  'von',
  'de',
  'der',
  'den',
  'da',
  'di',
  'du',
  'la',
  'le',
  'del',
  'dos',
  'bin',
  'al',
]);
const SUFFIX = /^(?:jr|sr|ii|iii|iv|phd|md)\.?$/i;

/** Split a personal name into [surname, given names]. */
export const splitName = (name: string): [string, string] => {
  const n = clean(name);
  if (n.includes(',')) {
    const [last, ...rest] = n.split(',');
    return [clean(last), clean(rest.join(' '))];
  }
  const words = n.split(' ');
  while (words.length > 1 && SUFFIX.test(words[words.length - 1]!)) words.pop();
  if (words.length === 1) return [words[0]!, ''];
  let i = words.length - 1;
  while (i > 1 && PARTICLES.has(words[i - 1]!.toLowerCase())) i--;
  return [words.slice(i).join(' '), words.slice(0, i).join(' ')];
};

const initials = (given: string) =>
  given
    .split(/[\s.]+/)
    .filter(Boolean)
    .map((w) =>
      w
        .split('-')
        .map((p) => `${p[0]!.toUpperCase()}.`)
        .join('-'),
    )
    .join(' ');

const surname = (name: string, type: DocType) =>
  isCorporate(name, type) ? name : splitName(name)[0];

const inTextAuthors = (authors: string[], type: DocType) => {
  if (!authors.length) return '';
  if (authors.length === 1) return surname(authors[0]!, type);
  if (authors.length === 2) return `${surname(authors[0]!, type)} & ${surname(authors[1]!, type)}`;
  return `${surname(authors[0]!, type)} et al.`;
};

const referenceName = (name: string, type: DocType) => {
  if (isCorporate(name, type)) return name;
  const [last, given] = splitName(name);
  return given ? `${last}, ${initials(given)}` : last;
};

const referenceAuthors = (authors: string[], type: DocType) => {
  const names = authors.map((a) => referenceName(a, type));
  if (names.length <= 1) return names[0] ?? '';
  if (names.length <= 20) return `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}`;
  return `${names.slice(0, 19).join(', ')}, . . . ${names[names.length - 1]}`;
};

// ------------------------------------------------------------------ dates

export const yearOf = (date: string | undefined | null): string => {
  const m = /\b(1[5-9]\d\d|20\d\d)\b/.exec(date ?? '');
  return m ? m[1]! : '';
};

// ------------------------------------------------------------------ APA

export interface Locator {
  /** Printed page label or page number. */
  page?: string;
  /** Chapter / section heading, used with para when there is no page. */
  heading?: string;
  para?: number;
}

const fullTitle = (p: CitationProps) =>
  p.subtitle && !p.title.toLowerCase().includes(p.subtitle.toLowerCase())
    ? `${p.title}: ${p.subtitle}`
    : p.title;

const shortHeading = (h: string) => {
  const words = clean(h).split(' ');
  return words.length > 6 ? `${words.slice(0, 5).join(' ')}…` : words.join(' ');
};

const titleForText = (p: CitationProps) => {
  const t = clean(p.title) || 'Untitled';
  return p.type === 'article' ? `"${t}"` : `*${t}*`;
};

export const formatLocator = (loc: Locator | undefined): string => {
  if (!loc) return '';
  if (loc.page) return /[-–]/.test(loc.page) ? `pp. ${loc.page}` : `p. ${loc.page}`;
  const parts: string[] = [];
  if (loc.heading) parts.push(`"${shortHeading(loc.heading)}"`);
  if (loc.para) parts.push(`para. ${loc.para}`);
  // APA puts the comma inside the quotes: "Heading," para. 12
  return parts.length === 2 ? `${parts[0]!.slice(0, -1)}," ${parts[1]}` : parts.join(', ');
};

/** (Author, Year, p. 12) — year and locator left out when unknown. */
export const apaInText = (p: CitationProps, loc?: Locator): string => {
  const who = inTextAuthors(p.authors, p.type) || titleForText(p);
  const parts = [who, yearOf(p.date), formatLocator(loc)].filter(Boolean);
  return `(${parts.join(', ')})`;
};

/** Reference-list entry. */
export const apaReference = (p: CitationProps): string => {
  const out: string[] = [];
  const authors = referenceAuthors(p.authors, p.type);
  const year = yearOf(p.date);
  const title = clean(fullTitle(p)) || 'Untitled';
  const titlePart = p.type === 'article' ? `${title}.` : `*${title}*.`;
  if (authors) {
    out.push(authors.endsWith('.') ? authors : `${authors}.`);
    if (year) out.push(`(${year}).`);
    out.push(titlePart);
  } else {
    out.push(titlePart);
    if (year) out.push(`(${year}).`);
  }
  const corporateAuthor = p.authors.length === 1 && isCorporate(p.authors[0]!, p.type);
  const publisher = clean(p.publisher);
  if (publisher && !(corporateAuthor && publisher.toLowerCase() === p.authors[0]!.toLowerCase())) {
    out.push(publisher.endsWith('.') ? publisher : `${publisher}.`);
  }
  return out.join(' ');
};

// ------------------------------------------------------------- from a book

const metaString = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o['name'] === 'string') return o['name'];
    if (o['name'] && typeof o['name'] === 'object') return Object.values(o['name'])[0] as string;
    const first = Object.values(o)[0];
    if (typeof first === 'string') return first;
  }
  return '';
};

const metaAuthors = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(metaString).flatMap((s) => splitAuthors(s));
  return splitAuthors(metaString(v));
};

/** Read citation properties from a book's metadata. */
export const propsFromBook = (book: Book): CitationProps => {
  const md = (book.metadata ?? {}) as Partial<BookMetadata> & CitationMetadata;
  // book.title is the title shown and edited in Readest (for a PDF, the file name
  // until edited); metadata.title can be the PDF's stale Info field
  const title = clean(book.title) || clean(metaString(md.title));
  const authors = md.citationAuthors?.length
    ? md.citationAuthors.filter(Boolean)
    : metaAuthors(md.author).length
      ? metaAuthors(md.author)
      : splitAuthors(book.author);
  return {
    type: md.docType ?? (book.format === 'PDF' ? 'other' : 'book'),
    title,
    subtitle: clean(md.subtitle),
    authors,
    publisher: clean(md.publisher),
    date: clean(md.published),
    isbn: clean(md.isbn),
  };
};

export const propsSourceOf = (book: Book): PropsSource | undefined =>
  (book.metadata as (BookMetadata & CitationMetadata) | undefined)?.propsSource;

export type BadgeState = 'complete' | 'guessed' | 'missing';

/** Green / amber / grey for the P badge. */
export const badgeState = (book: Book): BadgeState => {
  const p = propsFromBook(book);
  const source = propsSourceOf(book);
  if (source === 'guess') return 'guessed';
  if (source === 'vault' || source === 'user' || source === 'online') return 'complete';
  if (p.authors.length && p.title) return 'complete';
  return 'missing';
};

/** Merge properties into book metadata (keeping everything else). */
export const metadataWithProps = (
  metadata: BookMetadata | undefined,
  p: CitationProps,
  source: PropsSource,
): BookMetadata => {
  const base = { ...(metadata ?? {}) } as BookMetadata & CitationMetadata;
  base.title = p.title || (base.title as string) || '';
  base.author = p.authors.join(', ');
  base.subtitle = p.subtitle || undefined;
  base.publisher = p.publisher || undefined;
  base.published = p.date || undefined;
  base.isbn = p.isbn || undefined;
  base.docType = p.type;
  base.citationAuthors = [...p.authors];
  base.propsSource = source;
  // the cover is not ours to change: these would make the save re-apply it
  delete base.coverImageUrl;
  delete base.coverImageBlobUrl;
  delete base.coverImageFile;
  if (!base.language) base.language = 'en';
  return base;
};

export const sameProps = (a: CitationProps, b: CitationProps) =>
  a.type === b.type &&
  clean(a.title) === clean(b.title) &&
  clean(a.subtitle) === clean(b.subtitle) &&
  a.authors.map(clean).join('|') === b.authors.map(clean).join('|') &&
  clean(a.publisher) === clean(b.publisher) &&
  clean(a.date) === clean(b.date) &&
  clean(a.isbn).replace(/\W/g, '') === clean(b.isbn).replace(/\W/g, '');

// ------------------------------------------------------------- guessing

/** "volume_profile-basics_v2 (1).pdf" -> "Volume Profile Basics" */
export const titleFromFileName = (name: string): string => {
  let s = name.replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]{2,5}$/i, '');
  s = s.replace(/\s*\(\d+\)\s*$/, '');
  s = s.replace(/[_]+/g, ' ').replace(/(?<=\S)-(?=\S)/g, ' ');
  s = s.replace(/\b(?:v\d+(?:\.\d+)*|final|draft|copy|print|web|ebook|scan(?:ned)?|ocr)\b/gi, ' ');
  s = clean(s);
  if (!s) return '';
  const lower = s === s.toLowerCase() || s === s.toUpperCase();
  return lower
    ? s
        .toLowerCase()
        .replace(/(^|\s)(\p{L})/gu, (_m, sp: string, c: string) => sp + c.toUpperCase())
    : s;
};

export interface TextLine {
  text: string;
  size: number;
  top: number;
}

const BYLINE =
  /\b(?:authors?|affiliations?|university|institute|department|school of|college|laboratory|inc\.|ltd\.)\b|@/i;
const NAME = /^\p{Lu}[\p{L}.'’-]*(?:\s+\p{Lu}[\p{L}.'’-]*){1,3}$/u;
const isNameList = (text: string) => {
  const parts = text
    .split(/\s*(?:,|;|\band\b|&|·|\|)\s*/i)
    .map((n) => n.replace(/[\d*†‡§¹²³]+/gu, '').trim())
    .filter(Boolean);
  return parts.length >= 2 && parts.every((n) => NAME.test(n) && n !== n.toUpperCase());
};

const AUTHOR_HINT = /^(?:by|author[s]?:?|written by|prepared by)\s+/i;
const NOT_AUTHOR =
  /\b(?:abstract|introduction|contents|chapter|table|figure|copyright|www\.|https?:|@|doi|journal|volume|vol\.|issue|pp\.|page|received|accepted|keywords|summary|manual|guide|version|edition|rev\.?)\b/i;

/**
 * Guess title / authors / year from the text lines of a PDF's first page:
 * the title is the run of largest text near the top; authors are the short
 * name-like lines just below it.
 */
export const guessFromFirstPage = (lines: TextLine[]): Partial<CitationProps> => {
  const ls = lines.map((l) => ({ ...l, text: clean(l.text) })).filter((l) => l.text.length > 1);
  if (!ls.length) return {};
  // body text size: the size that carries the most characters
  const chars = new Map<number, number>();
  for (const l of ls) chars.set(l.size, (chars.get(l.size) ?? 0) + l.text.length);
  const body = [...chars.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const topHalf = ls.filter((l) => l.top <= Math.max(...ls.map((x) => x.top)) * 0.6);
  const pool = topHalf.length ? topHalf : ls;
  const max = Math.max(...pool.map((l) => l.size));
  const result: Partial<CitationProps> = {};

  if (max >= body * 1.15) {
    const first = pool.findIndex((l) => l.size >= max * 0.92 && /\p{L}{3}/u.test(l.text));
    const titleLines: typeof ls = [];
    for (let i = first; i >= 0 && i < pool.length; i++) {
      const l = pool[i]!;
      if (l.size < max * 0.92) break;
      // a same-size byline or affiliation ends the title
      if (
        titleLines.length &&
        (AUTHOR_HINT.test(l.text) || BYLINE.test(l.text) || isNameList(l.text))
      )
        break;
      titleLines.push(l);
      if (titleLines.length >= 4) break;
    }
    const title = clean(
      titleLines
        .map((l) => l.text)
        .join(' ')
        .replace(/-\s+(?=\p{Ll})/gu, ''),
    );
    if (title.length >= 3 && title.length <= 250) result.title = title;

    const after = pool.slice(first + titleLines.length, first + titleLines.length + 5);
    const authors: string[] = [];
    for (const l of after) {
      if (l.size >= max * 0.92) continue;
      const t = l.text.replace(AUTHOR_HINT, '').replace(/[\d*†‡§¹²³,]+$/u, '');
      if (NOT_AUTHOR.test(t) || t.length > 90) {
        if (authors.length) break;
        continue;
      }
      const names = t
        .split(/\s*(?:,|;|\band\b|&|·|\|)\s*/i)
        .map((n) => n.replace(/[\d*†‡§¹²³]+/gu, '').trim())
        .filter((n) => /^\p{Lu}[\p{L}.'’-]*(?:\s+\p{Lu}[\p{L}.'’-]*){1,3}$/u.test(n));
      if (names.length) authors.push(...names);
      else if (authors.length) break;
    }
    if (authors.length) result.authors = [...new Set(authors)].slice(0, 12);
  }

  const allText = ls.map((l) => l.text).join(' ');
  const year =
    /(?:©|\(c\)|copyright)\s*(?:\D{0,12})?(1[89]\d\d|20\d\d)/i.exec(allText)?.[1] ??
    /\b(?:19[5-9]\d|20[0-4]\d)\b/.exec(allText)?.[0];
  if (year) result.date = year;
  return result;
};
