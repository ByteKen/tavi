import { CornerDownRight } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';

interface ChatFollowUpChipsProps {
  suggestions: readonly string[];
  onSelect: (prompt: string) => void;
}

export function ChatFollowUpChips({ suggestions, onSelect }: ChatFollowUpChipsProps) {
  const reducedMotion = useReducedMotion();
  if (suggestions.length === 0) return null;

  return (
    <motion.div
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      aria-label="Suggested follow-up prompts"
      className="mt-2 flex w-full flex-col gap-1.5"
    >
      {suggestions.map((prompt) => (
        <motion.button
          key={prompt}
          type="button"
          whileTap={reducedMotion ? undefined : { scale: 0.985 }}
          onClick={() => onSelect(prompt)}
          className="group/fu flex w-full items-center gap-2 rounded-[8px] border border-line/80 bg-surface-deep/55 px-2.5 py-1.5 text-left text-[11.5px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:bg-hover/85 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer"
        >
          <CornerDownRight className="h-3 w-3 shrink-0 text-ink-muted transition-colors group-hover/fu:text-ink" />
          <span className="min-w-0 flex-1 leading-snug">{prompt}</span>
        </motion.button>
      ))}
    </motion.div>
  );
}
