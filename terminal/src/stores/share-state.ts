import { create } from 'zustand';

export type ShareStudioTab = 'chart' | 'trade' | 'performance';
export type SharePrivacyMode = 'r-pct' | 'full';

interface OpenShareOptions {
  tab?: ShareStudioTab;
  tradeId?: string | null;
}

interface ShareStore {
  open: boolean;
  tab: ShareStudioTab;
  privacyMode: SharePrivacyMode;
  selectedTradeId: string | null;

  openShare: (opts?: OpenShareOptions) => void;
  closeShare: () => void;
  setTab: (tab: ShareStudioTab) => void;
  setPrivacyMode: (mode: SharePrivacyMode) => void;
}

export const useShareStore = create<ShareStore>((set) => ({
  open: false,
  tab: 'chart',
  privacyMode: 'r-pct',
  selectedTradeId: null,

  openShare: (opts) =>
    set((s) => ({
      open: true,
      tab: opts?.tab ?? s.tab,
      selectedTradeId: opts?.tradeId !== undefined ? opts.tradeId : s.selectedTradeId,
    })),

  closeShare: () => set({ open: false }),
  setTab: (tab) => set({ tab }),
  setPrivacyMode: (privacyMode) => set({ privacyMode }),
}));
