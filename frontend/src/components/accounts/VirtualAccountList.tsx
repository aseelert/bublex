import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type UIEvent } from 'react';
import { List, type ListImperativeAPI, type RowComponentProps } from 'react-window';
import type { Account } from '../../types';
import { rowOffsets, stickyHeaderAt, type GroupedRow } from '../../utils/layout/listWindow';

/**
 * Windowed rows for the accounts sidebar (expanded list with region headers, and the narrow
 * icon rail). Only the visible rows are mounted. Used from `VIRTUALIZE_THRESHOLD` accounts on;
 * smaller lists keep the plain markup. Row heights are fixed so the math stays exact.
 */

interface VirtualAccountListProps {
  rows: GroupedRow<Account>[];
  headerHeight: number;
  itemHeight: number;
  renderHeader?: (row: Extract<GroupedRow<Account>, { kind: 'header' }>) => ReactNode;
  renderItem: (account: Account) => ReactNode;
}

type RowProps = Pick<VirtualAccountListProps, 'rows' | 'renderHeader' | 'renderItem'>;

function RowComponent({ index, style, ariaAttributes, rows, renderHeader, renderItem }: RowComponentProps<RowProps>): ReactElement {
  const row = rows[index];
  return (
    <div style={style} {...ariaAttributes}>
      {row.kind === 'header' ? renderHeader?.(row) : renderItem(row.item)}
    </div>
  );
}

const MemoRow = memo(RowComponent) as typeof RowComponent;

export default function VirtualAccountList({ rows, headerHeight, itemHeight, renderHeader, renderItem }: VirtualAccountListProps) {
  const heightOf = useCallback(
    (index: number) => (rows[index].kind === 'header' ? headerHeight : itemHeight),
    [rows, headerHeight, itemHeight],
  );
  const { offsets } = useMemo(() => rowOffsets(rows.length, heightOf), [rows.length, heightOf]);
  const [sticky, setSticky] = useState<{ index: number; translateY: number } | null>(null);

  const rowProps = useMemo<RowProps>(() => ({ rows, renderHeader, renderItem }), [rows, renderHeader, renderItem]);

  const updateSticky = useCallback(
    (scrollTop: number) => {
      if (!renderHeader) return;
      const next = stickyHeaderAt(rows, offsets, scrollTop, headerHeight);
      setSticky(prev =>
        prev?.index === next?.index && prev?.translateY === next?.translateY ? prev : next,
      );
    },
    [rows, offsets, headerHeight, renderHeader],
  );

  const handleScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => updateSticky(event.currentTarget.scrollTop),
    [updateSticky],
  );

  // Rows change without a scroll event (collapsing a region, filtering): refresh the sticky header.
  const listRef = useRef<ListImperativeAPI>(null);
  useEffect(() => {
    const element = listRef.current?.element;
    if (element) updateSticky(element.scrollTop);
  }, [updateSticky]);

  // The sticky header can point past the end after rows shrink (collapsing a region, filtering).
  const stickyRow = sticky && sticky.index < rows.length ? rows[sticky.index] : null;

  return (
    <List
      listRef={listRef}
      className="flex-1 min-h-0"
      style={{ height: '100%' }}
      rowCount={rows.length}
      rowHeight={heightOf}
      rowComponent={MemoRow}
      rowProps={rowProps}
      overscanCount={6}
      onScroll={handleScroll}
    >
      {stickyRow && stickyRow.kind === 'header' && renderHeader && (
        // Zero-height sticky anchor: the header floats over the rows and is pushed out by the next one.
        <div style={{ position: 'sticky', top: 0, height: 0, zIndex: 20 }}>
          <div style={{ height: headerHeight, transform: `translateY(${sticky!.translateY}px)` }}>
            {renderHeader(stickyRow)}
          </div>
        </div>
      )}
    </List>
  );
}
