import { useCallback, useEffect, useMemo, useRef } from 'react';
import { BookNote } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useReaderStore } from '@/store/readerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { debounce } from '@/utils/debounce';
import { eventDispatcher } from '@/utils/event';
import { findTocItemBS } from '@/services/nav';
import { buildManagedSection, replaceManagedSection } from '@/utils/bookNoteSection';
import { CitationProps, propsFromBook, sameProps } from '@/utils/bookCitation';
import {
  findBookNote,
  latestBook,
  normFolder,
  readVaultNote,
  saveBookProps,
  writeVaultNote,
} from '@/services/vaultBooks';
import { buildCitations } from '@/utils/citationLocator';

const SYNC_DEBOUNCE_MS = 3000;

/**
 * Keeps the "Contents" and "Readest Highlights" sections of the book's own note
 * (in the chosen book-notes folder, e.g. the vault's Books folder) up to date:
 * once when the book opens and a few seconds after any highlight changes.
 */
export const useBookNoteSync = (bookKey: string) => {
  const { envConfig, appService } = useEnv();
  const propsSynced = useRef(false);
  const notePath = useRef<string | null | undefined>(undefined); // null = no match found
  const lastSection = useRef<string>('');
  const scopedFolder = useRef<string>('');

  const writeNow = useCallback(
    async (opts: { announce?: boolean } = {}) => {
      const vs = useReaderStore.getState().getViewSettings(bookKey);
      if (!vs?.bookNotesFolder) return;
      if (!appService?.isDesktopApp) return;
      const { getBookData, getConfig } = useBookDataStore.getState();
      const bookData = getBookData(bookKey);
      const config = getConfig(bookKey);
      if (!bookData?.book || !config) return;
      let book = latestBook(bookData.book);

      const folder = normFolder(vs.bookNotesFolder);
      try {
        if (scopedFolder.current !== folder) {
          scopedFolder.current = folder;
          notePath.current = undefined;
          propsSynced.current = false;
        }
        if (notePath.current === undefined) {
          const match = await findBookNote(appService, folder, book);
          notePath.current = match?.path ?? null;
          if (!match && opts.announce) {
            eventDispatcher.dispatch('toast', {
              message: `No note for "${book.title}" found in the book notes folder`,
              type: 'info',
            });
          }
        }
        if (!notePath.current) return;

        // The vault note is the master copy of the book's properties.
        if (!propsSynced.current) {
          propsSynced.current = true;
          const note = await readVaultNote(appService, notePath.current);
          const fromNote: CitationProps = { ...note.props };
          if (fromNote.title && !sameProps(fromNote, propsFromBook(book))) {
            book = await saveBookProps(envConfig, book, fromNote, 'vault');
          }
          if (note.readest !== book.hash) {
            await writeVaultNote(appService, notePath.current, propsFromBook(book), book.hash);
          }
        }
        if (!vs.bookNotesSyncEnabled) return;

        const toc = bookData?.bookDoc?.toc ?? [];
        const booknotes = config.booknotes ?? [];
        const cite = bookData.bookDoc
          ? await buildCitations(bookData.bookDoc, book, booknotes, (cfi) =>
              findTocItemBS(toc, cfi),
            )
          : undefined;
        const section = buildManagedSection(booknotes, toc, (cfi) => findTocItemBS(toc, cfi), cite);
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
    [bookKey, envConfig, appService],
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

  const viewSettings = useReaderStore((state) => state.viewStates?.[bookKey]?.viewSettings);
  const enabled = viewSettings?.bookNotesSyncEnabled;
  const folder = viewSettings?.bookNotesFolder;
  const firstRun = useRef(true);
  useEffect(() => {
    if (!folder) return;
    const announce = !firstRun.current;
    firstRun.current = false;
    lastSection.current = '';
    const timer = setTimeout(() => void writeNow({ announce }), 2000);
    return () => clearTimeout(timer);
  }, [enabled, folder, writeNow]);

  useEffect(() => () => void writeNow(), [writeNow]);
};
