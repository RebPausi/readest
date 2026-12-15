import { describe, expect, it } from 'vitest';
import { Book, BookNote } from '@/types/book';
import { BookDoc } from '@/libs/document';
import { buildCitations, paragraphNumber } from '@/utils/citationLocator';
import { matchBookNote, rankBookNotes, NoteIndexEntry } from '@/utils/bookNoteSection';

const html = (body: string) =>
  new DOMParser().parseFromString(`<html><body>${body}</body></html>`, 'text/html');

const note = (cfi: string): BookNote =>
  ({
    id: cfi,
    type: 'annotation',
    cfi,
    text: 'x',
    note: '',
    createdAt: 0,
    updatedAt: 0,
  }) as BookNote;

describe('paragraph numbers', () => {
  it('counts text paragraphs before the highlight, from an optional start', () => {
    const doc = html(
      '<h1 id="c1">One</h1><p>a</p><p>b</p><p id="t">c <b>hit</b></p><h2 id="s2">Two</h2><p>d</p><p id="u">e</p>',
    );
    const hit = doc.querySelector('#t b')!.firstChild!;
    expect(paragraphNumber(doc, hit)).toBe(3);
    expect(
      paragraphNumber(doc, doc.querySelector('#u')!.firstChild!, doc.getElementById('s2')),
    ).toBe(2);
  });

  it('ignores empty paragraphs and counts list items once', () => {
    const doc = html('<p> </p><ul><li><p>a</p></li><li>b</li></ul><p id="t">c</p>');
    expect(paragraphNumber(doc, doc.getElementById('t')!.firstChild!)).toBe(3);
  });
});

describe('citations for highlights', () => {
  const pdfBook = {
    hash: 'pdf1',
    format: 'PDF',
    title: 'Volume Profile Basics',
    author: '',
    createdAt: 0,
    updatedAt: 0,
  } as Book;
  // foliate's synthetic CFIs for page index i: /6/(2i+2)
  const pageCfi = (i: number) => `epubcfi(/6/${2 * i + 2}!/4/2,/1:0,/1:5)`;

  it('uses the printed page label of a PDF page', async () => {
    const bookDoc = {
      sections: [],
      rendition: { layout: 'pre-paginated' },
      pageList: [{ label: 'i' }, { label: 'ii' }, { label: '1' }, { label: '2' }],
    } as unknown as BookDoc;
    const cite = await buildCitations(bookDoc, pdfBook, [note(pageCfi(3))], () => undefined);
    expect(cite(note(pageCfi(3)))).toBe('(*Volume Profile Basics*, p. 2)');
  });

  it('falls back to the physical page number without labels', async () => {
    const bookDoc = { sections: [], rendition: { layout: 'pre-paginated' } } as unknown as BookDoc;
    const book = {
      ...pdfBook,
      hash: 'pdf2',
      author: 'Siemens AG',
      metadata: { docType: 'manual', published: '2023' },
    } as unknown as Book;
    const cite = await buildCitations(bookDoc, book, [note(pageCfi(11))], () => undefined);
    expect(cite(note(pageCfi(11)))).toBe('(Siemens AG, 2023, p. 12)');
  });
});

describe('vault note matching', () => {
  const entry = (e: Partial<NoteIndexEntry>): NoteIndexEntry => ({
    path: '',
    title: '',
    isbns: [],
    readest: '',
    authors: [],
    ...e,
  });

  it('prefers the note linked to the book by its readest field', () => {
    const book = { hash: 'abc', title: 'Something Else', format: 'PDF' } as Book;
    const index = [
      entry({ path: 'a.md', title: 'Something Else' }),
      entry({ path: 'b.md', title: 'Renamed', readest: 'abc' }),
    ];
    expect(matchBookNote(book, index)?.path).toBe('b.md');
  });

  it('ranks close titles first and leaves unrelated notes out', () => {
    const index = [
      entry({ path: 'tf.md', title: 'Thinking, Fast and Slow', authors: ['Daniel Kahneman'] }),
      entry({
        path: 'n.md',
        title: 'Noise: A Flaw in Human Judgment',
        authors: ['Daniel Kahneman'],
      }),
      entry({ path: 'x.md', title: 'Cooking for Two' }),
    ];
    const ranked = rankBookNotes({ title: 'Thinking Fast & Slow', authors: ['Kahneman'] }, index);
    expect(ranked[0]?.path).toBe('tf.md');
    expect(ranked.map((e) => e.path)).not.toContain('x.md');
  });
});

describe('citations in a real EPUB', () => {
  it('cites the chapter heading and the paragraph number of a highlight', async () => {
    const { readFileSync } = await import('fs');
    const { resolve } = await import('path');
    const { DocumentLoader } = await import('@/libs/document');
    const { findTocItemBS } = await import('@/services/nav');
    const { paragraphsOf } = await import('@/utils/citationLocator');
    const buffer = readFileSync(resolve(__dirname, '../fixtures/data/sample-alice.epub'));
    const file = new File([buffer], 'sample-alice.epub', { type: 'application/epub+zip' });
    const { book: bookDoc } = await new DocumentLoader(file).open();
    const annotations: BookNote[] = JSON.parse(
      readFileSync(resolve(__dirname, '../fixtures/data/alice-annotations.json'), 'utf-8'),
    ).annotations;
    const mushroom = annotations.find((n) => n.text?.startsWith('Alice remained looking'))!;
    const toc = bookDoc.toc ?? [];
    const chapter = findTocItemBS(toc, mushroom.cfi);
    expect(chapter?.label).toBeTruthy();

    // the expected paragraph number, found independently by its text
    const { index } = bookDoc.resolveCFI!(mushroom.cfi)!;
    const doc = await bookDoc.sections[index]!.createDocument();
    const paras = paragraphsOf(doc);
    const expected = paras.findIndex((p) => p.textContent!.includes('Alice remained looking')) + 1;
    expect(expected).toBeGreaterThan(1);

    const alice = {
      hash: 'alice',
      format: 'EPUB',
      title: "Alice's Adventures in Wonderland",
      author: 'Lewis Carroll',
      createdAt: 0,
      updatedAt: 0,
      metadata: { published: '1865' },
    } as unknown as Book;
    const cite = await buildCitations(bookDoc, alice, [mushroom], (cfi) => findTocItemBS(toc, cfi));
    const heading = chapter!.label.trim().split(/\s+/);
    const short = heading.length > 6 ? `${heading.slice(0, 5).join(' ')}…` : heading.join(' ');
    expect(cite(mushroom)).toBe(`(Carroll, 1865, "${short}," para. ${expected})`);
  }, 60000);
});
