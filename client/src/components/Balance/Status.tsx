import type { TCreditOrderStatus } from 'librechat-data-provider';
import { STATUS_ICONS, STATUS_LABELS, STATUS_TONES } from './labels';
import useLocalize from '~/hooks/useLocalize';
import { cn } from '~/utils';

/** An order's status in words, with an icon and a tone that say the same thing. */
export default function Status({ status }: { status: TCreditOrderStatus }) {
  const localize = useLocalize();
  const Icon = STATUS_ICONS[status];
  return (
    <span className={cn('inline-flex items-center gap-1 align-bottom', STATUS_TONES[status])}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {localize(STATUS_LABELS[status])}
    </span>
  );
}
