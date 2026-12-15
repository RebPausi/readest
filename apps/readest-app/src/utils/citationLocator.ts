/**
 * Where in the book a highlight is, for its citation:
 *
 *   fixed layout (PDF)      the printed page label, else the page number
 *   EPUB with print pages   the print page from the book's page list
 *   other reflowable books  the chapter heading and the paragraph number
 *                           counted from the start of that chapter (APA's
 *                           rule for sources without page numbers)
 */
import * as CFI from 'foliate-js/epubcfi.js';
import { Book, BookNote } from '@/types/book';
import { BookDoc, TOCItem } from '@/libs/document';
import { Locator, apaInText, propsFromBook } from './bookCitation';

type Anchor = (doc: Document) => Range | Element | number | null | undefined;
type Resolved = { index: number; anchor?: Anchor } | null | undefined;
type HrefResolver = (href: string) => Resolved | Promise<Resolved>;

const PARA_SELECTOR = 'p, li, pre, dd, blockquote';
const MAX_SECTIONS_BACK = 40;

const locatorCache = new Map<string, Locator | null>();

const resolveCfi = (bookDoc: BookDoc, cfi: string): Resolved => {
  try {
    if (bookDoc.resolveCFI) return bookDoc.resolveCFI(cfi) as Resolved;
    const parts = CFI.parse(cfi);
    const index = CFI.fake.toIndex((parts.parent ?? parts).shift());
    return { index, anchor: (doc: Document) => CFI.toRange(doc, parts) };
  } catch {
    return null;
  }
};

const resolveHref = async (bookDoc: BookDoc, href: string): Promise<Resolved> => {
  const fn = (bookDoc as unknown as { resolveHref?: HrefResolver }).resolveHref;
  if (!fn) return null;
  try {
    return await fn.call(bookDoc, href);
  } catch {
    return null;
  }
};

/** The node a range/element anchor starts at, or null for "start of section". */
const startNode = (a: Range | Element | number | null | undefined): Node | null => {
  if (!a || typeof a === 'number') return null;
  if ('startContainer' in a) {
    const { startContainer, startOffset } = a;
    if (startContainer.nodeType === Node.ELEMENT_NODE) {
      return startContainer.childNodes[startOffset] ?? startContainer;
    }
    return startContainer;
  }
  return a;
};

/** Paragraph-like blocks with text, outermost duplicates removed. */
export const paragraphsOf = (doc: Document): Element[] => {
  const all = Array.from(doc.body?.querySelectorAll(PARA_SELECTOR) ?? []);
  return all.filter(
    (el) => el.textContent?.trim() && !el.querySelector(PARA_SELECTOR.replace(/, /g, ',')),
  );
};

const isBefore = (a: Node, b: Node) =>
  a !== b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && !a.contains(b);

/** 1-based number of the paragraph holding `node`, counting from `from` (or the start). */
export const paragraphNumber = (doc: Document, node: Node, from: Node | null = null): number => {
  const paras = paragraphsOf(doc).filter((p) => !from || !isBefore(p, from) || p.contains(from));
  let n = 0;
  for (const p of paras) {
    if (p.contains(node)) return n + 1;
    if (isBefore(p, node)) n++;
    else break;
  }
  return Math.max(1, n);
};

const isFixedLayout = (book: Book, bookDoc: BookDoc) =>
  book.format === 'PDF' || book.format === 'CBZ' || bookDoc.rendition?.layout === 'pre-paginated';

export const locateNote = async (
  bookDoc: BookDoc,
  book: Book,
  note: BookNote,
  findChapter: (cfi: string) => TOCItem | null | undefined,
  docs: Map<number, Promise<Document | null>>,
): Promise<Locator | null> => {
  const resolved = resolveCfi(bookDoc, note.cfi);
  if (!resolved || resolved.index < 0) return note.page ? { page: String(note.page) } : null;
  const { index } = resolved;

  if (isFixedLayout(book, bookDoc)) {
    const label = bookDoc.pageList?.[index]?.label?.trim();
    return { page: label || String(index + 1) };
  }

  const getDoc = (i: number) => {
    if (!docs.has(i)) {
      const section = bookDoc.sections[i];
      docs.set(i, section ? section.createDocument().catch(() => null) : Promise.resolve(null));
    }
    return docs.get(i)!;
  };
  const doc = await getDoc(index);
  if (!doc?.body) return null;
  let target: Node | null = null;
  try {
    target = startNode(resolved.anchor?.(doc) as Range | Element | number | null);
  } catch {
    target = null;
  }
  if (!target) return null;

  // Print page numbers carried by the book (EPUB page-list)
  if (bookDoc.pageList?.length) {
    let best: { index: number; label: string } | null = null;
    for (const item of bookDoc.pageList) {
      if (!item.href || !item.label) continue;
      const r = await resolveHref(bookDoc, item.href);
      if (!r || r.index > index) continue;
      if (r.index < index) {
        if (!best || r.index >= best.index) best = { index: r.index, label: item.label };
        continue;
      }
      let at: Node | null = null;
      try {
        at = startNode(r.anchor?.(doc) as Element | number | null);
      } catch {
        at = null;
      }
      if (!at || at === target || isBefore(at, target)) best = { index, label: item.label };
    }
    if (best) return { page: best.label.trim() };
  }

  // Chapter heading + paragraph number, counted from the chapter's start
  const chapter = findChapter(note.cfi);
  let fromIndex = index;
  let fromNode: Node | null = null;
  if (chapter?.href) {
    const r = await resolveHref(bookDoc, chapter.href);
    if (r && r.index <= index && index - r.index <= MAX_SECTIONS_BACK) {
      fromIndex = r.index;
      const chDoc = await getDoc(r.index);
      if (chDoc) {
        try {
          fromNode = startNode(r.anchor?.(chDoc) as Element | number | null);
        } catch {
          fromNode = null;
        }
      }
    }
  }
  let para = 0;
  for (let i = fromIndex; i < index; i++) {
    const d = await getDoc(i);
    if (!d?.body) continue;
    const from = i === fromIndex ? fromNode : null;
    para += paragraphsOf(d).filter((p) => !from || !isBefore(p, from) || p.contains(from)).length;
  }
  para += paragraphNumber(doc, target, fromIndex === index ? fromNode : null);
  return { heading: chapter?.label?.trim() || undefined, para };
};

/**
 * A function giving each highlight's APA citation, e.g. "(Kahneman, 2011, p. 41)".
 * Locations are worked out once per highlight and remembered.
 */
export const buildCitations = async (
  bookDoc: BookDoc,
  book: Book,
  notes: BookNote[],
  findChapter: (cfi: string) => TOCItem | null | undefined,
): Promise<(note: BookNote) => string> => {
  const docs = new Map<number, Promise<Document | null>>();
  const locators = new Map<string, Locator | null>();
  for (const note of notes) {
    if (note.deletedAt || note.type !== 'annotation' || !note.cfi) continue;
    const key = `${book.hash}|${note.cfi}`;
    if (!locatorCache.has(key)) {
      try {
        locatorCache.set(key, await locateNote(bookDoc, book, note, findChapter, docs));
      } catch {
        locatorCache.set(key, note.page ? { page: String(note.page) } : null);
      }
    }
    locators.set(note.cfi, locatorCache.get(key) ?? null);
  }
  const props = propsFromBook(book);
  return (note: BookNote) => apaInText(props, locators.get(note.cfi) ?? undefined);
};
