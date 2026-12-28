import { Sparkles, X } from 'lucide-react';
import type { AgentSkill } from '@/lib/chat/chat-skills.types';

interface ChatSkillPillsProps {
  skills: readonly AgentSkill[];
  onRemove: (id: string) => void;
}

export function ChatSkillPills({ skills, onRemove }: ChatSkillPillsProps) {
  if (skills.length === 0) return null;
  return (
    <div className="mb-1.5 flex flex-wrap items-center gap-1.5 px-0.5">
      {skills.map((sk) => (
        <span
          key={sk.id}
          className="inline-flex items-center gap-1 rounded-[6px] border border-[#e2c48c]/30 bg-[#e2c48c]/10 px-2 py-0.5 text-[11px] font-medium text-[#e2c48c]"
        >
          <Sparkles className="h-3 w-3 shrink-0 text-[#e2c48c]" />
          <span className="max-w-[150px] truncate">{sk.name}</span>
          <button
            type="button"
            onClick={() => onRemove(sk.id)}
            aria-label={`Remove skill ${sk.name}`}
            className="ml-0.5 rounded-full p-0.5 text-[#e2c48c]/75 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/45 cursor-pointer"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      ))}
    </div>
  );
}
