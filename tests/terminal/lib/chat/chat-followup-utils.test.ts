import { describe, expect, it } from 'vitest';
import { formatQuotedExcerpt, parseFollowUpSuggestions, stripFollowUpTag } from '@/lib/chat/chat-followup-utils';
import { buildContextMessages } from '@/lib/chat/chat-send-utils';
import type { ChatMessage } from '@/lib/chat/chat.types';

describe('chat follow-up suggestion parser', () => {
  it('extracts valid trailing follow-up suggestions and strips the hidden tag', () => {
    const raw = 'Structure remains bearish below 50,143.\n\n<!--followups:["Tighten SL to 49,700","Check 1H structure","Set watch at 50,143"]-->';
    const parsed = parseFollowUpSuggestions(raw);
    expect(parsed.source).toBe('tag');
    expect(parsed.cleanContent).toBe('Structure remains bearish below 50,143.');
    expect(parsed.suggestions).toEqual([
      'Tighten SL to 49,700',
      'Check 1H structure',
      'Set watch at 50,143',
    ]);
  });

  it('extracts explicit trailing "Would you like me to:" bullet offers and cleans internal tool names', () => {
    const raw = [
      '- **Monitor the 3627.17 level** as the intraday invalidation point.',
      '',
      'Would you like me to:',
      '- Annotate these levels on the chart via `draw_chart_plan`?',
      '- Set up a `suggest_watch` for a specific bar-close condition (e.g., "closes above 3634.94")?',
      '- Run a Pine Script backtest for a mean-reversion or breakout strategy around these zones?',
    ].join('\n');

    const parsed = parseFollowUpSuggestions(raw);
    expect(parsed.source).toBe('prose');
    expect(parsed.cleanContent).toBe(raw);
    expect(parsed.contentWithoutTrailingOffer).toBe('- **Monitor the 3627.17 level** as the intraday invalidation point.');
    expect(parsed.suggestions).toEqual([
      'Annotate these levels on the chart',
      'Set up a bar-close watch (e.g., "closes above 3634.94")',
      'Run a Pine Script backtest for a mean-reversion or breakout strategy around these zones',
    ]);
  });

  it('does NOT turn regular analysis or next-steps bullets into follow-up buttons', () => {
    const analysis = [
      'Next steps:',
      '- Monitor 3627.17 for invalidation.',
      '- Watch 3634.94 for breakout confirmation.',
    ].join('\n');
    const parsed = parseFollowUpSuggestions(analysis);
    expect(parsed.source).toBe('none');
    expect(parsed.suggestions).toEqual([]);
  });

  it('hides incomplete trailing follow-up tags while streaming so raw markup never flashes', () => {
    expect(parseFollowUpSuggestions('Analysis done.\n<!--followups:["Check 4H').cleanContent).toBe('Analysis done.');
    expect(parseFollowUpSuggestions('Analysis done.\n<!--fo').cleanContent).toBe('Analysis done.');
  });

  it('deduplicates, caps at 3 items, and ignores malformed JSON or code-fenced tags', () => {
    const dup = 'Done.\n<!-- followups: ["Check 1H", "check 1h", "Set alert", "Map FVG", "Extra 4th"] -->';
    expect(parseFollowUpSuggestions(dup).suggestions).toEqual(['Check 1H', 'Set alert', 'Map FVG']);

    const bad = 'Done.\n<!--followups:[not json-->';
    expect(parseFollowUpSuggestions(bad).suggestions).toEqual([]);
    expect(parseFollowUpSuggestions(bad).cleanContent).toBe('Done.');

    const inCode = '```html\n<!--followups:["Inside code"]-->';
    expect(parseFollowUpSuggestions(inCode).cleanContent).toBe(inCode);
    expect(parseFollowUpSuggestions(inCode).suggestions).toEqual([]);
  });

  it('strips follow-up tags from prior assistant turns sent back in LLM context history', () => {
    const prior: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'Analyze GOLD', tsUtc: '2026-12-27T10:00:00Z' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Key level at 3620.\n<!--followups:["Map 1H levels"]-->',
        tsUtc: '2026-12-27T10:00:05Z',
      },
    ];
    const ctx = buildContextMessages(prior, { role: 'user', content: 'Map 1H levels' });
    expect(ctx[1].content).toBe('Key level at 3620.');
    expect(stripFollowUpTag(prior[1].content)).toBe('Key level at 3620.');
  });

  it('strips raw Markdown syntax from quoted excerpts and sends structured quote context to LLM', () => {
    const raw = '# Levels Annotated on GOLD (15m) Chart\nSix key zones have been drawn as **editable native chart tools** via `draw_chart_plan`.\n<!--followups:["Set watch"]-->';
    const quote = formatQuotedExcerpt(raw);
    expect(quote).toBe('Levels Annotated on GOLD (15m) Chart Six key zones have been drawn as editable native chart tools via draw_chart_plan.');

    const ctx = buildContextMessages([], { role: 'user', content: 'Shift SL below 3615', quotedReply: quote });
    expect(ctx).toEqual([{ role: 'user', content: `> ${quote}\n\nShift SL below 3615` }]);
  });
});
