import { useEffect, useState } from 'react';
import { getDataWindowSnapshot, subscribeDataWindow } from '@/lib/market/chart-data-window-bus';
import type { ScriptTableCell, ScriptTableOutput, ShapeSizeKind, TablePositionKind } from '@/lib/script/script.types';

const POSITION_CLASSES: Record<TablePositionKind, string> = {
  top_left: 'top-14 left-3',
  top_center: 'top-14 left-1/2 -translate-x-1/2',
  top_right: 'top-3 right-[78px]',
  middle_left: 'top-1/2 left-3 -translate-y-1/2',
  middle_center: 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
  middle_right: 'top-1/2 right-[78px] -translate-y-1/2',
  bottom_left: 'bottom-9 left-3',
  bottom_center: 'bottom-9 left-1/2 -translate-x-1/2',
  bottom_right: 'bottom-9 right-[78px]',
};

const TEXT_SIZE_PX: Record<ShapeSizeKind, string> = {
  tiny: '9.5px',
  small: '11px',
  normal: '12.5px',
  large: '14.5px',
};

const VALIGN_CSS: Record<ScriptTableCell['textValign'], 'top' | 'middle' | 'bottom'> = {
  top: 'top',
  center: 'middle',
  bottom: 'bottom',
};

function renderTableGrid(tbl: ScriptTableOutput) {
  const cellMap = new Map<string, ScriptTableCell>();
  let maxRow = -1;
  let maxCol = -1;
  for (const c of tbl.cells) {
    cellMap.set(`${c.row}:${c.col}`, c);
    if (!c.mergedInto && (c.text !== '' || c.bgcolor !== null || c.colSpan > 1 || c.rowSpan > 1)) {
      maxRow = Math.max(maxRow, c.row + c.rowSpan - 1);
      maxCol = Math.max(maxCol, c.col + c.colSpan - 1);
    }
  }
  const rowCount = maxRow >= 0 ? Math.min(tbl.rows, maxRow + 1) : 0;
  const colCount = maxCol >= 0 ? Math.min(tbl.columns, maxCol + 1) : 0;
  if (rowCount === 0 || colCount === 0) return null;

  const frameStyle = tbl.frameWidth > 0 && tbl.frameColor
    ? `${tbl.frameWidth}px solid ${tbl.frameColor}`
    : '1px solid rgba(255, 255, 255, 0.08)';
  const cellBorder = tbl.borderWidth > 0 && tbl.borderColor
    ? `${tbl.borderWidth}px solid ${tbl.borderColor}`
    : undefined;

  return (
    <div
      key={tbl.id}
      className={`pointer-events-none absolute ${POSITION_CLASSES[tbl.position]} max-w-[44%] overflow-hidden rounded-[5px] shadow-md backdrop-blur-[3px]`}
      style={{
        backgroundColor: tbl.bgcolor ?? 'rgba(14, 16, 22, 0.82)',
        border: frameStyle,
      }}
    >
      <table className="border-collapse">
        <tbody>
          {Array.from({ length: rowCount }, (_, r) => (
            <tr key={r}>
              {Array.from({ length: colCount }, (_, c) => {
                const cell = cellMap.get(`${r}:${c}`);
                if (cell?.mergedInto) return null;
                if (!cell) {
                  return (
                    <td
                      key={c}
                      className="px-2 py-1"
                      style={{ border: cellBorder }}
                    />
                  );
                }
                const fontClass = cell.textFontFamily === 'monospace' ? 'font-num' : 'font-sans';
                const fmtClass = cell.textFormatting === 'bold'
                  ? 'font-semibold'
                  : cell.textFormatting === 'italic' ? 'italic' : 'font-normal';
                return (
                  <td
                    key={c}
                    colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                    rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                    title={cell.tooltip || undefined}
                    className={`px-2 py-1 leading-tight whitespace-pre-wrap ${fontClass} ${fmtClass}`}
                    style={{
                      backgroundColor: cell.bgcolor ?? undefined,
                      color: cell.textColor,
                      textAlign: cell.textHalign,
                      verticalAlign: VALIGN_CSS[cell.textValign],
                      fontSize: TEXT_SIZE_PX[cell.textSize],
                      border: cellBorder,
                      minWidth: cell.width > 0 ? `${Math.min(280, Math.round(cell.width * 6))}px` : undefined,
                      height: cell.height > 0 ? `${Math.min(140, Math.round(cell.height * 6))}px` : undefined,
                    }}
                  >
                    {cell.text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Renders active Pine `table.*` corner HUD overlays cleanly inside the main chart pane. */
export function ChartScriptTablesOverlay() {
  const [tables, setTables] = useState<ScriptTableOutput[]>(() => getDataWindowSnapshot().scriptTables);

  useEffect(() => {
    let prev = getDataWindowSnapshot().scriptTables;
    setTables(prev);
    return subscribeDataWindow(() => {
      const next = getDataWindowSnapshot().scriptTables;
      if (next !== prev) {
        prev = next;
        setTables(next);
      }
    });
  }, []);

  if (tables.length === 0) return null;

  return (
    <div aria-label="Script HUD tables" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {tables.map(renderTableGrid)}
    </div>
  );
}
