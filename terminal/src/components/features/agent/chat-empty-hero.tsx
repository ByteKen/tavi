import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowRight, Code2, Crosshair, Layers, MessageSquare } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { TaviMark } from '@/components/ui/tavi-mark';
import { formatThreadRelativeTime } from '@/lib/chat/chat-threads-storage';
import { CHAT_QUICK_PROMPTS } from '@/lib/chat/chat.types';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import type { ReactNode } from 'react';
import type { ChatThread } from '@/lib/chat/chat-threads-storage';

function buildHeroHeadlines(traderName: string): string[] {
  const clean = traderName.trim();
  if (clean) {
    return [
      `What are we analyzing, ${clean}?`,
      `Welcome back, ${clean}.`,
      'Where is liquidity resting?',
      'Ready to map key levels?',
      'Want to test a strategy idea?',
    ];
  }
  return [
    'What are we analyzing today?',
    'Where is liquidity resting?',
    'Ready to map key levels?',
    'Need a second look at structure?',
    'Want to test a strategy idea?',
  ];
}

const HEADLINE_INTERVAL_MS = 4200;

interface ChatEmptyHeroProps {
  symbol: string;
  timeframe: string;
  needsKey: boolean;
  streaming: boolean;
  composer: ReactNode;
  latestThread?: ChatThread | null;
  historyTrigger?: ReactNode;
  onQuickPrompt: (prompt: string) => void;
  onResumeLatest?: () => void;
}

const PROMPT_ICONS = {
  'analyze-chart': Activity,
  'trade-ideas': Crosshair,
  'mark-levels': Layers,
  'pine-script': Code2,
} as const;

export function ChatEmptyHero({
  symbol,
  timeframe,
  needsKey,
  streaming,
  composer,
  latestThread,
  historyTrigger,
  onQuickPrompt,
  onResumeLatest,
}: ChatEmptyHeroProps) {
  const reducedMotion = useReducedMotion();
  const traderName = useUiPrefsStore((s) => s.prefs.traderName);
  const headlines = useMemo(() => buildHeroHeadlines(traderName), [traderName]);
  const [headlineIdx, setHeadlineIdx] = useState(0);
  const latestRel = latestThread ? formatThreadRelativeTime(latestThread.updatedAtUtc) : '';

  useEffect(() => {
    if (reducedMotion) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setHeadlineIdx((prev) => (prev + 1) % headlines.length);
    }, HEADLINE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [reducedMotion, headlines.length]);

  const activeHeadline = headlines[headlineIdx % headlines.length];

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pb-3 pt-6">
      <div className="my-auto flex w-full max-w-[420px] flex-col items-center">
        <motion.div
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          className="flex w-full flex-col items-center text-center"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-line bg-elevated/80">
            <TaviMark className="h-5 w-5 opacity-95" />
          </div>

          <h2 className="mt-3 m-0 flex min-h-[44px] w-full max-w-[300px] items-center justify-center px-1 text-center text-[17px] font-semibold leading-[1.3] tracking-[-0.02em] text-ink [text-wrap:balance]">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={activeHeadline}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, filter: 'blur(3px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, filter: 'blur(3px)' }}
                transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
                className="inline-block"
              >
                {activeHeadline}
              </motion.span>
            </AnimatePresence>
          </h2>

          <span className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-deep/70 px-2.5 py-0.5 font-num text-[10.5px] font-medium text-ink-secondary">
            <span className="h-1.5 w-1.5 rounded-full bg-bull-bright/85" />
            <span>{symbol} · {timeframe}</span>
          </span>
        </motion.div>

        <div className="relative z-20 mt-5 w-full">{composer}</div>

        {!needsKey && (
          <motion.div
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: reducedMotion ? 0 : 0.05, ease: [0.16, 1, 0.3, 1] }}
            className="mt-3 grid w-full grid-cols-2 gap-1.5"
          >
            {CHAT_QUICK_PROMPTS.map((q) => {
              const Icon = PROMPT_ICONS[q.id];
              return (
                <motion.button
                  key={q.id}
                  type="button"
                  whileTap={reducedMotion ? undefined : { scale: 0.985 }}
                  disabled={streaming}
                  onClick={() => onQuickPrompt(q.prompt(symbol, timeframe))}
                  className="group/qp inline-flex items-center gap-2 rounded-[9px] border border-line/80 bg-surface-deep/55 px-2.5 py-2 text-left text-[11.5px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:bg-hover/80 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus disabled:opacity-45 cursor-pointer"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-ink-muted transition-colors group-hover/qp:text-ink" />
                  <span className="truncate">{q.label}</span>
                </motion.button>
              );
            })}
          </motion.div>
        )}

        {latestThread && onResumeLatest && (
          <motion.div
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: reducedMotion ? 0 : 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 mt-4 w-full"
          >
            <div className="mb-1.5 flex items-center justify-between px-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-muted">Recent</span>
              {historyTrigger}
            </div>
            <button
              type="button"
              onClick={onResumeLatest}
              className="group/rec flex w-full items-center gap-2.5 rounded-[9px] border border-line/80 bg-surface-deep/55 px-3 py-2 text-left transition-colors hover:border-line-focus hover:bg-hover/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer"
            >
              <MessageSquare className="h-3.5 w-3.5 shrink-0 text-ink-muted transition-colors group-hover/rec:text-ink" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11.5px] font-medium text-ink-secondary transition-colors group-hover/rec:text-ink">
                  {latestThread.title}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 font-num text-[10px] text-ink-muted">
                  {latestThread.symbol && (
                    <span>
                      {latestThread.symbol}
                      {latestThread.timeframe ? ` ${latestThread.timeframe}` : ''}
                    </span>
                  )}
                  {latestThread.symbol && latestRel && <span>·</span>}
                  {latestRel && <span>{latestRel}</span>}
                </div>
              </div>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform group-hover/rec:translate-x-0.5 group-hover/rec:text-ink" />
            </button>
          </motion.div>
        )}
      </div>

      <p className="mt-auto pt-4 m-0 text-center text-[10px] text-ink-muted/85">
        AI can make mistakes · Read-only, never executes live orders
      </p>
    </div>
  );
}
