import { ArrowUp, Mic, Square } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '@/lib/utils';
import { ChatAttachMenu } from './chat-attach-menu';
import { ChatModelPicker } from './chat-model-picker';
import { ChatVoiceBar } from './chat-voice-bar';
import type { AudioRecorderStatus } from './use-audio-recorder';

const CTA_SPRING = { type: 'spring' as const, stiffness: 520, damping: 28 };

interface ChatComposerToolbarProps {
  placement: 'up' | 'down';
  hasAttachment: boolean;
  isChartAttached: boolean;
  slashOpen: boolean;
  attachedSkillCount: number;
  needsKey: boolean;
  streaming: boolean;
  canSend: boolean;
  reducedMotion: boolean;
  voiceStatus: AudioRecorderStatus;
  voiceElapsedSec: number;
  voiceDownloadPct: number;
  voiceModelBytes: number;
  voiceLevels: readonly number[];
  onToggleSlash: () => void;
  onPickImage: () => void;
  onCaptureChart: () => void;
  onOpenSettings: () => void;
  onStartVoice: () => void;
  onDownloadVoice: () => void;
  onCancelVoice: () => void;
  onFinishVoice: () => void;
  onSend: () => void;
  onStop: () => void;
}

export function ChatComposerToolbar({
  placement,
  hasAttachment,
  isChartAttached,
  slashOpen,
  attachedSkillCount,
  needsKey,
  streaming,
  canSend,
  reducedMotion,
  voiceStatus,
  voiceElapsedSec,
  voiceDownloadPct,
  voiceModelBytes,
  voiceLevels,
  onToggleSlash,
  onPickImage,
  onCaptureChart,
  onOpenSettings,
  onStartVoice,
  onDownloadVoice,
  onCancelVoice,
  onFinishVoice,
  onSend,
  onStop,
}: ChatComposerToolbarProps) {
  return (
    <div className="relative mt-2 flex items-center justify-between gap-1.5 border-t border-line/50 pt-2">
      {voiceStatus !== 'idle' ? (
        <AnimatePresence mode="wait" initial={false}>
          <ChatVoiceBar
            status={voiceStatus}
            elapsedSec={voiceElapsedSec}
            downloadPct={voiceDownloadPct}
            modelBytes={voiceModelBytes}
            levels={voiceLevels}
            reducedMotion={reducedMotion}
            onDownload={onDownloadVoice}
            onCancel={onCancelVoice}
            onFinish={onFinishVoice}
          />
        </AnimatePresence>
      ) : (
        <>
          <div className="flex min-w-0 flex-1 items-center gap-0.5">
            <ChatAttachMenu
              placement={placement}
              hasAttachment={hasAttachment}
              isChartAttached={isChartAttached}
              onPickImage={onPickImage}
              onCaptureChart={onCaptureChart}
            />
            <button
              type="button"
              disabled={needsKey || streaming}
              aria-label="Open slash commands and skills (/)"
              aria-expanded={slashOpen}
              title="Slash commands & skills (/)"
              onClick={onToggleSlash}
              className={cn(
                'inline-flex h-7 min-w-[28px] shrink-0 items-center justify-center gap-1 rounded-[7px] px-1.5 font-num text-[11.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus disabled:opacity-35 cursor-pointer',
                slashOpen || attachedSkillCount > 0
                  ? 'bg-hover text-ink ring-1 ring-inset ring-line-focus/70'
                  : 'text-ink-secondary hover:bg-hover hover:text-ink',
              )}
            >
              <span>/</span>
              {attachedSkillCount > 0 && <span className="text-[10px]">{attachedSkillCount}</span>}
            </button>
            <ChatModelPicker compact placement={placement} onOpenSettings={onOpenSettings} />
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!streaming && (
              <button
                type="button"
                disabled={needsKey}
                onClick={onStartVoice}
                aria-label="Record audio (local Moonshine Base)"
                title="Voice dictation (local offline Moonshine Base)"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-ink-secondary transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus disabled:opacity-35 cursor-pointer"
              >
                <Mic className="h-3.5 w-3.5" />
              </button>
            )}
            <AnimatePresence mode="wait" initial={false}>
              {streaming ? (
                <motion.button
                  key="stop" type="button"
                  initial={{ scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.85, opacity: 0 }}
                  whileTap={reducedMotion ? undefined : { scale: 0.9 }} transition={CTA_SPRING}
                  onClick={onStop} aria-label="Stop generation" title="Stop generation"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-ink text-surface transition-colors hover:bg-bear hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                </motion.button>
              ) : (
                <motion.button
                  key="send" type="button"
                  initial={{ scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.85, opacity: 0 }}
                  whileTap={reducedMotion ? undefined : { scale: 0.9 }} transition={CTA_SPRING}
                  disabled={!canSend} onClick={onSend} aria-label="Send message" title="Send message (Enter)"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-ink text-surface transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus disabled:bg-hover disabled:text-ink-muted cursor-pointer"
                >
                  <ArrowUp className="h-3.5 w-3.5 stroke-[2.25]" />
                </motion.button>
              )}
            </AnimatePresence>
          </div>
        </>
      )}
    </div>
  );
}
