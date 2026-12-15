import { describe, expect, it } from 'vitest';
import {
  CitationProps,
  apaInText,
  apaReference,
  badgeState,
  emptyProps,
  guessFromFirstPage,
  isJunkAuthor,
  metadataWithProps,
  propsFromBook,
  splitAuthors,
  splitName,
  titleFromFileName,
} from '@/utils/bookCitation';
import { Book } from '@/types/book';

const props = (p: Partial<CitationProps>): CitationProps => ({ ...emptyProps(), ...p });

const book = (b: Partial<Book>): Book =>
  ({ hash: 'h', format: 'EPUB', title: '', author: '', createdAt: 0, updatedAt: 0, ...b }) as Book;

describe('APA in-text citations', () => {
  it('cites a book with author, year and page', () => {
    expect(
      apaInText(
        props({
          title: 'Thinking, Fast and Slow',
          authors: ['Daniel Kahneman'],
          date: '2011-10-25',
        }),
        { page: '41' },
      ),
    ).toBe('(Kahneman, 2011, p. 41)');
  });

  it('leaves the year out when there is no date (no "n.d.")', () => {
    expect(apaInText(props({ authors: ['Daniel Kahneman'] }), { page: '41' })).toBe(
      '(Kahneman, p. 41)',
    );
  });

  it('uses the italic title when there is no author', () => {
    expect(
      apaInText(props({ title: 'Volume Profile Basics', type: 'other' }), { page: '12' }),
    ).toBe('(*Volume Profile Basics*, p. 12)');
  });

  it('quotes an article title when there is no author', () => {
    expect(apaInText(props({ title: 'Price Impact', type: 'article' }), { page: '3' })).toBe(
      '("Price Impact", p. 3)',
    );
  });

  it('keeps a company name whole', () => {
    expect(
      apaInText(props({ authors: ['Siemens AG'], type: 'manual', date: '2023' }), { page: '12' }),
    ).toBe('(Siemens AG, 2023, p. 12)');
    expect(
      apaInText(props({ authors: ['Interactive Brokers'], type: 'manual' }), { page: '5' }),
    ).toBe('(Interactive Brokers, p. 5)');
  });

  it('uses & for two authors and et al. for three or more', () => {
    expect(apaInText(props({ authors: ['Amos Tversky', 'Daniel Kahneman'], date: '1974' }))).toBe(
      '(Tversky & Kahneman, 1974)',
    );
    expect(apaInText(props({ authors: ['A One', 'B Two', 'C Three'], date: '2020' }))).toBe(
      '(One et al., 2020)',
    );
  });

  it('cites heading and paragraph when there is no page', () => {
    expect(
      apaInText(props({ authors: ['Daniel Kahneman'], date: '2011' }), {
        heading: 'The Lazy Controller',
        para: 12,
      }),
    ).toBe('(Kahneman, 2011, "The Lazy Controller," para. 12)');
  });

  it('uses pp. for page ranges and roman labels as given', () => {
    expect(apaInText(props({ authors: ['X Y'] }), { page: '12-13' })).toBe('(Y, pp. 12-13)');
    expect(apaInText(props({ authors: ['X Y'] }), { page: 'xiv' })).toBe('(Y, p. xiv)');
  });
});

describe('APA references', () => {
  it('formats a book', () => {
    expect(
      apaReference(
        props({
          title: 'Thinking, Fast and Slow',
          authors: ['Daniel Kahneman'],
          date: '2011',
          publisher: 'FSG',
        }),
      ),
    ).toBe('Kahneman, D. (2011). *Thinking, Fast and Slow*. FSG.');
  });

  it('puts the title first when there is no author, and skips a missing date', () => {
    expect(apaReference(props({ title: 'Volume Profile Basics' }))).toBe(
      '*Volume Profile Basics*.',
    );
  });

  it('drops the publisher when it is the corporate author', () => {
    expect(
      apaReference(
        props({
          title: 'S7-1200 System Manual',
          authors: ['Siemens AG'],
          type: 'manual',
          date: '2023',
          publisher: 'Siemens AG',
        }),
      ),
    ).toBe('Siemens AG. (2023). *S7-1200 System Manual*.');
  });

  it('lists two authors with &', () => {
    expect(
      apaReference(
        props({
          title: 'T',
          authors: ['Amos Tversky', 'Daniel Kahneman'],
          date: '1974',
          type: 'article',
        }),
      ),
    ).toBe('Tversky, A., & Kahneman, D. (1974). T.');
  });
});

describe('names', () => {
  it('splits "First Last" and "Last, First" and particles', () => {
    expect(splitName('Daniel Kahneman')).toEqual(['Kahneman', 'Daniel']);
    expect(splitName('Kahneman, Daniel')).toEqual(['Kahneman', 'Daniel']);
    expect(splitName('Ludwig van Beethoven')).toEqual(['van Beethoven', 'Ludwig']);
    expect(splitName('Martin Luther King Jr.')).toEqual(['King', 'Martin Luther']);
  });

  it('splits author lists but keeps "Last, First" whole', () => {
    expect(splitAuthors('Amos Tversky, Daniel Kahneman')).toEqual([
      'Amos Tversky',
      'Daniel Kahneman',
    ]);
    expect(splitAuthors('Kahneman, Daniel')).toEqual(['Kahneman, Daniel']);
    expect(splitAuthors('A One; B Two and C Three')).toEqual(['A One', 'B Two', 'C Three']);
  });

  it('drops placeholder PDF authors', () => {
    for (const junk of ['Administrator', 'user', 'Microsoft Office User', 'draft3.docx', '---'])
      expect(isJunkAuthor(junk)).toBe(true);
    expect(isJunkAuthor('Daniel Kahneman')).toBe(false);
    expect(splitAuthors('Administrator')).toEqual([]);
  });
});

describe('book properties', () => {
  it('reads properties from book metadata and fork fields', () => {
    const b = book({
      title: 'T',
      author: 'Someone',
      metadata: metadataWithProps(
        undefined,
        props({ title: 'T', authors: ['Siemens AG'], type: 'manual', date: '2023' }),
        'user',
      ),
    });
    expect(propsFromBook(b)).toMatchObject({
      title: 'T',
      authors: ['Siemens AG'],
      type: 'manual',
      date: '2023',
    });
    expect(badgeState(b)).toBe('complete');
  });

  it('shows missing for a PDF with only a file name, and guessed for guesses', () => {
    expect(badgeState(book({ format: 'PDF', title: 'report_v2', author: '' }))).toBe('missing');
    const guessed = book({
      metadata: metadataWithProps(undefined, props({ title: 'X', authors: ['A B'] }), 'guess'),
    });
    expect(badgeState(guessed)).toBe('guessed');
  });

  it('cleans file names into titles', () => {
    expect(titleFromFileName('volume_profile-basics_v2 (1).pdf')).toBe('Volume Profile Basics');
    expect(titleFromFileName('C:\\docs\\S7-1200 System Manual.pdf')).toBe('S7 1200 System Manual');
    expect(titleFromFileName('Market Microstructure FINAL.pdf')).toBe('Market Microstructure');
  });
});

describe('guessing from a first page', () => {
  it('takes the largest top text as title and the name lines below as authors', () => {
    const g = guessFromFirstPage([
      { text: 'Journal of Trading, Vol. 3', size: 9, top: 20 },
      { text: 'Order Flow and', size: 22, top: 80 },
      { text: 'Price Discovery', size: 22, top: 108 },
      { text: 'Jane Smith, Raj Patel', size: 12, top: 150 },
      { text: 'Abstract', size: 11, top: 200 },
      { text: 'We study how order flow moves prices in 2019 data.', size: 10, top: 220 },
      { text: 'Body text body text', size: 10, top: 400 },
      { text: 'More body text', size: 10, top: 420 },
      { text: '© 2021 The Authors', size: 8, top: 760 },
    ]);
    expect(g.title).toBe('Order Flow and Price Discovery');
    expect(g.authors).toEqual(['Jane Smith', 'Raj Patel']);
    expect(g.date).toBe('2021');
  });

  it('returns no title when nothing stands out', () => {
    expect(
      guessFromFirstPage([
        { text: 'plain', size: 10, top: 1 },
        { text: 'text', size: 10, top: 2 },
      ]).title,
    ).toBeUndefined();
  });
});

describe('guessing a title set in the same size as its byline', () => {
  it('stops the title at an author or affiliation line', () => {
    const g = guessFromFirstPage([
      { text: 'TITLE OF THE PAPER', size: 12, top: 12.9 },
      { text: 'Author(s) Name(s)', size: 12, top: 15.1 },
      { text: 'Author Affiliation(s)', size: 12, top: 19.5 },
      { text: 'ABSTRACT', size: 9.95, top: 23.4 },
      {
        text: 'The abstract should appear at the top of the left- hand column',
        size: 9.95,
        top: 27.1,
      },
      {
        text: 'of text, about 0.5 inch (12 mm) below the title area and no',
        size: 9.95,
        top: 28.9,
      },
    ]);
    expect(g.title).toBe('TITLE OF THE PAPER');
  });

  it('stops the title at a list of names', () => {
    const g = guessFromFirstPage([
      { text: 'Order Flow Imbalance', size: 14, top: 5 },
      { text: 'Jane Smith, Raj Patel', size: 14, top: 8 },
      {
        text: 'We measure how the imbalance between buy and sell orders moves prices.',
        size: 10,
        top: 20,
      },
      { text: 'The effect is strongest in the first minutes after the open.', size: 10, top: 22 },
    ]);
    expect(g.title).toBe('Order Flow Imbalance');
  });
});
