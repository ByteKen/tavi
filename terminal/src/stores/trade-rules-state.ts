import { create } from 'zustand';
import { getSymbolSpec } from '@/constants/symbols';
import { extractErrorMessage } from '@/lib/bridge/mt5-client';
import { clearBrokerTradeRules, setBrokerTradeRules } from '@/lib/bridge/trade-rules-client';
import { formatPrice } from '@/lib/risk/risk-utils';
import { countActiveRuleLegs } from '@/lib/risk/trade-rule-utils';
import { toast } from '@/stores/toast-state';
import type { PositionTradeRule, TradeRuleFiredEvent } from '@/lib/risk/trade-rule-utils';

interface TradeRulesStore {
  rulesByTicket: Record<string, PositionTradeRule>;
  busyTicket: string | null;
  armRule: (rule: PositionTradeRule) => Promise<string | null>;
  disarmRule: (ticket: string) => Promise<string | null>;
  applyRuleFired: (ev: TradeRuleFiredEvent) => void;
  pruneClosedTickets: (openIds: ReadonlySet<string>) => void;
  clearAll: () => void;
}

export const useTradeRulesStore = create<TradeRulesStore>((set, get) => ({
  rulesByTicket: {},
  busyTicket: null,

  armRule: async (rule) => {
    set({ busyTicket: rule.ticket });
    try {
      await setBrokerTradeRules(rule);
      const next: PositionTradeRule = {
        ...rule,
        autoBeFired: rule.autoBeTrigger <= 0,
        tp1Fired: !(rule.tp1Price > 0 && rule.tp1ClosePct > 0),
        tp2Fired: !(rule.tp2Price > 0 && rule.tp2ClosePct > 0),
      };
      set((s) => ({ rulesByTicket: { ...s.rulesByTicket, [rule.ticket]: next }, busyTicket: null }));
      const count = countActiveRuleLegs(next);
      toast.success(`Armed ${count} rule${count === 1 ? '' : 's'} on EA`, `${rule.symbol} #${rule.ticket}`, { icon: 'order', dedupeKey: `rule-${rule.ticket}` });
      return null;
    } catch (err) {
      const msg = extractErrorMessage(err);
      set({ busyTicket: null });
      toast.error('Could not arm rules', msg);
      return msg;
    }
  },

  disarmRule: async (ticket) => {
    set({ busyTicket: ticket });
    try {
      await clearBrokerTradeRules(ticket);
      set((s) => {
        const rest = { ...s.rulesByTicket };
        delete rest[ticket];
        return { rulesByTicket: rest, busyTicket: null };
      });
      toast.info('Disarmed position rules', `#${ticket}`, { dedupeKey: `rule-${ticket}` });
      return null;
    } catch (err) {
      const msg = extractErrorMessage(err);
      set({ busyTicket: null });
      toast.error('Could not disarm rules', msg);
      return msg;
    }
  },

  applyRuleFired: (ev) => {
    const spec = getSymbolSpec(ev.symbol);
    const pStr = formatPrice(ev.price, spec.precision);
    if (ev.rule === 'auto_be') {
      toast.success(`Auto-BE fired · ${ev.symbol}`, `SL → ${formatPrice(ev.newSl, spec.precision)} (#${ev.ticket})`, { icon: 'order' });
    } else if (ev.rule === 'tp1' || ev.rule === 'tp2') {
      const label = ev.rule.toUpperCase();
      const beNote = ev.newSl > 0 ? ` · SL → ${formatPrice(ev.newSl, spec.precision)}` : '';
      toast.success(`${label} partial closed · ${ev.symbol}`, `${ev.closedLots.toFixed(2)} lots @ ${pStr}${beNote}`, { icon: 'order' });
    }

    const cur = get().rulesByTicket[ev.ticket];
    if (!cur) return;
    const updated: PositionTradeRule = {
      ...cur,
      autoBeFired: cur.autoBeFired || ev.rule === 'auto_be' || (ev.rule === 'tp1' && cur.tp1MoveBe),
      tp1Fired: cur.tp1Fired || ev.rule === 'tp1',
      tp2Fired: cur.tp2Fired || ev.rule === 'tp2',
    };
    set((s) => {
      const next = { ...s.rulesByTicket };
      if (countActiveRuleLegs(updated) === 0) delete next[ev.ticket];
      else next[ev.ticket] = updated;
      return { rulesByTicket: next };
    });
  },

  pruneClosedTickets: (openIds) => {
    const cur = get().rulesByTicket;
    const keys = Object.keys(cur);
    if (keys.length === 0) return;
    let changed = false;
    const next: Record<string, PositionTradeRule> = {};
    for (const k of keys) {
      if (openIds.has(k)) next[k] = cur[k];
      else changed = true;
    }
    if (changed) set({ rulesByTicket: next });
  },

  clearAll: () => set({ rulesByTicket: {}, busyTicket: null }),
}));
