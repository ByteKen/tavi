import { useMemo, useState } from 'react';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import { motion } from 'motion/react';
import {
  computeAutoBePresetPrice,
  computePartialLotPlan,
  countActiveRuleLegs,
  isEaTradeRulesSupported,
  MIN_TRADE_RULES_EA_VERSION,
  validateTradeRule,
} from '@/lib/risk/trade-rule-utils';
import { cn } from '@/lib/utils';
import { useBrokerSymbolsStore } from '@/stores/broker-symbols-state';
import { useTradeRulesStore } from '@/stores/trade-rules-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { Position, SymbolSpec } from '@/lib/market/market.types';
import type { LiveBidAsk } from './position-bar-state';

interface PositionRulesPopoverProps {
  position: Position;
  spec: SymbolSpec;
  quote: LiveBidAsk | null;
  onClose: () => void;
}

const PCT_PRESETS = [25, 50, 75] as const;
const BE_OFFSET_PRESETS = [0, 2, 5] as const;

/** Trader-armed per-ticket Auto-BE & TP1/TP2 partial rule popover (Live MT5 only, hidden in Paper/Replay). */
export function PositionRulesPopover({ position, spec, quote, onClose }: PositionRulesPopoverProps) {
  const eaVersion = useWorkspaceStore((s) => s.bridge.eaVersion);
  const existing = useTradeRulesStore((s) => s.rulesByTicket[position.id]);
  const busy = useTradeRulesStore((s) => s.busyTicket === position.id);
  const armRule = useTradeRulesStore((s) => s.armRule);
  const disarmRule = useTradeRulesStore((s) => s.disarmRule);
  const brokerInfo = useBrokerSymbolsStore((s) => s.symbols.find((b) => b.name.toUpperCase() === position.symbol.toUpperCase()));

  const volMin = brokerInfo?.volMin ?? 0.01;
  const volStep = brokerInfo?.volStep ?? 0.01;
  const eaSupported = isEaTradeRulesSupported(eaVersion);
  const activeCount = countActiveRuleLegs(existing);

  const defaultBe = computeAutoBePresetPrice(position, 1, spec);
  const defaultTp1 = computeAutoBePresetPrice(position, 1.5, spec);
  const defaultTp2 = computeAutoBePresetPrice(position, 2.5, spec);

  const [beOn, setBeOn] = useState(Boolean(existing && existing.autoBeTrigger > 0 && !existing.autoBeFired));
  const [bePrice, setBePrice] = useState(
    existing && existing.autoBeTrigger > 0 ? existing.autoBeTrigger.toFixed(spec.precision) : defaultBe.toFixed(spec.precision),
  );
  const [beOffset, setBeOffset] = useState(existing ? existing.autoBeOffsetPts : 2);

  const [tp1On, setTp1On] = useState(Boolean(existing && existing.tp1Price > 0 && !existing.tp1Fired));
  const [tp1Price, setTp1Price] = useState(
    existing && existing.tp1Price > 0 ? existing.tp1Price.toFixed(spec.precision) : defaultTp1.toFixed(spec.precision),
  );
  const [tp1Pct, setTp1Pct] = useState(existing && existing.tp1ClosePct > 0 ? existing.tp1ClosePct : 50);
  const [tp1MoveBe, setTp1MoveBe] = useState(existing ? existing.tp1MoveBe : true);

  const [tp2On, setTp2On] = useState(Boolean(existing && existing.tp2Price > 0 && !existing.tp2Fired));
  const [tp2Price, setTp2Price] = useState(
    existing && existing.tp2Price > 0 ? existing.tp2Price.toFixed(spec.precision) : defaultTp2.toFixed(spec.precision),
  );
  const [tp2Pct, setTp2Pct] = useState(existing && existing.tp2ClosePct > 0 ? existing.tp2ClosePct : 50);
  const [submitErr, setSubmitErr] = useState<string | null>(null);

  const draft = useMemo(() => ({
    ticket: position.id,
    symbol: position.symbol,
    autoBeTrigger: beOn ? Number.parseFloat(bePrice) || 0 : 0,
    autoBeOffsetPts: beOffset,
    tp1Price: tp1On ? Number.parseFloat(tp1Price) || 0 : 0,
    tp1ClosePct: tp1On ? tp1Pct : 0,
    tp1MoveBe: tp1On && tp1MoveBe,
    tp2Price: tp2On ? Number.parseFloat(tp2Price) || 0 : 0,
    tp2ClosePct: tp2On ? tp2Pct : 0,
  }), [position.id, position.symbol, beOn, bePrice, beOffset, tp1On, tp1Price, tp1Pct, tp1MoveBe, tp2On, tp2Price, tp2Pct]);

  const plan1 = useMemo(() => computePartialLotPlan(position.lots, tp1Pct, volMin, volStep), [position.lots, tp1Pct, volMin, volStep]);
  const remAfterTp1 = tp1On && plan1.feasible ? plan1.remainingLots : position.lots;
  const plan2 = useMemo(() => computePartialLotPlan(remAfterTp1, tp2Pct, volMin, volStep), [remAfterTp1, tp2Pct, volMin, volStep]);
  const validationErr = useMemo(() => validateTradeRule(position, draft, quote, volMin, volStep), [position, draft, quote, volMin, volStep]);

  const handleArm = async () => {
    if (!eaSupported || validationErr || busy) return;
    setSubmitErr(null);
    const err = await armRule(draft);
    if (err) setSubmitErr(err);
    else onClose();
  };

  const handleDisarm = async () => {
    if (busy) return;
    setSubmitErr(null);
    const err = await disarmRule(position.id);
    if (err) setSubmitErr(err);
    else onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.98 }}
      transition={{ duration: 0.12 }}
      className="w-[324px] overflow-hidden rounded-[8px] border border-line bg-elevated/98 text-ink shadow-[0_18px_48px_rgba(0,0,0,0.88)] backdrop-blur-md"
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-[#e2c48c]" />
          <span className="text-[11px] font-semibold tracking-tight">Position Rules</span>
          <span className="font-num text-[10px] text-ink-muted">#{position.id} · {position.lots.toFixed(2)}</span>
        </div>
        <button type="button" aria-label="Close rules popover" onClick={onClose} className="flex h-5 w-5 items-center justify-center rounded-[4px] text-ink-muted hover:bg-hover hover:text-ink cursor-pointer">
          <X className="h-3 w-3" />
        </button>
      </div>

      {!eaSupported && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[10.5px] leading-snug text-amber-200">
          Requires TaviBridge EA v{MIN_TRADE_RULES_EA_VERSION}+ (current: v{eaVersion ?? 'offline'}). Update EA in Connect MT5 to arm rules.
        </div>
      )}

      <div className="flex flex-col gap-2.5 p-3 text-[11px]">
        {/* Auto Breakeven */}
        <RuleBlock title="Auto Breakeven" active={beOn} onToggle={() => setBeOn((v) => !v)} accent="gold">
          <div className="flex items-center gap-1.5">
            <input type="text" inputMode="decimal" value={bePrice} onChange={(e) => setBePrice(e.target.value)} className="h-[26px] min-w-0 flex-1 rounded-[4px] border border-line bg-surface px-2 font-num text-[11px] text-ink outline-none focus:border-line-focus" />
            {([1, 1.5, 2] as const).map((r) => (
              <button key={r} type="button" onClick={() => setBePrice(computeAutoBePresetPrice(position, r, spec).toFixed(spec.precision))} className="h-[26px] rounded-[4px] border border-line bg-surface px-1.5 font-num text-[9.5px] text-ink-secondary hover:border-line-focus hover:text-ink cursor-pointer">
                +{r}R
              </button>
            ))}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-ink-muted">
            <span>SL lock offset (pts)</span>
            <div className="flex items-center gap-1">
              {BE_OFFSET_PRESETS.map((pts) => (
                <button key={pts} type="button" onClick={() => setBeOffset(pts)} className={cn('h-[20px] rounded-[3px] border px-1.5 font-num text-[9.5px] cursor-pointer', beOffset === pts ? 'border-white bg-white font-semibold text-black' : 'border-line text-ink-secondary hover:text-ink')}>
                  +{pts}
                </button>
              ))}
            </div>
          </div>
        </RuleBlock>

        {/* TP1 Partial */}
        <RuleBlock title="TP1 Partial Close" active={tp1On} onToggle={() => setTp1On((v) => !v)} accent="teal">
          <div className="flex items-center gap-1.5">
            <input type="text" inputMode="decimal" value={tp1Price} onChange={(e) => setTp1Price(e.target.value)} className="h-[26px] min-w-0 flex-1 rounded-[4px] border border-line bg-surface px-2 font-num text-[11px] text-ink outline-none focus:border-line-focus" />
            {PCT_PRESETS.map((pct) => (
              <button key={pct} type="button" onClick={() => setTp1Pct(pct)} className={cn('h-[26px] rounded-[4px] border px-1.5 font-num text-[9.5px] cursor-pointer', tp1Pct === pct ? 'border-white bg-white font-semibold text-black' : 'border-line bg-surface text-ink-secondary hover:text-ink')}>
                {pct}%
              </button>
            ))}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-ink-muted">
            <label className="inline-flex items-center gap-1.5 text-ink-secondary cursor-pointer">
              <input type="checkbox" checked={tp1MoveBe} onChange={(e) => setTp1MoveBe(e.target.checked)} className="h-3 w-3 accent-white" />
              <span>Move SL to BE on hit</span>
            </label>
            <span className={cn('font-num', plan1.feasible ? 'text-ink-secondary' : 'text-bear-bright')}>
              {plan1.feasible ? `-${plan1.closeLots} / keep ${plan1.remainingLots}` : 'Min 0.02 lots'}
            </span>
          </div>
        </RuleBlock>

        {/* TP2 Partial */}
        <RuleBlock title="TP2 Partial Close" active={tp2On} onToggle={() => setTp2On((v) => !v)} accent="teal">
          <div className="flex items-center gap-1.5">
            <input type="text" inputMode="decimal" value={tp2Price} onChange={(e) => setTp2Price(e.target.value)} className="h-[26px] min-w-0 flex-1 rounded-[4px] border border-line bg-surface px-2 font-num text-[11px] text-ink outline-none focus:border-line-focus" />
            {([25, 50] as const).map((pct) => (
              <button key={pct} type="button" onClick={() => setTp2Pct(pct)} className={cn('h-[26px] rounded-[4px] border px-1.5 font-num text-[9.5px] cursor-pointer', tp2Pct === pct ? 'border-white bg-white font-semibold text-black' : 'border-line bg-surface text-ink-secondary hover:text-ink')}>
                {pct}%
              </button>
            ))}
          </div>
          <div className="mt-1 flex justify-end font-num text-[10px]">
            <span className={plan2.feasible ? 'text-ink-muted' : 'text-bear-bright'}>
              {plan2.feasible ? `Closes ${plan2.closeLots} of ${remAfterTp1} rem` : 'Remainder too small'}
            </span>
          </div>
        </RuleBlock>

        {(submitErr || validationErr) && (
          <div className="rounded-[4px] border border-bear/50 bg-bear/10 px-2 py-1 text-[10px] text-bear-bright">
            {submitErr ?? validationErr}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line bg-surface-deep px-3 py-2">
        <span className="text-[9.5px] text-ink-muted">Trader-armed · local MT5 EA</span>
        <div className="flex items-center gap-1.5">
          {activeCount > 0 && (
            <button type="button" disabled={busy} onClick={() => void handleDisarm()} className="h-[26px] rounded-[4px] border border-line px-2 text-[10.5px] font-medium text-ink-secondary hover:border-bear/60 hover:text-bear-bright disabled:opacity-50 cursor-pointer">
              Disarm
            </button>
          )}
          <button
            type="button"
            disabled={!eaSupported || Boolean(validationErr) || busy}
            onClick={() => void handleArm()}
            className="inline-flex h-[26px] items-center gap-1 rounded-[4px] bg-white px-2.5 text-[10.5px] font-semibold text-black hover:bg-neutral-200 disabled:opacity-40 cursor-pointer"
          >
            {busy && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>{activeCount > 0 ? 'Update Rules' : 'Arm Rules'}</span>
          </button>
        </div>
      </div>
    </motion.div>
  );
}

function RuleBlock({
  title, active, onToggle, accent, children,
}: {
  title: string; active: boolean; onToggle: () => void; accent: 'gold' | 'teal'; children: React.ReactNode;
}) {
  return (
    <div className={cn('rounded-[6px] border p-2 transition-colors', active ? 'border-line-focus bg-surface-deep/90' : 'border-line/65 bg-surface/40')}>
      <button type="button" onClick={onToggle} className="flex w-full items-center justify-between text-left cursor-pointer">
        <span className="flex items-center gap-1.5 text-[10.5px] font-semibold text-ink">
          <span className={cn('h-1.5 w-1.5 rounded-full', active ? (accent === 'gold' ? 'bg-[#e2c48c]' : 'bg-bull-bright') : 'bg-ink-muted/35')} />
          {title}
        </span>
        <span className={cn('rounded-[3px] px-1.5 py-0.5 font-num text-[9px] font-semibold uppercase', active ? 'bg-white text-black' : 'bg-elevated text-ink-muted')}>
          {active ? 'ON' : 'OFF'}
        </span>
      </button>
      {active && <div className="mt-2">{children}</div>}
    </div>
  );
}
