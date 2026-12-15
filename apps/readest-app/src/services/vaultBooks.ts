/**
 * The vault's book notes (the Books folder the Obsidian Book Search plugin
 * fills) as a source and destination for a book's citation properties.
 */
import { Book } from '@/types/book';
import { AppService } from '@/types/system';
import { EnvConfigType } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { saveBookMetadataEdit } from '@/services/bookMetadataEdit';
import {
  NoteIndexEntry,
  indexEntryFor,
  matchBookNote,
  rankBookNotes,
} from '@/utils/bookNoteSection';
import { CitationProps, PropsSource, metadataWithProps, propsFromBook } from '@/utils/bookCitation';
import {
  newNoteContent,
  noteFileName,
  readNoteFields,
  writeNoteFields,
} from '@/utils/vaultFrontMatter';

const INDEX_MAX_AGE_MS = 10 * 60 * 1000;
const indexCache = new Map<string, { builtAt: number; entries: Promise<NoteIndexEntry[]> }>();
const scoped = new Set<string>();

export const normFolder = (folder: string) => folder.replace(/[\\/]+$/, '');
const join = (folder: string, rel: string) => `${folder}/${rel.replace(/\\/g, '/')}`;

/** The book-notes folder from the global reading-aids settings ('' when unset). */
export const getVaultFolder = (): string =>
  normFolder(useSettingsStore.getState().settings?.globalViewSettings?.bookNotesFolder ?? '');

const ensureScope = async (appService: AppService, folder: string) => {
  if (scoped.has(folder)) return;
  await appService.allowPathsInScopes?.([folder], true);
  scoped.add(folder);
};

const buildIndex = async (appService: AppService, folder: string): Promise<NoteIndexEntry[]> => {
  await ensureScope(appService, folder);
  const files = await appService.readDirectory(folder, 'None', ['md']);
  const entries: NoteIndexEntry[] = [];
  for (const f of files) {
    if (!f.path.toLowerCase().endsWith('.md')) continue;
    if (f.path.split(/[\\/]/).some((p) => p.startsWith('.'))) continue;
    const path = join(folder, f.path);
    try {
      const text = (await appService.readFile(path, 'None', 'text')) as string;
      entries.push(indexEntryFor(path, text));
    } catch {
      /* unreadable note: skip */
    }
  }
  return entries;
};

/** All notes in the folder, cached for a few minutes; `refresh` rereads them. */
export const getVaultIndex = (appService: AppService, folder: string, refresh = false) => {
  const hit = indexCache.get(folder);
  if (!refresh && hit && Date.now() - hit.builtAt < INDEX_MAX_AGE_MS) return hit.entries;
  const entries = buildIndex(appService, folder);
  indexCache.set(folder, { builtAt: Date.now(), entries });
  entries.catch(() => indexCache.delete(folder));
  return entries;
};

/** The book's note, or undefined when there is none or it is ambiguous. */
export const findBookNote = async (appService: AppService, folder: string, book: Book) => {
  let match = matchBookNote(book, await getVaultIndex(appService, folder));
  if (!match) match = matchBookNote(book, await getVaultIndex(appService, folder, true));
  return match;
};

export const findCandidateNotes = async (
  appService: AppService,
  folder: string,
  query: { title: string; authors?: string[]; isbn?: string },
) => rankBookNotes(query, await getVaultIndex(appService, folder, true));

export const readVaultNote = async (appService: AppService, path: string) => {
  const text = (await appService.readFile(path, 'None', 'text')) as string;
  return readNoteFields(text);
};

/** Write the properties (and the book link) into an existing note. */
export const writeVaultNote = async (
  appService: AppService,
  path: string,
  props: CitationProps,
  bookHash: string,
) => {
  const before = (await appService.readFile(path, 'None', 'text')) as string;
  const after = writeNoteFields(before, props, bookHash);
  if (after !== before) await appService.writeFile(path, 'None', after);
  indexCache.clear();
};

/** Create a note in the template's shape; never overwrites an existing file. */
export const createVaultNote = async (
  appService: AppService,
  folder: string,
  props: CitationProps,
  bookHash: string,
) => {
  await ensureScope(appService, folder);
  const base = noteFileName(props.title).replace(/\.md$/, '');
  let path = join(folder, `${base}.md`);
  for (let n = 2; await appService.exists(path, 'None'); n++)
    path = join(folder, `${base} (${n}).md`);
  await appService.writeFile(path, 'None', newNoteContent(props, bookHash));
  indexCache.clear();
  return path;
};

/** The library's current copy of a book (the reader may hold an older one). */
export const latestBook = (book: Book): Book => {
  const { library, hashIndex } = useLibraryStore.getState();
  const idx = hashIndex.get(book.hash);
  return idx !== undefined ? (library[idx] ?? book) : book;
};

/** Save properties into the book's Readest metadata. */
export const saveBookProps = async (
  envConfig: EnvConfigType,
  book: Book,
  props: CitationProps,
  source: PropsSource,
) => {
  const current = latestBook(book);
  await saveBookMetadataEdit(
    envConfig,
    current,
    metadataWithProps(current.metadata, props, source),
    current.tags ?? [],
    false,
  );
  return latestBook(current);
};

export { propsFromBook };
