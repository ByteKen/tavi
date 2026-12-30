import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Camera, Check, Copy, CornerDownRight, Image as ImageIcon, Quote } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { formatAiModelDisplayName } from '@/lib/chat/ai-model-meta';
import { extractStreamingCodePreview, stripOpenTrailingCodeFence } from '@/lib/chat/chat-activity-utils';
import { parseFollowUpSuggestions } from '@/lib/chat/chat-followup-utils';
import { parseMessageBlocks } from '@/lib/chat/chat.types';
import { cn } from '@/lib/utils';
import { toast } from '@/stores/toast-state';
import { AiModelAvatar } from './ai-model-avatar';
import { ChatActivityTimeline } from './chat-activity-timeline';
import { ChatFollowUpChips } from './chat-followup-chips';
import { CodeBlockCard, FormattedTextBlock } from './chat-message-blocks';
import { ChatPlanReceipt } from './chat-plan-card';
import { ChatQuestionCard } from './chat-question-card';
import { ChatScriptReceipt } from './chat-script-card';
import { ChatTicketReceipt } from './chat-ticket-card';
import { ChatWatchReceipt } from './chat-watch-card';
import { useSmoothStreamReveal } from './use-smooth-stream-reveal';
import type { AiProviderId, ChatMessage, ChatQuestionSubmission } from '@/lib/chat/chat.types';
import type { ChatContextMenuState } from './chat-context-menu';

interface ChatMessageItemProps {
  message: ChatMessage;
  fallbackProvider: AiProviderId;
  fallbackModel: string;
  activeSymbol: string;
  activeTimeframe: string;
  isStreaming: boolean;
  isLatestAssistant?: boolean;
  animateEntrance?: boolean;
  onOpenAiSettings: () => void;
  onContextMenuRequest: (menu: ChatContextMenuState) => void;
  onQuoteReply?: (quoted: string) => void;
  onSendFollowUp?: (prompt: string) => void;
  onSubmitQuestionAnswer?: (submission: ChatQuestionSubmission) => void;
  onRevealTick?: () => void;
}

const MSG_SPRING = { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.78 };

export const ChatMessageItem = memo(function ChatMessageItem({
  message, fallbackProvider, fallbackModel, activeSymbol, activeTimeframe,
  isStreaming, isLatestAssistant = false, animateEntrance = false,
  onOpenAiSettings, onContextMenuRequest, onQuoteReply, onSendFollowUp,
  onSubmitQuestionAnswer, onRevealTick,
}: ChatMessageItemProps) {
  const reducedMotion = useReducedMotion();
  const [copiedMsg, setCopiedMsg] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const isUser = message.role === 'user';
  const wasLiveRef = useRef(isStreaming || animateEntrance);
  if (isStreaming || animateEntrance) wasLiveRef.current = true;
  const [scriptSettled, setScriptSettled] = useState(!wasLiveRef.current || Boolean(reducedMotion));
  const handleScriptComplete = useCallback(() => setScriptSettled(true), []);

  const parsedFollowUps = isUser
    ? { cleanContent: message.content, contentWithoutTrailingOffer: message.content, suggestions: [] as string[], source: 'none' as const }
    : parseFollowUpSuggestions(message.content);
  const visibleMessageText = parsedFollowUps.cleanContent;
  const hasPendingQuestion = Boolean(message.questions?.some((q) => q.status === 'pending'));
  const hasCodePreview = !isUser && Boolean(extractStreamingCodePreview(visibleMessageText)?.rawBody.trim());
  useEffect(() => { if (isStreaming && hasCodePreview && scriptSettled) setScriptSettled(false); }, [isStreaming, hasCodePreview, scriptSettled]);
  const holdForScript = !isUser && wasLiveRef.current && hasCodePreview && !scriptSettled && !reducedMotion && !message.error;
  const hideResultWhileWorking = !isUser && (isStreaming || holdForScript) && !hasPendingQuestion;
  const willRenderFollowUps = Boolean(
    isLatestAssistant && !isStreaming && !holdForScript && !hasPendingQuestion && !message.error
    && onSendFollowUp && parsedFollowUps.suggestions.length > 0,
  );
  const displaySourceText = willRenderFollowUps && parsedFollowUps.source === 'prose'
    ? parsedFollowUps.contentWithoutTrailingOffer
    : visibleMessageText;
  const targetContent = hideResultWhileWorking ? '' : isStreaming && !isUser ? stripOpenTrailingCodeFence(visibleMessageText) : displaySourceText;
  const { displayedContent, isRevealing } = useSmoothStreamReveal({
    content: targetContent,
    isStreaming: (isStreaming || holdForScript) && !isUser,
    isLiveMessage: animateEntrance && !isUser,
    reducedMotion: Boolean(reducedMotion),
    onTick: onRevealTick,
  });
  const blocks = parseMessageBlocks(isUser ? message.content : displayedContent);
  const msgProvider = message.provider ?? fallbackProvider; const msgModel = message.model ?? fallbackModel;
  const msgSymbol = message.symbol ?? activeSymbol; const msgTimeframe = message.timeframe ?? activeTimeframe;
  const aiLabel = formatAiModelDisplayName(msgModel, msgProvider);
  const animateContent = !isUser && (animateEntrance || isRevealing);
  const canShowActions = !isRevealing && visibleMessageText.trim().length > 0;
  const canShowTickets = !hideResultWhileWorking && !isRevealing && Boolean(message.ticketSuggestions?.some((t) => t.status !== 'pending'));
  const canShowPlans = !hideResultWhileWorking && !isRevealing && Boolean(message.chartPlans?.some((p) => p.status !== 'pending'));
  const canShowWatches = !hideResultWhileWorking && !isRevealing && Boolean(message.watchSuggestions?.some((w) => w.status !== 'pending'));
  const canShowFollowUps = willRenderFollowUps && !isRevealing;

  const handleCopyMessage = async () => {
    try { await navigator.clipboard.writeText(visibleMessageText); setCopiedMsg(true); toast.copy('Copied message'); window.setTimeout(() => setCopiedMsg(false), 1400); } catch { toast.error('Clipboard copy unavailable'); }
  };
  const handleQuote = () => {
    if (!onQuoteReply || !visibleMessageText.trim()) return;
    onQuoteReply(visibleMessageText);
  };
  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault(); e.stopPropagation();
    const selection = window.getSelection()?.toString().trim() ?? '';
    onContextMenuRequest({ x: e.clientX, y: e.clientY, selection, messageContent: visibleMessageText || undefined, messageEl: bodyRef.current, isAssistant: !isUser });
  };

  const Wrapper = animateEntrance ? motion.div : 'div';
  const wrapperMotion = animateEntrance
    ? reducedMotion
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.12 } }
      : { initial: { opacity: 0, y: 10, scale: 0.985 }, animate: { opacity: 1, y: 0, scale: 1 }, transition: MSG_SPRING }
    : {};

  if (isUser) {
    return (
      <Wrapper {...wrapperMotion} className="group flex flex-col items-end gap-1.5">
        <div
          ref={bodyRef}
          onContextMenu={handleContextMenu}
          className="max-w-[88%] rounded-[12px] border border-white/[0.08] bg-elevated px-3.5 py-2.5 text-[13.5px] leading-[1.52] text-ink shadow-sm select-text"
        >
          {message.imagePreviewUrl && (
            <img
              src={message.imagePreviewUrl}
              alt={message.imageName || 'Attached image'}
              className="mb-2 max-h-[150px] w-auto rounded-[6px] border border-white/15 object-contain"
            />
          )}
          {message.quotedReply && (
            <div className="mb-1.5 flex items-center gap-1.5 border-b border-line/40 pb-1.5 text-[11px] leading-snug text-ink-muted select-none">
              <CornerDownRight className="h-3 w-3 shrink-0 opacity-60" />
              <span className="min-w-0 flex-1 truncate">{message.quotedReply}</span>
            </div>
          )}
          <div className="whitespace-pre-wrap break-words">{message.content}</div>
          {(message.hasChartPng || message.symbol || (message.attachedSkills?.length ?? 0) > 0) && (
            <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5 font-num text-[10px] text-ink-muted">
              {message.attachedSkills?.map((slug) => (
                <span key={slug} className="rounded-[4px] border border-[#e2c48c]/28 bg-[#e2c48c]/10 px-1.5 py-0.25 text-[#e2c48c]">
                  /{slug}
                </span>
              ))}
              {message.hasChartPng && (
                <span className="inline-flex items-center gap-1 rounded-[4px] border border-white/10 bg-black/40 px-1.5 py-0.25 text-ink-secondary">
                  {message.imageName && !message.imageName.endsWith('chart') ? <ImageIcon className="h-2.5 w-2.5" /> : <Camera className="h-2.5 w-2.5" />}
                  <span>{message.imageName ? 'IMG' : 'Chart'}</span>
                </span>
              )}
              {message.symbol && <span>{message.symbol} {message.timeframe}</span>}
            </div>
          )}
        </div>
      </Wrapper>
    );
  }

  return (
    <Wrapper {...wrapperMotion} className="group flex flex-col items-start gap-1">
      <div className="flex w-full items-center gap-2">
        <AiModelAvatar model={msgModel} provider={msgProvider} size="xs" />
        <span className="truncate text-[11.5px] font-medium tracking-[-0.01em] text-ink-secondary">{aiLabel}</span>
        {message.symbol && (
          <span className="shrink-0 font-num text-[10.5px] text-ink-muted">
            {message.symbol} {message.timeframe}
          </span>
        )}
      </div>

      <ChatActivityTimeline
        message={message}
        aiLabel={aiLabel}
        symbol={msgSymbol}
        timeframe={msgTimeframe}
        isStreaming={isStreaming}
        pausedForInput={hasPendingQuestion}
        holdLiveWorkbench={holdForScript}
        onScriptComplete={handleScriptComplete}
      />

      {message.questions?.map((qr) => (
        <ChatQuestionCard
          key={qr.callId}
          requestId={message.id}
          record={qr}
          onSubmit={(sub) => onSubmitQuestionAnswer?.(sub)}
        />
      ))}

      <div
        ref={bodyRef}
        onContextMenu={handleContextMenu}
        className="w-full break-words pl-0.5 text-[13.5px] leading-[1.66] text-ink select-text"
      >
        {blocks.map((b, idx) =>
          b.kind !== 'code' ? (
            <FormattedTextBlock key={idx} text={b.content} animateBlocks={animateContent} />
          ) : !b.isPine ? (
            <CodeBlockCard key={idx} lang={b.lang ?? 'text'} code={b.content} animateBlocks={animateContent} />
          ) : isLatestAssistant && !message.scriptStatuses?.[idx] && !message.error ? null : (
            <ChatScriptReceipt key={idx} requestId={message.id} blockIndex={idx} code={b.content} status={message.scriptStatuses?.[idx]} unclosed={Boolean(b.unclosed)} />
          ),
        )}

        {isRevealing && blocks.length > 0 && (
          <span className="chat-caret-blink ml-0.5 inline-block h-[13px] w-[2px] translate-y-[2px] rounded-full bg-white/80 align-baseline" />
        )}

        {message.error && (
          <div className="mt-2 flex flex-col gap-2 rounded-[8px] border border-bear/45 bg-bear/10 p-3 text-[12px] text-bear-bright">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span className="leading-snug">{message.error}</span>
            </div>
            <button type="button" onClick={onOpenAiSettings} className="self-start rounded-[5px] border border-bear/45 bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:border-line-focus focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/45 cursor-pointer">
              Open AI Chat Settings
            </button>
          </div>
        )}
      </div>

      {canShowPlans && message.chartPlans?.map((cp) => <ChatPlanReceipt key={cp.callId} record={cp} />)}
      {canShowTickets && message.ticketSuggestions?.map((ts) => <ChatTicketReceipt key={ts.callId} requestId={message.id} record={ts} />)}
      {canShowWatches && message.watchSuggestions?.map((ws) => <ChatWatchReceipt key={ws.callId} record={ws} />)}
      {canShowFollowUps && onSendFollowUp && (
        <ChatFollowUpChips suggestions={parsedFollowUps.suggestions} onSelect={onSendFollowUp} />
      )}

      {canShowActions && (
        <div className={cn('mt-0.5 flex items-center gap-1 transition-opacity duration-150', copiedMsg ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100')}>
          <button
            type="button"
            onClick={() => void handleCopyMessage()}
            className={cn('inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/45 cursor-pointer', copiedMsg ? 'text-bull-bright' : 'text-ink-muted hover:bg-white/[0.06] hover:text-white')}
          >
            {copiedMsg ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            <span>{copiedMsg ? 'Copied' : 'Copy'}</span>
          </button>
          {onQuoteReply && (
            <button
              type="button"
              onClick={handleQuote}
              className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] text-ink-muted transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/45 cursor-pointer"
            >
              <Quote className="h-3 w-3" />
              <span>Follow-up</span>
            </button>
          )}
        </div>
      )}
    </Wrapper>
  );
});
