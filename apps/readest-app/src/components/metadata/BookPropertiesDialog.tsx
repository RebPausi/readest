'use client';

import { useEffect, useRef, useState } from 'react';
import Dialog from '@/components/Dialog';
import { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useBookDataStore } from '@/store/bookDataStore';
import { eventDispatcher } from '@/utils/event';
import {
  CitationProps,
  DOC_TYPES,
  DocType,
  PropsSource,
  apaInText,
  apaReference,
  propsFromBook,
  propsSourceOf,
  splitAuthors,
  titleFromFileName,
} from '@/utils/bookCitation';
import { NoteIndexEntry } from '@/utils/bookNoteSection';
import {
  createVaultNote,
  findBookNote,
  findCandidateNotes,
  getVaultFolder,
  latestBook,
  readVaultNote,
  saveBookProps,
  writeVaultNote,
} from '@/services/vaultBooks';
import { guessFromFile, searchGoogleBooks } from '@/services/bookPropertiesSources';
import { OPEN_BOOK_PROPERTIES } from './PropertiesBadge';

type Choice = { label: string; detail: string; apply: () => void | Promise<void> };

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

const describe = (p: CitationProps) =>
  [p.authors.join(', '), p.publisher, p.date].filter(Boolean).join(' · ');

/**
 * The P panel: a book's citation properties, filled from the vault note, the
 * file or Google Books, and saved to both Readest and the vault note.
 */
const BookPropertiesDialog: React.FC<{ book: Book; onClose: () => void }> = ({ book, onClose }) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const [props, setProps] = useState<CitationProps>(() => propsFromBook(latestBook(book)));
  const [authorText, setAuthorText] = useState(() =>
    propsFromBook(latestBook(book)).authors.join(', '),
  );
  const [source, setSource] = useState<PropsSource | undefined>(() =>
    propsSourceOf(latestBook(book)),
  );
  const [notePath, setNotePath] = useState<string | null>(null);
  const [choices, setChoices] = useState<{ title: string; items: Choice[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const folder = appService?.isDesktopApp ? getVaultFolder() : '';
  const opened = useRef(false);

  const current = (): CitationProps => ({ ...props, authors: splitAuthors(authorText) });

  const load = (p: Partial<CitationProps>, src: PropsSource) => {
    setProps((prev) => ({ ...prev, ...p, authors: p.authors ?? prev.authors }));
    if (p.authors) setAuthorText(p.authors.join(', '));
    setSource(src);
    setChoices(null);
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  // On open: find the book's vault note; its values are the master copy.
  useEffect(() => {
    if (opened.current || !folder || !appService) return;
    opened.current = true;
    void run(_('Looking in the vault…'), async () => {
      const match = await findBookNote(appService, folder, latestBook(book));
      if (!match) return;
      setNotePath(match.path);
      const note = await readVaultNote(appService, match.path);
      if (note.props.title) load(note.props, 'vault');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, appService]);

  const update = (field: keyof CitationProps, value: string) => {
    setProps((prev) => ({ ...prev, [field]: value }));
    setSource('user');
  };

  const findInVault = () =>
    run(_('Searching the vault…'), async () => {
      if (!appService) return;
      const p = current();
      const hits: NoteIndexEntry[] = await findCandidateNotes(appService, folder, p);
      setChoices({
        title: hits.length ? _('Notes in your vault') : _('No matching notes in your vault'),
        items: hits.map((e) => ({
          label: e.title,
          detail: [e.authors.join(', '), fileName(e.path)].filter(Boolean).join(' · '),
          apply: async () => {
            const note = await readVaultNote(appService, e.path);
            setNotePath(e.path);
            load(note.props, 'vault');
          },
        })),
      });
    });

  const searchOnline = () =>
    run(_('Searching Google Books…'), async () => {
      const results = await searchGoogleBooks(current());
      setChoices({
        title: results.length ? _('Google Books') : _('Nothing found on Google Books'),
        items: results.map((r) => ({
          label: r.subtitle ? `${r.title}: ${r.subtitle}` : r.title,
          detail: describe(r),
          apply: () => load(r, 'online'),
        })),
      });
    });

  const guess = () =>
    run(_('Reading the file…'), async () => {
      const bookDoc = useBookDataStore.getState().booksData[book.hash]?.bookDoc;
      const g = await guessFromFile(latestBook(book), bookDoc);
      // fill only what is empty: a guess never replaces known values
      const cur = current();
      const fill: Partial<CitationProps> = {};
      const b = latestBook(book);
      const stem = titleFromFileName(b.originalFilename || b.sourceTitle || '').toLowerCase();
      const titleIsFileName = !!stem && titleFromFileName(cur.title).toLowerCase() === stem;
      if ((!cur.title.trim() || titleIsFileName) && g.title) fill.title = g.title;
      if (!cur.authors.length && g.authors?.length) fill.authors = g.authors;
      if (!cur.date.trim() && g.date) fill.date = g.date;
      if (!Object.keys(fill).length) {
        setMessage(_('Nothing new found in the file.'));
        return;
      }
      load(fill, 'guess');
      if (!bookDoc && book.format === 'PDF') {
        setMessage(_('Open the book to also read its first page.'));
      }
    });

  const save = (alsoCreateNote: boolean) =>
    run(_('Saving…'), async () => {
      if (!appService) return;
      const p = current();
      if (!p.title.trim()) {
        setMessage(_('A title is needed.'));
        return;
      }
      const src: PropsSource = source ?? 'user';
      const saved = await saveBookProps(envConfig, book, p, src === 'guess' ? 'guess' : src);
      let path = notePath;
      if (alsoCreateNote && folder && !path) {
        path = await createVaultNote(appService, folder, p, saved.hash);
        setNotePath(path);
      } else if (path) {
        await writeVaultNote(appService, path, p, saved.hash);
      }
      eventDispatcher.dispatch('toast', {
        type: 'success',
        message: path
          ? _('Properties saved to Readest and {{note}}', { note: fileName(path) })
          : _('Properties saved'),
      });
      onClose();
    });

  const p = current();
  const field = (key: keyof CitationProps, label: string, placeholder = '') => (
    <label className='flex flex-col gap-1'>
      <span className='text-base-content/70 text-xs'>{label}</span>
      <input
        type='text'
        className='input input-sm eink-bordered w-full'
        value={props[key] as string}
        placeholder={placeholder}
        disabled={!!busy}
        onChange={(e) => update(key, e.target.value)}
      />
    </label>
  );

  const sourceText: Record<PropsSource, string> = {
    vault: _('from your vault note'),
    user: _('edited by you'),
    online: _('from Google Books'),
    file: _('from the book file'),
    guess: _('guessed from the file, please check'),
  };

  return (
    <Dialog
      isOpen
      onClose={() => !busy && onClose()}
      title={_('Properties')}
      aboveKeyboard
      boxClassName='sm:w-[560px]! sm:max-w-[560px]! sm:h-auto! sm:max-h-[88vh]!'
    >
      <div className='flex flex-col gap-3 pb-6 pt-1'>
        <div className='text-base-content/70 flex items-center justify-between gap-2 text-xs'>
          <span>{source ? sourceText[source] : _('from the book file')}</span>
          <select
            aria-label={_('Type')}
            className='select select-sm eink-bordered'
            value={props.type}
            disabled={!!busy}
            onChange={(e) => {
              setProps((prev) => ({ ...prev, type: e.target.value as DocType }));
              setSource('user');
            }}
          >
            {DOC_TYPES.map((t) => (
              <option key={t} value={t}>
                {
                  {
                    book: _('Book'),
                    article: _('Article'),
                    manual: _('Manual'),
                    other: _('Other'),
                  }[t]
                }
              </option>
            ))}
          </select>
        </div>
        {field('title', _('Title'))}
        {field('subtitle', _('Subtitle'))}
        <label className='flex flex-col gap-1'>
          <span className='text-base-content/70 text-xs'>
            {props.type === 'manual' ? _('Company') : _('Author(s), comma separated')}
          </span>
          <input
            type='text'
            className='input input-sm eink-bordered w-full'
            value={authorText}
            disabled={!!busy}
            onChange={(e) => {
              setAuthorText(e.target.value);
              setSource('user');
            }}
          />
        </label>
        <div className='grid grid-cols-2 gap-3'>
          {field('publisher', _('Publisher'))}
          {field('date', _('Year or date'), '2011')}
        </div>
        {field('isbn', _('ISBN'))}

        <div className='bg-base-200 eink-bordered rounded-md p-2 text-xs leading-relaxed'>
          <div>
            <span className='text-base-content/60'>{_('Cites as')}: </span>
            {apaInText(p, { page: '12' })}
          </div>
          <div className='select-text'>
            <span className='text-base-content/60'>{_('Reference')}: </span>
            {apaReference(p)}
          </div>
        </div>

        <div className='text-base-content/70 text-xs'>
          {!folder
            ? _('Set a book notes folder in Settings → Reading Aids to link vault notes.')
            : notePath
              ? _('Vault note: {{note}}', { note: fileName(notePath) })
              : _('No vault note linked yet.')}
        </div>

        <div className='flex flex-wrap gap-2'>
          {folder && (
            <button
              type='button'
              className='btn btn-ghost btn-sm eink-bordered'
              disabled={!!busy}
              onClick={() => void findInVault()}
            >
              {_('Find in vault')}
            </button>
          )}
          <button
            type='button'
            className='btn btn-ghost btn-sm eink-bordered'
            disabled={!!busy}
            onClick={() => void searchOnline()}
          >
            {_('Search Google Books')}
          </button>
          <button
            type='button'
            className='btn btn-ghost btn-sm eink-bordered'
            disabled={!!busy}
            onClick={() => void guess()}
          >
            {_('Guess from file')}
          </button>
        </div>

        {choices && (
          <div className='eink-bordered flex flex-col rounded-md border border-base-300'>
            <div className='text-base-content/70 px-3 py-2 text-xs font-semibold'>
              {choices.title}
            </div>
            {choices.items.map((c, i) => (
              <button
                key={i}
                type='button'
                className='hover:bg-base-200 flex flex-col items-start border-t border-base-300 px-3 py-2 text-start'
                onClick={() => void run(_('Loading…'), async () => c.apply())}
              >
                <span className='text-sm'>{c.label}</span>
                {c.detail && <span className='text-base-content/60 text-xs'>{c.detail}</span>}
              </button>
            ))}
          </div>
        )}

        {(busy || message) && (
          <p className={busy ? 'text-base-content/70 text-sm' : 'text-error text-sm'} role='status'>
            {busy ?? message}
          </p>
        )}

        <div className='flex flex-wrap justify-end gap-2 pt-1'>
          <button
            type='button'
            className='btn btn-ghost btn-sm eink-bordered'
            disabled={!!busy}
            onClick={onClose}
          >
            {_('Cancel')}
          </button>
          {folder && !notePath && (
            <button
              type='button'
              className='btn btn-ghost btn-sm eink-bordered'
              disabled={!!busy}
              onClick={() => void save(true)}
            >
              {_('Save and create vault note')}
            </button>
          )}
          <button
            type='button'
            className='btn btn-contrast btn-sm'
            disabled={!!busy}
            onClick={() => void save(false)}
          >
            {_('Save')}
          </button>
        </div>
      </div>
    </Dialog>
  );
};

/** Listens for the P badge and shows the panel. Mounted once per page. */
export const BookPropertiesHost: React.FC = () => {
  const [book, setBook] = useState<Book | null>(null);
  useEffect(() => {
    const onOpen = (event: CustomEvent) => setBook((event.detail as { book: Book }).book);
    eventDispatcher.on(OPEN_BOOK_PROPERTIES, onOpen);
    return () => eventDispatcher.off(OPEN_BOOK_PROPERTIES, onOpen);
  }, []);
  if (!book) return null;
  return <BookPropertiesDialog key={book.hash} book={book} onClose={() => setBook(null)} />;
};

export default BookPropertiesDialog;
