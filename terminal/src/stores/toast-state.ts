import { create } from 'zustand';

export type ToastTone = 'success' | 'error' | 'warning' | 'info' | 'sim';
export type ToastIconKind =
  | 'check'
  | 'error'
  | 'warn'
  | 'info'
  | 'copy'
  | 'order'
  | 'trash'
  | 'lock'
  | 'alert'
  | 'scale';

export interface AppToastInput {
  title: string;
  detail?: string;
  tone?: ToastTone;
  icon?: ToastIconKind;
  /** Updates an existing live toast with the same key in-place with a spring pulse instead of stacking duplicates. */
  dedupeKey?: string;
  durationMs?: number;
}

export interface AppToast {
  id: string;
  title: string;
  detail?: string;
  tone: ToastTone;
  icon: ToastIconKind;
  dedupeKey?: string;
  durationMs: number;
  createdAtMs: number;
  pulse: number;
}

const MAX_TOASTS = 4;

const DEFAULT_DURATION: Record<ToastTone, number> = {
  info: 2200,
  success: 3200,
  sim: 3200,
  warning: 4400,
  error: 4800,
};

const DEFAULT_ICON: Record<ToastTone, ToastIconKind> = {
  success: 'check',
  error: 'error',
  warning: 'warn',
  info: 'info',
  sim: 'order',
};

let seq = 0;

interface ToastStore {
  toasts: AppToast[];
  paused: boolean;
  push: (input: AppToastInput) => string;
  dismiss: (id: string) => void;
  clear: () => void;
  setPaused: (paused: boolean) => void;
}

export const useToastStore = create<ToastStore>((set, get) => ({
  toasts: [],
  paused: false,

  push: (input) => {
    const title = input.title.trim();
    if (!title) return '';
    const tone: ToastTone = input.tone ?? 'info';
    const icon: ToastIconKind = input.icon ?? DEFAULT_ICON[tone];
    const durationMs = input.durationMs ?? DEFAULT_DURATION[tone];
    const detail = input.detail?.trim() || undefined;
    const now = Date.now();

    const existing = input.dedupeKey
      ? get().toasts.find((t) => t.dedupeKey === input.dedupeKey)
      : undefined;

    if (existing) {
      set((s) => ({
        toasts: s.toasts.map((t) =>
          t.id === existing.id
            ? { ...t, title, detail, tone, icon, durationMs, createdAtMs: now, pulse: t.pulse + 1 }
            : t,
        ),
      }));
      return existing.id;
    }

    const id = `toast-${++seq}`;
    const nextToast: AppToast = {
      id,
      title,
      detail,
      tone,
      icon,
      dedupeKey: input.dedupeKey,
      durationMs,
      createdAtMs: now,
      pulse: 0,
    };

    set((s) => {
      const next = [...s.toasts, nextToast];
      if (next.length <= MAX_TOASTS) return { toasts: next };
      // Prefer keeping errors/warnings visible when evicting oldest toast.
      const dropIdx = next.findIndex((t) => t.tone !== 'error' && t.tone !== 'warning');
      const idx = dropIdx >= 0 ? dropIdx : 0;
      next.splice(idx, 1);
      return { toasts: next };
    });

    return id;
  },

  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  clear: () => set({ toasts: [] }),
  setPaused: (paused) => { if (get().paused !== paused) set({ paused }); },
}));

type ShorthandOpts = Omit<AppToastInput, 'title' | 'detail' | 'tone'>;

export const toast = {
  push: (input: AppToastInput) => useToastStore.getState().push(input),
  success: (title: string, detail?: string, opts?: ShorthandOpts) =>
    useToastStore.getState().push({ ...opts, title, detail, tone: 'success' }),
  error: (title: string, detail?: string, opts?: ShorthandOpts) =>
    useToastStore.getState().push({ ...opts, title, detail, tone: 'error' }),
  warning: (title: string, detail?: string, opts?: ShorthandOpts) =>
    useToastStore.getState().push({ ...opts, title, detail, tone: 'warning' }),
  info: (title: string, detail?: string, opts?: ShorthandOpts) =>
    useToastStore.getState().push({ ...opts, title, detail, tone: 'info' }),
  sim: (title: string, detail?: string, opts?: ShorthandOpts) =>
    useToastStore.getState().push({ ...opts, title, detail, tone: 'sim' }),
  copy: (title: string, detail?: string) =>
    useToastStore.getState().push({ title, detail, tone: 'info', icon: 'copy', dedupeKey: 'clipboard', durationMs: 2000 }),
  dismiss: (id: string) => useToastStore.getState().dismiss(id),
};
