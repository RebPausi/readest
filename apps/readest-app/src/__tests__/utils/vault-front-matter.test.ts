import { describe, expect, it } from 'vitest';
import { emptyProps } from '@/utils/bookCitation';
import {
  newNoteContent,
  parseFrontMatter,
  readNoteFields,
  writeNoteFields,
} from '@/utils/vaultFrontMatter';

const googleNote = `---
tag: 📚Book
title: "Thinking, Fast and Slow"
subtitle: ""
author: [Daniel Kahneman]
category: [Psychology]
subject:
publisher: Farrar, Straus and Giroux
publish: 2011-10-25
total: 499
isbn: 0374275637,9780374275631
status: unread
created: 2026-01-01 10:00:00
updated: 2026-01-01 10:00:00
concepts:
---
My own notes stay here.
`;

const now = new Date(2026, 11, 15, 13, 5, 9);

describe('vault note front matter', () => {
  it('reads the Book Search template fields', () => {
    const { props, readest } = readNoteFields(googleNote);
    expect(props).toMatchObject({
      title: 'Thinking, Fast and Slow',
      authors: ['Daniel Kahneman'],
      publisher: 'Farrar, Straus and Giroux',
      date: '2011-10-25',
      isbn: '0374275637,9780374275631',
      type: 'book',
    });
    expect(readest).toBe('');
  });

  it('reads block lists as Obsidian writes them after an edit', () => {
    const fm = parseFrontMatter(
      '---\nauthor:\n  - Amos Tversky\n  - "Daniel Kahneman"\ntitle: X\n---\n',
    );
    expect(fm['author']).toEqual(['Amos Tversky', 'Daniel Kahneman']);
    expect(fm['title']).toBe('X');
  });

  it('treats the empty-ISBN template output "," as no ISBN', () => {
    expect(readNoteFields('---\nisbn: ,\n---\n').props.isbn).toBe('');
  });

  it('changes only the citation lines and keeps everything else', () => {
    const { props } = readNoteFields(googleNote);
    const out = writeNoteFields(googleNote, { ...props, publisher: 'FSG' }, 'abc123', now);
    expect(out).toContain('publisher: FSG\n');
    expect(out).toContain('readest: abc123\n');
    expect(out).toContain('type: book\n');
    expect(out).toContain('updated: 2026-12-15 13:05:09\n');
    expect(out).toContain('category: [Psychology]\n');
    expect(out).toContain('created: 2026-01-01 10:00:00\n');
    expect(out.endsWith('---\nMy own notes stay here.\n')).toBe(true);
    // round-trips
    expect(readNoteFields(out).props).toMatchObject({ ...props, publisher: 'FSG' });
    expect(readNoteFields(out).readest).toBe('abc123');
  });

  it('replaces a block-list author without leaving its items behind', () => {
    const src = '---\ntitle: X\nauthor:\n  - Old One\n  - Old Two\nstatus: read\n---\nbody\n';
    const out = writeNoteFields(
      src,
      { ...emptyProps(), title: 'X', authors: ['New Name'] },
      undefined,
      now,
    );
    expect(out).not.toContain('Old One');
    expect(out).toContain('author: [New Name]\nstatus: read\n');
  });

  it('keeps Windows line endings', () => {
    const out = writeNoteFields(
      googleNote.replace(/\n/g, '\r\n'),
      readNoteFields(googleNote).props,
      'h',
      now,
    );
    expect(out.includes('\r\n')).toBe(true);
    expect(/[^\r]\n/.test(out)).toBe(false);
  });

  it('writes a new note in the template shape that reads back', () => {
    const p = {
      ...emptyProps(),
      type: 'manual' as const,
      title: 'S7-1200 System Manual',
      authors: ['Siemens AG'],
      date: '2023',
    };
    const note = newNoteContent(p, 'hash1', now);
    expect(note.startsWith('---\ntag: 📚Book\ntitle: "S7-1200 System Manual"\n')).toBe(true);
    expect(note).toContain('status: unread\n');
    const back = readNoteFields(note);
    expect(back.props).toMatchObject({
      title: 'S7-1200 System Manual',
      authors: ['Siemens AG'],
      date: '2023',
      type: 'manual',
    });
    expect(back.readest).toBe('hash1');
  });
});
