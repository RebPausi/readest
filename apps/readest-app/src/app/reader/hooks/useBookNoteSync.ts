import { useCallback, useEffect, useMemo, useRef } from 'react';
import { BookNote } from '@/types/book';
import { AppService } from '@/types/system';
import { useEnv } from '@/context/EnvContext';
import { useReaderStore } from '@/store/readerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { debounce } from '@/utils/debounce';
import { eventDispatcher } from '@/utils/event';
import { findTocItemBS } from '@/services/nav';
import {
  NoteIndexEntry,
  buildManagedSection,
  indexEntryFor,
  matchBookNote,
  replaceManagedSection,
} from '@/utils/bookNoteSection';

const SYNC_DEBOUNCE_MS = 3000;
const INDEX_MAX_AGE_MS = 10 * 60 * 1000;

// One index of the book-notes folder per app session, shared by all open books.
const indexCache = new Map<string, { builtAt: number; entries: Promise<NoteIndexEntry[]> }>();

const join = (folder: string, rel: string) => `${folder}/${rel.replace(/\\/g, '/')}`;

const buildIndex = async (appService: AppService, folder: string): Promise<NoteIndexEntry[]> => {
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

const getIndex = (appService: AppService, folder: string, refresh = false) => {
  const hit = indexCache.get(folder);
  if (!refresh && hit && Date.now() - hit.builtAt < INDEX_MAX_AGE_MS) return hit.entries;
  const entries = buildIndex(appService, folder);
  indexCache.set(folder, { builtAt: Date.now(), entries });
  entries.catch(() => indexCache.delete(folder));
  return entries;
};

/**
 * Keeps the "Contents" and "Readest Highlights" sections of the book's own note
 * (in the chosen book-notes folder, e.g. the vault's Books folder) up to date:
 * once when the book opens and a few seconds after any highlight changes.
 */
export const useBookNoteSync = (bookKey: string) => {
  const { appService } = useEnv();
  const notePath = useRef<string | null | undefined>(undefined); // null = no match found
  const lastSection = useRef<string>('');
  const scopedFolder = useRef<string>('');

  const writeNow = useCallback(
    async (opts: { announce?: boolean } = {}) => {
      const vs = useReaderStore.getState().getViewSettings(bookKey);
      if (!vs?.bookNotesSyncEnabled || !vs.bookNotesFolder) return;
      if (!appService?.isDesktopApp) return;
      const { getBookData, getConfig } = useBookDataStore.getState();
      const bookData = getBookData(bookKey);
      const book = bookData?.book;
      const config = getConfig(bookKey);
      if (!book || !config) return;

      const folder = vs.bookNotesFolder.replace(/[\\/]+$/, '');
      try {
        if (scopedFolder.current !== folder) {
          await appService.allowPathsInScopes?.([folder], true);
          scopedFolder.current = folder;
          notePath.current = undefined;
        }
        if (notePath.current === undefined) {
          let match = matchBookNote(book, await getIndex(appService, folder));
          // a note may have been added since the index was built
          if (!match) match = matchBookNote(book, await getIndex(appService, folder, true));
          notePath.current = match?.path ?? null;
          if (!match && opts.announce) {
            eventDispatcher.dispatch('toast', {
              message: `No note for "${book.title}" found in the book notes folder`,
              type: 'info',
            });
          }
        }
        if (!notePath.current) return;

        const toc = bookData?.bookDoc?.toc ?? [];
        const section = buildManagedSection(config.booknotes ?? [], toc, (cfi) =>
          findTocItemBS(toc, cfi),
        );
        if (section === lastSection.current) return;
        const before = (await appService.readFile(notePath.current, 'None', 'text')) as string;
        const after = replaceManagedSection(before, section);
        if (after !== before) await appService.writeFile(notePath.current, 'None', after);
        lastSection.current = section;
        if (opts.announce) {
          eventDispatcher.dispatch('toast', {
            message: `Contents and highlights written to ${notePath.current.split(/[\\/]/).pop()}`,
            type: 'success',
          });
        }
      } catch (err) {
        console.error('Book note sync failed', err);
        notePath.current = undefined;
        eventDispatcher.dispatch('toast', {
          message: `Book note sync failed: ${String(err)}`,
          type: 'error',
        });
      }
    },
    [bookKey, appService],
  );

  const debouncedWrite = useMemo(
    () => debounce(() => void writeNow(), SYNC_DEBOUNCE_MS),
    [writeNow],
  );

  useEffect(() => {
    let prev: BookNote[] | undefined = useBookDataStore.getState().getConfig(bookKey)?.booknotes;
    const unsubscribe = useBookDataStore.subscribe((state) => {
      const next = state.getConfig(bookKey)?.booknotes;
      if (next !== prev) {
        prev = next;
        debouncedWrite();
      }
    });
    return () => {
      unsubscribe();
      debouncedWrite.cancel();
    };
  }, [bookKey, debouncedWrite]);

  const viewSettings = useReaderStore((state) => state.viewStates[bookKey]?.viewSettings);
  const enabled = viewSettings?.bookNotesSyncEnabled;
  const folder = viewSettings?.bookNotesFolder;
  const firstRun = useRef(true);
  useEffect(() => {
    if (!enabled || !folder) return;
    const announce = !firstRun.current;
    firstRun.current = false;
    lastSection.current = '';
    const timer = setTimeout(() => void writeNow({ announce }), 2000);
    return () => clearTimeout(timer);
  }, [enabled, folder, writeNow]);

  useEffect(() => () => void writeNow(), [writeNow]);
};
