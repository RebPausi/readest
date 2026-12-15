import clsx from 'clsx';
import { Book } from '@/types/book';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { badgeState } from '@/utils/bookCitation';
import { useLibraryStore } from '@/store/libraryStore';

export const OPEN_BOOK_PROPERTIES = 'open-book-properties';

export const openBookProperties = (book: Book) =>
  void eventDispatcher.dispatch(OPEN_BOOK_PROPERTIES, { book });

/**
 * The "P" button on a book cover: opens the book's citation properties.
 * Green = complete, amber = guessed (worth a check), grey = missing.
 */
const PropertiesBadge: React.FC<{ book: Book; className?: string }> = ({ book, className }) => {
  const _ = useTranslation();
  // the library's copy is the one a save updates
  const live = useLibraryStore((s) => {
    const i = s.hashIndex.get(book.hash);
    return i !== undefined ? s.library[i] : undefined;
  });
  const state = badgeState(live ?? book);
  const label =
    state === 'complete'
      ? _('Properties: complete')
      : state === 'guessed'
        ? _('Properties: guessed, check them')
        : _('Properties: missing');
  const stop = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };
  return (
    <button
      type='button'
      title={label}
      aria-label={label}
      className={clsx(
        'eink-bordered flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold leading-none shadow-sm',
        state === 'complete' && 'bg-success text-success-content',
        state === 'guessed' && 'bg-warning text-warning-content',
        state === 'missing' && 'bg-base-300 text-base-content/70',
        className,
      )}
      onPointerDown={stop}
      onPointerUp={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      onContextMenu={stop}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        openBookProperties(live ?? book);
      }}
    >
      P
    </button>
  );
};

export default PropertiesBadge;
