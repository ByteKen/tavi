import { describe, expect, it } from 'vitest';
import { getSymbolSpec } from '@/constants/symbols';
import { evaluateScript } from '@/lib/script/script-runtime';
import { validatePineScriptLocally } from '@/lib/script/script-validate-utils';
import type { Bar } from '@/lib/market/market.types';

function makeBars(count: number, startSec = 1_704_067_200, stepSec = 3600): Bar[] {
  const bars: Bar[] = [];
  let px = 100;
  for (let i = 0; i < count; i += 1) {
    const delta = Math.sin(i * 0.45) * 2.5 + (i % 3 === 0 ? 1.2 : -0.4);
    const open = px;
    const close = Number((px + delta).toFixed(4));
    const high = Number((Math.max(open, close) + 1.5).toFixed(4));
    const low = Number((Math.min(open, close) - 1.2).toFixed(4));
    bars.push({ time: startSec + i * stepSec, open, high, low, close, volume: 100 + (i % 7) * 25 });
    px = close;
  }
  return bars;
}

describe('Phase 3: Core Pine v5/v6 language, sessions, tables, and stdlib', () => {
  it('supports while, for-in, [idx, item] destructuring, break, continue, and function-scoped var', () => {
    const bars = makeBars(8);
    const code = `//@version=5
indicator("Control Flow & Scoped Var", overlay=true)
counter(step) =>
    var int total = 0
    total := total + step
    total

c1 = counter(1)
c10 = counter(10)

arr = array.from(2, 5, 8, 11, 14)
sumEven = 0
for [idx, val] in arr
    if val % 2 != 0
        continue
    if idx >= 4
        break
    sumEven += val + idx

wCount = 0
wAcc = 0
while wCount < 10
    wCount += 1
    if wCount == 3
        continue
    if wCount > 5
        break
    wAcc += wCount

itemSum = 0
for x in arr
    itemSum += x

plot(c1, "C1")
plot(c10, "C10")
plot(sumEven, "SumEven")
plot(wAcc, "WhileAcc")
plot(itemSum, "ItemSum")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '1H', mintick: 0.01 });
    expect(res.ok).toBe(true);
    const lastOf = (title: string) => res.plots.find((p) => p.title === title)?.points[bars.length - 1]?.value;
    // Call site 1 increments by 1 across 8 bars; call site 2 increments by 10 independently.
    expect(lastOf('C1')).toBe(8);
    expect(lastOf('C10')).toBe(80);
    // idx=0 val=2 (2+0), idx=1 val=5 skip, idx=2 val=8 (8+2), idx=3 val=11 skip, idx=4 break => 12.
    expect(lastOf('SumEven')).toBe(12);
    // 1 + 2 + (skip 3) + 4 + 5 => 12.
    expect(lastOf('WhileAcc')).toBe(12);
    expect(lastOf('ItemSum')).toBe(40);

    const badBreak = evaluateScript('indicator("Bad")\nbreak\n', bars, { symbol: 'GOLD', timeframe: '1H', mintick: 0.01 });
    expect(badBreak.ok).toBe(false);
    expect(badBreak.error?.message).toContain('outside of a loop');
  });

  it('handles DST-aware America/New_York sessions, overnight sessions, timestamp, time_close, and timeframe.change', () => {
    // 2024-01-15 (Monday, EST = UTC-5): 14:30 UTC is 09:30 NY (inside 0930-1600:23456), 13:30 UTC is 08:30 NY (outside).
    // 2024-07-15 (Monday, EDT = UTC-4): 13:30 UTC is 09:30 NY (inside 0930-1600:23456), 12:30 UTC is 08:30 NY (outside).
    const mkBar = (iso: string): Bar => ({
      time: Math.floor(Date.parse(iso) / 1000), open: 100, high: 101, low: 99, close: 100.5, volume: 50,
    });
    const bars: Bar[] = [
      mkBar('2024-01-15T13:30:00Z'), // 08:30 EST -> outside NY RTH
      mkBar('2024-01-15T14:30:00Z'), // 09:30 EST -> inside NY RTH
      mkBar('2024-07-15T12:30:00Z'), // 08:30 EDT -> outside NY RTH, new day & week
      mkBar('2024-07-15T13:30:00Z'), // 09:30 EDT -> inside NY RTH
      mkBar('2024-07-15T23:00:00Z'), // 23:00 UTC -> inside overnight 2200-0600 UTC
    ];
    const code = `//@version=5
indicator("Sessions & Time", overlay=true)
inNy = not na(time(timeframe.period, "0930-1600:23456", "America/New_York"))
inNight = not na(time(timeframe.period, "2200-0600", "UTC"))
nyHr = hour(time, "America/New_York")
dayChg = timeframe.change("D")
wkChg = timeframe.change("W")
tfSec = timeframe.in_seconds("4H")
tsDiff = (time_close - time) / 1000
janTs = timestamp("America/New_York", 2024, 1, 15, 9, 30, 0)
plot(inNy ? 1 : 0, "InNY")
plot(inNight ? 1 : 0, "InNight")
plot(nyHr, "NYHour")
plot(dayChg ? 1 : 0, "DayChg")
plot(wkChg ? 1 : 0, "WkChg")
plot(tfSec, "TfSec")
plot(tsDiff, "CloseDiff")
plot(janTs == time ? 1 : 0, "TsMatch")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '1H', mintick: 0.01 });
    expect(res.ok).toBe(true);
    const series = (title: string) => res.plots.find((p) => p.title === title)?.points.map((pt) => pt.value);
    expect(series('InNY')).toEqual([0, 1, 0, 1, 0]);
    expect(series('InNight')).toEqual([0, 0, 0, 0, 1]);
    expect(series('NYHour')).toEqual([8, 9, 8, 9, 19]);
    expect(series('DayChg')).toEqual([0, 0, 1, 0, 0]);
    expect(series('WkChg')).toEqual([0, 0, 1, 0, 0]);
    expect(series('TfSec')?.[0]).toBe(14_400);
    expect(series('CloseDiff')?.[0]).toBe(3600);
    expect(series('TsMatch')).toEqual([0, 1, 0, 0, 0]);
  });

  it('builds and mutates table.* HUD overlays including merge_cells, setters, clear, and zero static warnings', () => {
    const bars = makeBars(10);
    const code = `//@version=5
indicator("HUD Table", overlay=true)
var table hud = table.new(position.top_right, 2, 3, bgcolor=color.new(color.black, 20), frame_color=color.gray, frame_width=1, border_width=1, border_color=color.new(color.white, 80))
if barstate.islast
    table.cell(hud, 0, 0, "Dashboard", text_color=color.white, text_formatting=text.format_bold)
    table.merge_cells(hud, 0, 0, 1, 0)
    hud.cell(0, 1, "Close", text_halign=text.align_left)
    hud.cell(1, 1, str.tostring(close, "#.##"), text_font_family=font.family_monospace)
    table.cell(hud, 0, 2, "Drop")
    table.clear(hud, 0, 2, 1, 2)
    table.cell_set_text_color(hud, 1, 1, color.lime)
    table.cell_set_bgcolor(hud, 1, 1, color.new(color.green, 80))
plot(close, "C")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '1H', mintick: 0.01 });
    expect(res.ok).toBe(true);
    expect(res.tables?.length).toBe(1);
    const tbl = res.tables![0];
    expect(tbl.position).toBe('top_right');
    expect(tbl.frameWidth).toBe(1);
    const header = tbl.cells.find((c) => c.row === 0 && c.col === 0);
    const merged = tbl.cells.find((c) => c.row === 0 && c.col === 1);
    const valCell = tbl.cells.find((c) => c.row === 1 && c.col === 1);
    expect(header?.colSpan).toBe(2);
    expect(header?.textFormatting).toBe('bold');
    expect(merged?.mergedInto).toBe(true);
    expect(valCell?.textFontFamily).toBe('monospace');
    expect(valCell?.textColor).toBe('#00e676');
    expect(tbl.cells.find((c) => c.row === 2)).toBeUndefined();

    const validation = validatePineScriptLocally({
      code, bars, symbol: 'GOLD', timeframe: '1H', spec: getSymbolSpec('GOLD'), runBacktest: false,
    });
    expect(validation.ok).toBe(true);
    expect(validation.warnings.some((w) => w.includes('table.'))).toBe(false);
    expect(validation.outputs?.tables).toBe(1);
  });

  it('evaluates Phase 3 array.*, str.*, and ta.* additions including period-anchored VWAP bands', () => {
    const bars = makeBars(40, 1_704_067_200, 3600);
    const code = `//@version=5
indicator("Stdlib Phase 3", overlay=false)
a = array.from(30.0, 10.0, 20.0, 40.0)
idxOrd = array.sort_indices(a, order.ascending)
array.sort(a, order.ascending)
sl = array.slice(a, 1, 3)
med = array.median(a)
p75 = array.percentile_linear_interpolation(a, 75)
sd = array.stdev(a)
bs = array.binary_search(a, 30.0)
bsL = array.binary_search_leftmost(a, 25.0)
bsR = array.binary_search_rightmost(a, 25.0)
joined = array.join(sl, "|")
parts = str.split("EUR/USD/GOLD", "/")
rep = str.replace_all("a-b-c", "-", "_")
sub = str.substring("TaviEngine", 4, 10)
numVal = str.tonumber("42.5")
fmtTime = str.format_time(timestamp(2024, 1, 15, 14, 30, 0), "yyyy-MM-dd HH:mm", "America/New_York")
fmtOk = fmtTime == "2024-01-15 09:30" and str.startswith(joined, "20") and str.endswith(sub, "Engine") and str.pos(rep, "_") == 1 and array.size(parts) == 3

almaV = ta.alma(close, 9, 0.85, 6)
wprV = ta.wpr(14)
tsiV = ta.tsi(close, 5, 10)
cmoV = ta.cmo(close, 9)
corrV = ta.correlation(close, close, 10)
prV = ta.percentrank(close, 10)
kcwV = ta.kcw(close, 10, 1.5, true)
swmaV = ta.swma(close)
tmedV = ta.median(close, 5)
[vw, vwUp, vwDn] = ta.vwap(hlc3, timeframe.change("D"), 1.0)

plot(array.get(idxOrd, 0), "MinOrigIdx")
plot(med, "ArrMed")
plot(p75, "ArrP75")
plot(sd, "ArrSd")
plot(bs, "BS")
plot(bsL, "BSL")
plot(bsR, "BSR")
plot(numVal, "StrNum")
plot(fmtOk ? 1 : 0, "StrOk")
plot(almaV, "ALMA")
plot(wprV, "WPR")
plot(tsiV, "TSI")
plot(cmoV, "CMO")
plot(corrV, "Corr")
plot(prV, "PRank")
plot(kcwV, "KCW")
plot(swmaV, "SWMA")
plot(tmedV, "TMed")
plot(vwUp - vwDn, "VwapSpread")
plot(vw, "VWAP")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '1H', mintick: 0.01 });
    expect(res.ok).toBe(true);
    const last = (title: string) => res.plots.find((p) => p.title === title)?.points[bars.length - 1]?.value;
    expect(last('MinOrigIdx')).toBe(1);
    expect(last('ArrMed')).toBe(25);
    expect(last('ArrP75')).toBe(32.5);
    expect(last('ArrSd')).toBeCloseTo(11.1803, 3);
    expect(last('BS')).toBe(2);
    expect(last('BSL')).toBe(1);
    expect(last('BSR')).toBe(2);
    expect(last('StrNum')).toBe(42.5);
    expect(last('StrOk')).toBe(1);
    expect(typeof last('ALMA')).toBe('number');
    expect(last('WPR')!).toBeLessThanOrEqual(0);
    expect(last('WPR')!).toBeGreaterThanOrEqual(-100);
    expect(Math.abs(last('TSI')!)).toBeLessThanOrEqual(1);
    expect(Math.abs(last('CMO')!)).toBeLessThanOrEqual(100);
    expect(last('Corr')).toBeCloseTo(1, 5);
    expect(last('PRank')!).toBeGreaterThanOrEqual(0);
    expect(last('PRank')!).toBeLessThanOrEqual(100);
    expect(last('KCW')!).toBeGreaterThan(0);
    expect(typeof last('SWMA')).toBe('number');
    expect(typeof last('TMed')).toBe('number');
    expect(last('VwapSpread')!).toBeGreaterThanOrEqual(0);
    expect(typeof last('VWAP')).toBe('number');
  });
});
