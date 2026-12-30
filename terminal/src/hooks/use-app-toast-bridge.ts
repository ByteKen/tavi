import { useEffect } from 'react';
import { subscribeTradeRuleFired } from '@/lib/bridge/trade-rules-client';
import { usePaperTradingStore } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { toast } from '@/stores/toast-state';
import { useTradeRulesStore } from '@/stores/trade-rules-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { ToastIconKind } from '@/stores/toast-state';

function splitNotice(raw: string): { title: string; detail?: string } {
  const dotIdx = raw.indexOf(' · ');
  if (dotIdx > 0) {
    return { title: raw.slice(0, dotIdx).trim(), detail: raw.slice(dotIdx + 3).trim() || undefined };
  }
  const ticketMatch = /^(.*?)\s+((?:#\S+(?:\s+@\s+\S+)?)|(?:@\s+\S+.*))$/.exec(raw.trim());
  if (ticketMatch && ticketMatch[1].length >= 4) {
    return { title: ticketMatch[1].trim(), detail: ticketMatch[2].trim() };
  }
  return { title: raw.trim() };
}

function inferNoticeIcon(raw: string): ToastIconKind {
  if (/cancelled|deleted|removed/i.test(raw)) return 'trash';
  if (/placed|filled|closed|triggered|sl|tp|modified|updated/i.test(raw)) return 'order';
  return 'check';
}

/**
 * Bridges execution/paper/replay store notices and errors into the global spring toast stack
 * so trade feedback floats smoothly without causing inline layout shifts inside the ticket dock.
 */
export function useAppToastBridge(): void {
  useEffect(() => {
    const flushWorkspace = (s: ReturnType<typeof useWorkspaceStore.getState>) => {
      if (s.orderNotice) {
        const msg = s.orderNotice;
        const { title, detail } = splitNotice(msg);
        toast.success(title, detail, { icon: inferNoticeIcon(msg) });
        queueMicrotask(() => {
          if (useWorkspaceStore.getState().orderNotice === msg) useWorkspaceStore.getState().clearOrderNotice();
        });
      }
      if (s.guardError) {
        const msg = s.guardError;
        const { title, detail } = splitNotice(msg);
        toast.error(title, detail);
        queueMicrotask(() => {
          if (useWorkspaceStore.getState().guardError === msg) useWorkspaceStore.getState().clearGuardError();
        });
      }
    };

    const flushPaper = (s: ReturnType<typeof usePaperTradingStore.getState>) => {
      if (s.notice) {
        const msg = s.notice;
        const { title, detail } = splitNotice(msg);
        toast.success(title, detail, { icon: inferNoticeIcon(msg) });
        queueMicrotask(() => {
          if (usePaperTradingStore.getState().notice === msg) usePaperTradingStore.getState().clearMessages();
        });
      }
      if (s.error) {
        const msg = s.error;
        const { title, detail } = splitNotice(msg);
        toast.error(title, detail);
        queueMicrotask(() => {
          if (usePaperTradingStore.getState().error === msg) usePaperTradingStore.getState().clearMessages();
        });
      }
    };

    const flushReplay = (s: ReturnType<typeof useReplayStore.getState>) => {
      if (s.paperNotice) {
        const msg = s.paperNotice;
        const { title, detail } = splitNotice(msg);
        toast.sim(title, detail, { icon: inferNoticeIcon(msg) });
        queueMicrotask(() => {
          if (useReplayStore.getState().paperNotice === msg) useReplayStore.getState().clearPaperMessages();
        });
      }
      if (s.paperError) {
        const msg = s.paperError;
        const { title, detail } = splitNotice(msg);
        toast.error(title, detail);
        queueMicrotask(() => {
          if (useReplayStore.getState().paperError === msg) useReplayStore.getState().clearPaperMessages();
        });
      }
    };

    const unsubWs = useWorkspaceStore.subscribe((s, p) => {
      if (s.orderNotice !== p.orderNotice || s.guardError !== p.guardError) flushWorkspace(s);
      if (s.positions !== p.positions) {
        useTradeRulesStore.getState().pruneClosedTickets(new Set(s.positions.map((pos) => pos.id)));
      }
      if (!s.bridge.connected && p.bridge.connected) {
        useTradeRulesStore.getState().clearAll();
      }
    });
    const unsubPaper = usePaperTradingStore.subscribe((s, p) => {
      if (s.notice !== p.notice || s.error !== p.error) flushPaper(s);
    });
    const unsubReplay = useReplayStore.subscribe((s, p) => {
      if (s.paperNotice !== p.paperNotice || s.paperError !== p.paperError) flushReplay(s);
    });

    let active = true;
    let unsubTradeRules = () => {};
    void subscribeTradeRuleFired((ev) => {
      if (active) useTradeRulesStore.getState().applyRuleFired(ev);
    }).then((fn) => { if (active) unsubTradeRules = fn; else fn(); });

    return () => {
      active = false;
      unsubWs();
      unsubPaper();
      unsubReplay();
      unsubTradeRules();
    };
  }, []);
}
