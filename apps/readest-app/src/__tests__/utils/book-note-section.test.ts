import { describe, expect, it } from 'vitest';
import {
  buildManagedSection,
  indexEntryFor,
  isbnsIn,
  matchBookNote,
  replaceManagedSection,
} from '@/utils/bookNoteSection';
import { Book, BookNote } from '@/types/book';
import { TOCItem } from '@/libs/document';

const toc: TOCItem[] = [
  {
    id: 1,
    label: 'Part I',
    href: 'a.xhtml',
    index: 0,
    subitems: [
      { id: 2, label: 'Chapter 1  Data', href: 'b.xhtml', index: 1 },
      { id: 3, label: 'Chapter 2', href: 'c.xhtml', index: 2 },
    ],
  },
  { id: 4, label: 'Index', href: 'd.xhtml', index: 3 },
];

const note = (id: string, text: string, extra: Partial<BookNote> = {}): BookNote =>
  ({
    id,
    type: 'annotation',
    cfi: '',
    text,
    note: '',
    createdAt: Number(id),
    updatedAt: 0,
    ...extra,
  }) as BookNote;

const book = (over: Partial<Book> = {}): Book =>
  ({
    hash: 'h',
    format: 'EPUB',
    title: 'The Uses of Argument',
    author: 'Toulmin',
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }) as Book;

describe('book note section', () => {
  it('builds a nested contents list', () => {
    const s = buildManagedSection([], toc);
    expect(s).toBe('## Contents\n\n- Part I\n  - Chapter 1 Data\n  - Chapter 2\n- Index');
  });

  it('adds highlights with page and note', () => {
    const s = buildManagedSection([note('1', 'A claim.', { page: 12, note: 'my thought' })], []);
    expect(s).toContain('## Readest Highlights');
    expect(s).toContain('> A claim.\n> — p. 12\n\nmy thought');
  });

  it('keeps user text and replaces only the managed sections', () => {
    const before = '---\ntitle: X\n---\n\nDesc\n\n# X\n\nmy own notes\n';
    const once = replaceManagedSection(before, '## Contents\n\n- A');
    expect(once).toBe('---\ntitle: X\n---\n\nDesc\n\n# X\n\nmy own notes\n\n## Contents\n\n- A\n');
    const twice = replaceManagedSection(once, '## Contents\n\n- B\n\n## Readest Highlights\n\n> q');
    expect(twice).toBe(
      '---\ntitle: X\n---\n\nDesc\n\n# X\n\nmy own notes\n\n## Contents\n\n- B\n\n## Readest Highlights\n\n> q\n',
    );
    expect(replaceManagedSection(twice, '')).toBe(
      '---\ntitle: X\n---\n\nDesc\n\n# X\n\nmy own notes\n',
    );
  });

  it('keeps CRLF line endings', () => {
    expect(replaceManagedSection('a\r\nb\r\n', '## Contents\n\n- A')).toBe(
      'a\r\nb\r\n\r\n## Contents\r\n\r\n- A\r\n',
    );
  });

  it('reads isbns, including isbn-10 as isbn-13', () => {
    expect(isbnsIn('0521534836,9780521534833')).toEqual(
      expect.arrayContaining(['0521534836', '9780521534833']),
    );
    expect(isbnsIn('urn:isbn:0-521-53483-6')).toContain('9780521534833');
  });

  it('matches by isbn, then title, and refuses ambiguity', () => {
    const idx = [
      indexEntryFor(
        'B/a.md',
        '---\ntitle: "Something Else"\nisbn: 0521534836,9780521534833\n---\n',
      ),
      indexEntryFor('B/The Uses of Argument.md', '---\ntitle: The Uses of Argument\n---\n'),
      indexEntryFor(
        'B/Elementary Linear Algebra International Adaptation.md',
        '---\ntitle: "Elementary Linear Algebra, International Adaptation"\n---\n',
      ),
      indexEntryFor('B/Stoicism.md', '---\ntitle: Stoicism\n---\n'),
      indexEntryFor('B/Stoicism 2.md', '---\ntitle: Stoicism\n---\n'),
    ];
    expect(
      matchBookNote(book({ metadata: { isbn: '9780521534833' } as Book['metadata'] }), idx)?.path,
    ).toBe('B/a.md');
    expect(matchBookNote(book(), idx)?.path).toBe('B/The Uses of Argument.md');
    expect(
      matchBookNote(book({ title: 'Elementary Linear Algebra International Adaptation' }), idx)
        ?.path,
    ).toContain('Elementary');
    expect(matchBookNote(book({ title: 'The Uses of Argument: Updated Edition' }), idx)?.path).toBe(
      'B/The Uses of Argument.md',
    );
    expect(matchBookNote(book({ title: 'Stoicism' }), idx)).toBeUndefined();
  });
});
