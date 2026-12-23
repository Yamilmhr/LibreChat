import { memo, useMemo, Fragment } from 'react';
import type { NamedExoticComponent, ReactElement } from 'react';
import type { TMessage } from 'librechat-data-provider';
import type { ThreadMessageProps } from '../../../react/messages/types';
import type { ThreadRow } from '../../../core/thread';
import { dayBreaks, messageDay } from '../time';
import DayDivider from '../DayDivider';
import Row from './Row';

/**
 * Day keys by message identity. Settled rows keep their cached message across the frames of a
 * reply, so a frame computes the key of the streaming row only, not of the whole thread.
 */
const days = new WeakMap<TMessage, string | null>();

function rowDay(row: ThreadRow): string | null {
  const cached = days.get(row.source);
  if (cached !== undefined) {
    return cached;
  }
  const day = messageDay(row.message.createdAt);
  days.set(row.source, day);
  return day;
}

type ListProps = Pick<ThreadMessageProps, 'currentEditId' | 'setCurrentEditId'> & {
  rows: ThreadRow[];
};

/**
 * Flat thread renderer. Rows are keyed by position, exactly the reconciliation
 * the recursive renderer relied on: message ids change across the streaming
 * lifecycle, while a row's position does not, so the streaming row keeps its
 * component instance and a sibling switch reuses the instances below it.
 *
 * A day divider opens each calendar day once the thread spans several. It holds a fixed slot
 * ahead of its row (empty when there is no divider), so a divider appearing never moves the row
 * to another position among its fragment's children and never remounts it.
 */
function List({ rows, currentEditId, setCurrentEditId }: ListProps): ReactElement {
  const breaks = useMemo(() => dayBreaks(rows.map(rowDay)), [rows]);
  return (
    <>
      {rows.map((row, index) => (
        <Fragment key={row.depth}>
          {breaks[index] ? <DayDivider value={row.message.createdAt} /> : null}
          <Row row={row} currentEditId={currentEditId} setCurrentEditId={setCurrentEditId} />
        </Fragment>
      ))}
    </>
  );
}

const MemoizedList: NamedExoticComponent<ListProps> = memo(List);

export default MemoizedList;
