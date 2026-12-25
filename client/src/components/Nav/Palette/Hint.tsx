import { useSetAtom } from 'jotai';
import { Search } from 'lucide-react';
import { useShortcutAriaKey, useShortcutDisplay } from '~/hooks/useKeyboardShortcuts';
import { paletteOpenAtom } from './state';
import { useLocalize } from '~/hooks';

/**
 * Opens the palette and shows the keys that do. Beside the chat search field it is only the keys;
 * where the server has no chat search it takes the field's place, so there is one to click.
 */
export default function Hint({ wide = false }: { wide?: boolean }) {
  const localize = useLocalize();
  const setOpen = useSetAtom(paletteOpenAtom);
  const keys = useShortcutDisplay('openPalette');
  const ariaKeys = useShortcutAriaKey('openPalette');
  if (!wide && keys === '') {
    return null;
  }

  const label = localize('com_ui_palette');
  const chord = keys !== '' && (
    <kbd dir="ltr" className="shrink-0 font-sans text-xs font-medium">
      {keys}
    </kbd>
  );
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-haspopup="dialog"
      aria-keyshortcuts={ariaKeys}
      onClick={() => setOpen(true)}
      className={
        wide
          ? 'bg-surface-search text-text-secondary hover:text-text-primary focus-visible:ring-focus-control flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg ps-2.5 pe-2 text-sm focus-visible:ring-2 focus-visible:outline-hidden'
          : 'text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:ring-focus-control ms-1 h-9 shrink-0 rounded-lg px-2 focus-visible:ring-2 focus-visible:outline-hidden'
      }
    >
      {wide && (
        <>
          <Search className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-start">{localize('com_ui_search')}</span>
        </>
      )}
      {chord}
    </button>
  );
}
