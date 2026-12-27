import type { HlineStyleKind, ShapeSizeKind } from './script.types';

export interface ScriptBoxOutput {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  xloc: 'bar_index' | 'bar_time';
  bgcolor: string | null;
  borderColor: string | null;
  borderWidth: number;
  borderStyle: HlineStyleKind;
  extend: 'none' | 'left' | 'right' | 'both';
  text: string;
  textColor: string;
  textSize: ShapeSizeKind;
  deleted?: boolean;
}

export interface ScriptLabelOutput {
  id: string;
  x: number;
  y: number;
  xloc: 'bar_index' | 'bar_time';
  yloc: 'price' | 'abovebar' | 'belowbar';
  text: string;
  color: string | null;
  textColor: string;
  style: string;
  size: ShapeSizeKind;
  deleted?: boolean;
}

export interface ScriptLineOutput {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  xloc: 'bar_index' | 'bar_time';
  color: string;
  width: number;
  style: HlineStyleKind;
  extend: 'none' | 'left' | 'right' | 'both';
  deleted?: boolean;
}

export type TablePositionKind =
  | 'top_left' | 'top_center' | 'top_right'
  | 'middle_left' | 'middle_center' | 'middle_right'
  | 'bottom_left' | 'bottom_center' | 'bottom_right';

export interface ScriptTableCell {
  row: number;
  col: number;
  text: string;
  width: number;
  height: number;
  textColor: string;
  textHalign: 'left' | 'center' | 'right';
  textValign: 'top' | 'center' | 'bottom';
  textSize: ShapeSizeKind;
  bgcolor: string | null;
  tooltip: string;
  textFontFamily: 'default' | 'monospace';
  textFormatting: 'none' | 'bold' | 'italic';
  colSpan: number;
  rowSpan: number;
  mergedInto?: boolean;
}

export interface ScriptTableOutput {
  id: string;
  position: TablePositionKind;
  columns: number;
  rows: number;
  bgcolor: string | null;
  frameColor: string | null;
  frameWidth: number;
  borderColor: string | null;
  borderWidth: number;
  cells: ScriptTableCell[];
  deleted?: boolean;
}

export interface ScriptLinefillOutput {
  id: string;
  line1Id: string;
  line2Id: string;
  color: string | null;
  deleted?: boolean;
}

export interface ScriptChartPoint {
  time: number | null;
  index: number | null;
  price: number;
}

export interface ScriptPolylineOutput {
  id: string;
  points: ScriptChartPoint[];
  curved: boolean;
  closed: boolean;
  xloc: 'bar_index' | 'bar_time';
  lineColor: string | null;
  fillColor: string | null;
  lineStyle: HlineStyleKind;
  lineWidth: number;
  forceOverlay: boolean;
  deleted?: boolean;
}

export interface ScriptPlotCandlePoint {
  barIndex: number;
  time: number;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  color: string | null;
  wickColor: string | null;
  borderColor: string | null;
}

export interface ScriptPlotCandleOutput {
  id: string;
  title: string;
  isBar: boolean;
  points: ScriptPlotCandlePoint[];
}
