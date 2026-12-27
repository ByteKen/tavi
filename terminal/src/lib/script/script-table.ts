import { asStr, isHandle } from './script-outputs';
import { asNum } from './script-ta';
import { ScriptFailure } from './script.types';
import type { ArgGetter, OutputCollector } from './script-outputs';
import type {
  ScriptRuntimeVal, ScriptTableCell, ScriptTableOutput, ShapeSizeKind, SrcLoc, TablePositionKind,
} from './script.types';

const MAX_TABLES_STORED = 24;
const MAX_ROWS = 100;
const MAX_COLS = 30;
const MAX_CELLS = 500;

const VALID_POSITIONS = new Set<TablePositionKind>([
  'top_left', 'top_center', 'top_right',
  'middle_left', 'middle_center', 'middle_right',
  'bottom_left', 'bottom_center', 'bottom_right',
]);

const normPos = (v: string | null): TablePositionKind =>
  (v && VALID_POSITIONS.has(v as TablePositionKind) ? (v as TablePositionKind) : 'top_right');
const normHalign = (v: string | null): 'left' | 'center' | 'right' =>
  (v === 'left' || v === 'right' ? v : 'center');
const normValign = (v: string | null): 'top' | 'center' | 'bottom' =>
  (v === 'top' || v === 'bottom' ? v : 'center');
const normSize = (v: string | null): ShapeSizeKind =>
  (v === 'tiny' || v === 'normal' || v === 'large' ? v : 'small');
const normFont = (v: string | null): 'default' | 'monospace' =>
  (v === 'monospace' ? 'monospace' : 'default');
const normFmt = (v: string | null): 'none' | 'bold' | 'italic' =>
  (v === 'bold' || v === 'italic' ? v : 'none');

function evictOverflowTable(tables: Map<string, ScriptTableOutput>, pos: TablePositionKind): void {
  if (tables.size < MAX_TABLES_STORED) return;
  for (const [k, tbl] of tables) {
    if (tbl.position === pos) { tables.delete(k); return; }
  }
  const oldest = tables.keys().next().value;
  if (oldest !== undefined) tables.delete(oldest);
}

function getOrCreateCell(tbl: ScriptTableOutput, col: number, row: number): ScriptTableCell | null {
  if (col < 0 || col >= tbl.columns || row < 0 || row >= tbl.rows) return null;
  const existing = tbl.cells.find((c) => c.col === col && c.row === row);
  if (existing) return existing;
  if (tbl.cells.length >= MAX_CELLS) return null;
  const cell: ScriptTableCell = {
    row, col, text: '', width: 0, height: 0, textColor: '#e4e6ed',
    textHalign: 'center', textValign: 'center', textSize: 'small',
    bgcolor: null, tooltip: '', textFontFamily: 'default', textFormatting: 'none',
    colSpan: 1, rowSpan: 1,
  };
  tbl.cells.push(cell);
  return cell;
}

/** Dispatches Pine `table.*` calls (`table.new`, `table.cell`, `table.cell_set_*`, `table.set_*`, `merge_cells`, `clear`, `delete`). */
export function dispatchTableCall(
  out: OutputCollector, fn: string, getArg: ArgGetter, loc: SrcLoc,
): ScriptRuntimeVal {
  if (fn === 'new') {
    const position = normPos(asStr(getArg(0, 'position')));
    const columns = Math.max(1, Math.min(MAX_COLS, Math.trunc(asNum(getArg(1, 'columns')) ?? 1)));
    const rows = Math.max(1, Math.min(MAX_ROWS, Math.trunc(asNum(getArg(2, 'rows')) ?? 1)));
    evictOverflowTable(out.tables, position);
    const id = `tb_${out.nextObjId++}`;
    out.tables.set(id, {
      id, position, columns, rows,
      bgcolor: asStr(getArg(3, 'bgcolor')),
      frameColor: asStr(getArg(4, 'frame_color')),
      frameWidth: Math.max(0, Math.min(4, Math.round(asNum(getArg(5, 'frame_width')) ?? 0))),
      borderColor: asStr(getArg(6, 'border_color')),
      borderWidth: Math.max(0, Math.min(4, Math.round(asNum(getArg(7, 'border_width')) ?? 0))),
      cells: [],
    });
    return { __handle: id, handleKind: 'table' };
  }

  const h = getArg(0, 'table_id', 'id');
  const tbl = isHandle(h) && h.handleKind === 'table' ? out.tables.get(h.__handle) : undefined;
  if (!tbl || !isHandle(h)) return null;

  if (fn === 'delete') { tbl.deleted = true; out.tables.delete(h.__handle); return null; }
  if (fn === 'set_position') { tbl.position = normPos(asStr(getArg(1, 'position'))); return null; }
  if (fn === 'set_bgcolor') { tbl.bgcolor = asStr(getArg(1, 'bgcolor', 'color')); return null; }
  if (fn === 'set_frame_color') { tbl.frameColor = asStr(getArg(1, 'frame_color', 'color')); return null; }
  if (fn === 'set_frame_width') { const w = asNum(getArg(1, 'frame_width', 'width')); if (w !== null) tbl.frameWidth = Math.max(0, Math.min(4, Math.round(w))); return null; }
  if (fn === 'set_border_color') { tbl.borderColor = asStr(getArg(1, 'border_color', 'color')); return null; }
  if (fn === 'set_border_width') { const w = asNum(getArg(1, 'border_width', 'width')); if (w !== null) tbl.borderWidth = Math.max(0, Math.min(4, Math.round(w))); return null; }

  if (fn === 'clear') {
    const c1 = Math.max(0, Math.trunc(asNum(getArg(1, 'start_column')) ?? 0));
    const r1 = Math.max(0, Math.trunc(asNum(getArg(2, 'start_row')) ?? 0));
    const c2 = Math.min(tbl.columns - 1, Math.trunc(asNum(getArg(3, 'end_column')) ?? c1));
    const r2 = Math.min(tbl.rows - 1, Math.trunc(asNum(getArg(4, 'end_row')) ?? r1));
    const minC = Math.min(c1, c2), maxC = Math.max(c1, c2);
    const minR = Math.min(r1, r2), maxR = Math.max(r1, r2);
    tbl.cells = tbl.cells.filter((c) => c.col < minC || c.col > maxC || c.row < minR || c.row > maxR);
    return null;
  }

  if (fn === 'merge_cells') {
    const c1 = Math.max(0, Math.min(tbl.columns - 1, Math.trunc(asNum(getArg(1, 'start_column')) ?? 0)));
    const r1 = Math.max(0, Math.min(tbl.rows - 1, Math.trunc(asNum(getArg(2, 'start_row')) ?? 0)));
    const c2 = Math.max(c1, Math.min(tbl.columns - 1, Math.trunc(asNum(getArg(3, 'end_column')) ?? c1)));
    const r2 = Math.max(r1, Math.min(tbl.rows - 1, Math.trunc(asNum(getArg(4, 'end_row')) ?? r1)));
    const anchor = getOrCreateCell(tbl, c1, r1);
    if (!anchor) return null;
    anchor.colSpan = c2 - c1 + 1;
    anchor.rowSpan = r2 - r1 + 1;
    anchor.mergedInto = false;
    for (let r = r1; r <= r2; r += 1) {
      for (let c = c1; c <= c2; c += 1) {
        if (r === r1 && c === c1) continue;
        const covered = getOrCreateCell(tbl, c, r);
        if (covered) { covered.mergedInto = true; covered.colSpan = 1; covered.rowSpan = 1; }
      }
    }
    return null;
  }

  const col = Math.trunc(asNum(getArg(1, 'column')) ?? -1);
  const row = Math.trunc(asNum(getArg(2, 'row')) ?? -1);
  const cell = getOrCreateCell(tbl, col, row);
  if (!cell) return null;

  if (fn === 'cell') {
    const rawTxt = getArg(3, 'text');
    if (rawTxt !== undefined) cell.text = rawTxt === null ? '' : String(rawTxt);
    const w = asNum(getArg(4, 'width')); if (w !== null) cell.width = Math.max(0, w);
    const ht = asNum(getArg(5, 'height')); if (ht !== null) cell.height = Math.max(0, ht);
    const tc = asStr(getArg(6, 'text_color')); if (tc) cell.textColor = tc;
    const ha = asStr(getArg(7, 'text_halign')); if (ha) cell.textHalign = normHalign(ha);
    const va = asStr(getArg(8, 'text_valign')); if (va) cell.textValign = normValign(va);
    const sz = asStr(getArg(9, 'text_size')); if (sz) cell.textSize = normSize(sz);
    const bg = getArg(10, 'bgcolor'); if (bg !== undefined) cell.bgcolor = asStr(bg);
    const tip = asStr(getArg(11, 'tooltip')); if (tip !== null) cell.tooltip = tip;
    const ff = asStr(getArg(12, 'text_font_family')); if (ff) cell.textFontFamily = normFont(ff);
    const fmt = asStr(getArg(13, 'text_formatting')); if (fmt) cell.textFormatting = normFmt(fmt);
    return null;
  }

  switch (fn) {
    case 'cell_set_text': { const v = getArg(3, 'text'); cell.text = v === null || v === undefined ? '' : String(v); return null; }
    case 'cell_set_bgcolor': cell.bgcolor = asStr(getArg(3, 'bgcolor', 'color')); return null;
    case 'cell_set_text_color': { const c = asStr(getArg(3, 'text_color', 'color')); if (c) cell.textColor = c; return null; }
    case 'cell_set_text_halign': cell.textHalign = normHalign(asStr(getArg(3, 'text_halign', 'halign'))); return null;
    case 'cell_set_text_valign': cell.textValign = normValign(asStr(getArg(3, 'text_valign', 'valign'))); return null;
    case 'cell_set_text_size': cell.textSize = normSize(asStr(getArg(3, 'text_size', 'size'))); return null;
    case 'cell_set_text_font_family': cell.textFontFamily = normFont(asStr(getArg(3, 'text_font_family', 'font_family'))); return null;
    case 'cell_set_text_formatting': cell.textFormatting = normFmt(asStr(getArg(3, 'text_formatting', 'formatting'))); return null;
    case 'cell_set_tooltip': cell.tooltip = asStr(getArg(3, 'tooltip')) ?? ''; return null;
    case 'cell_set_width': { const w = asNum(getArg(3, 'width')); if (w !== null) cell.width = Math.max(0, w); return null; }
    case 'cell_set_height': { const ht = asNum(getArg(3, 'height')); if (ht !== null) cell.height = Math.max(0, ht); return null; }
    default: throw new ScriptFailure(`Unsupported table.${fn}()`, loc.line, loc.col);
  }
}

/** Keeps at most one visible table per corner position (latest wins, matching TradingView). */
export function collectFinalTables(tables: Map<string, ScriptTableOutput>): ScriptTableOutput[] {
  const byPos = new Map<TablePositionKind, ScriptTableOutput>();
  for (const tbl of tables.values()) {
    if (tbl.deleted) continue;
    if (tbl.cells.length === 0 && !tbl.bgcolor && !tbl.frameColor) continue;
    byPos.set(tbl.position, tbl);
  }
  return [...byPos.values()];
}
