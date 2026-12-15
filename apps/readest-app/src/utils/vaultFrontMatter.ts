/**
 * Read and write the citation fields in a vault book note's front matter, in
 * the shape the Obsidian Book Search template uses:
 *
 *   title: "Thinking, Fast and Slow"
 *   subtitle: ""
 *   author: [Daniel Kahneman]
 *   publisher: FSG
 *   publish: 2011-10-25
 *   isbn: 0374275637,9780374275631
 *   type: book            (added by the fork)
 *   readest: <book hash>  (added by the fork: an exact link to the book)
 *
 * Only these lines are ever changed; every other line, and the note body, is
 * left exactly as it was.
 */
import { CitationProps, DocType, DOC_TYPES, emptyProps, splitAuthors } from './bookCitation';

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

type Raw = string | string[];

const unquote = (s: string) => {
  const t = s.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) {
    const inner = t.slice(1, -1);
    return t[0] === '"'
      ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
      : inner.replace(/''/g, "'");
  }
  return t;
};

const splitFlow = (inner: string): string[] => {
  const out: string[] = [];
  let cur = '';
  let quote = '';
  for (const ch of inner) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map(unquote).filter((s) => s.length > 0);
};

/** A small YAML subset: `key: value`, `key: [a, b]`, and `key:` + `  - item` lists. */
export const parseFrontMatter = (content: string): Record<string, Raw> => {
  const fm = FM_RE.exec(content)?.[1];
  const out: Record<string, Raw> = {};
  if (fm === undefined) return out;
  const lines = fm.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z0-9_\-]+):\s*(.*)$/.exec(lines[i]!);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (value === '' || value === '|' || value === '>') {
      const items: string[] = [];
      while (i + 1 < lines.length && /^\s+-\s*/.test(lines[i + 1]!)) {
        items.push(unquote(lines[++i]!.replace(/^\s+-\s*/, '')));
      }
      out[key] = items.length ? items.filter(Boolean) : '';
    } else if (value.startsWith('[') && value.endsWith(']')) {
      out[key] = splitFlow(value.slice(1, -1));
    } else {
      out[key] = unquote(value);
    }
  }
  return out;
};

const str = (v: Raw | undefined) => (Array.isArray(v) ? v.join(', ') : (v ?? '')).trim();

/** The citation fields of a note, plus its `readest:` link if any. */
export const readNoteFields = (
  content: string,
): { props: CitationProps; readest: string; hasFrontMatter: boolean } => {
  const fm = parseFrontMatter(content);
  const p = emptyProps();
  p.title = str(fm['title']);
  p.subtitle = str(fm['subtitle']);
  const author = fm['author'] ?? fm['authors'];
  p.authors = Array.isArray(author) ? author.flatMap((a) => splitAuthors(a)) : splitAuthors(author);
  p.publisher = str(fm['publisher']);
  p.date = str(fm['publish'] ?? fm['published'] ?? fm['date'] ?? fm['year']);
  p.isbn = str(fm['isbn13'] ?? fm['isbn'] ?? fm['isbn10'])
    .split(/[,\s]+/)
    .filter((x) => /\d{9}/.test(x.replace(/-/g, '')))
    .join(',');
  const type = str(fm['type']).toLowerCase() as DocType;
  if (DOC_TYPES.includes(type)) p.type = type;
  return { props: p, readest: str(fm['readest']), hasFrontMatter: FM_RE.test(content) };
};

// ------------------------------------------------------------------ writing

const yamlString = (s: string) =>
  s === ''
    ? '""'
    : /^[\w][\w .\-/()&+']*$/.test(s) && !/:\s|^(true|false|null|yes|no)$/i.test(s)
      ? s
      : `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const yamlList = (items: string[]) => `[${items.map(yamlString).join(', ')}]`;

const nowStamp = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/**
 * The lines to write for each field. `title` is always quoted, like the
 * template; `type` and `readest` are added only when known.
 */
const fieldLines = (p: CitationProps, readest?: string): [string, string][] => {
  const lines: [string, string][] = [
    ['title', `"${p.title.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`],
    ['subtitle', yamlString(p.subtitle)],
    ['author', yamlList(p.authors)],
    ['publisher', p.publisher ? yamlString(p.publisher) : ''],
    ['publish', p.date ? yamlString(p.date) : ''],
    ['isbn', p.isbn],
    ['type', p.type],
  ];
  if (readest) lines.push(['readest', readest]);
  return lines;
};

/** Replace (or add) the citation fields in a note's front matter. */
export const writeNoteFields = (
  content: string,
  p: CitationProps,
  readest?: string,
  now = new Date(),
): string => {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const m = FM_RE.exec(content.replace(/\r\n/g, '\n'));
  const text = content.replace(/\r\n/g, '\n');
  if (!m) {
    const fm = fieldLines(p, readest).map(([k, v]) => `${k}: ${v}`.trimEnd());
    return [`---`, ...fm, `updated: ${nowStamp(now)}`, `---`, text].join('\n').replace(/\n/g, eol);
  }
  const lines = m[1]!.split('\n');
  const updates = new Map(fieldLines(p, readest));
  updates.set('updated', nowStamp(now));
  const done = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const km = /^([A-Za-z0-9_\-]+):/.exec(lines[i]!);
    const key = km?.[1]?.toLowerCase();
    if (key && updates.has(key) && !done.has(key)) {
      // drop a block list that belonged to this key
      while (i + 1 < lines.length && /^\s+-\s*/.test(lines[i + 1]!)) i++;
      out.push(`${km![1]}: ${updates.get(key)}`.trimEnd());
      done.add(key);
    } else {
      out.push(lines[i]!);
    }
  }
  for (const [k, v] of updates) {
    if (done.has(k)) continue;
    if (k === 'updated') continue; // only touch `updated` when the template has it
    out.push(`${k}: ${v}`.trimEnd());
  }
  const rest = text.slice(m[0].length);
  return `---\n${out.join('\n')}\n---\n${rest}`.replace(/\n/g, eol);
};

/** A new note in the Book Search template's shape, for items Google doesn't know. */
export const newNoteContent = (p: CitationProps, readest: string, now = new Date()): string => {
  const stamp = nowStamp(now);
  const lines = [
    '---',
    'tag: 📚Book',
    ...fieldLines(p, readest)
      .filter(([k]) => k !== 'isbn' && k !== 'readest' && k !== 'type')
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${v}`.trimEnd()),
    'category: []',
    'subject:',
    `publisher: ${p.publisher ? yamlString(p.publisher) : ''}`.trimEnd(),
    `publish: ${p.date ? yamlString(p.date) : ''}`.trimEnd(),
    'total:',
    `isbn: ${p.isbn}`.trimEnd(),
    'cover:',
    'localCover:',
    'status: unread',
    `created: ${stamp}`,
    `updated: ${stamp}`,
    'library:',
    'assigned: false',
    'concepts:',
    `type: ${p.type}`,
    `readest: ${readest}`,
    '---',
    '',
  ];
  return lines.join('\n');
};

/** A safe file name for a new note. */
export const noteFileName = (title: string) =>
  `${(title || 'Untitled')
    .replace(/[\\/:*?"<>|#^[\]]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150)}.md`;
