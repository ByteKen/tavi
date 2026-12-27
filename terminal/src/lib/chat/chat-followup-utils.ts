export interface ParsedFollowUpResult {
  /** Text with hidden `<!--followups:...-->` tags removed (safe for copy, history, and older turns). */
  cleanContent: string;
  /** Text with a redundant trailing prose offer block removed when interactive chips are shown. */
  contentWithoutTrailingOffer: string;
  suggestions: string[];
  source: 'tag' | 'prose' | 'none';
}

const MAX_FOLLOWUPS = 3;
const MIN_PROMPT_LEN = 3;
const MAX_PROMPT_LEN = 140;
const COMPLETE_TAG_RE = /\s*<!--\s*followups\s*:\s*(\[[\s\S]*?\])\s*-->\s*$/i;
const PARTIAL_TAG_RE = /\s*<!--\s*f(?:o(?:l(?:l(?:o(?:w(?:u(?:p(?:s(?:\s*:[\s\S]*)?)?)?)?)?)?)?)?)?$/i;
const OFFER_LEAD_RE = /^(?:\*{0,2})(?:would you like(?: me)? to|do you want(?: me)? to|want me to|should i|let me know if you(?:'d| would) like(?: me)? to|next,?\s*(?:would you like|want me) to)\b[^\n]{0,44}[:?]\*{0,2}\s*$/i;
const BULLET_LINE_RE = /^\s*(?:[-*•]|\d+[.)])\s+(.+)$/;

function isInsideOpenCodeFence(text: string): boolean {
  const fences = text.match(/```/g);
  return Boolean(fences && fences.length % 2 === 1);
}

function cleanSuggestionText(raw: string): string {
  return raw
    .replace(/^[-*•\d.)\s]+/, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\b(?:via|using|with)\s+(?:draw_chart_plan|propose_ghost_setup|suggest_watch|get_market_context|validate_pine_script|start_backtest_loop)\b/gi, '')
    .replace(/\bsuggest_watch\s+for\s+a\s+specific\s+bar-close\s+condition\b/gi, 'bar-close watch')
    .replace(/\bsuggest_watch\b/gi, 'bar-close watch')
    .replace(/\bdraw_chart_plan\b/gi, 'chart annotations')
    .replace(/\bpropose_ghost_setup\b/gi, 'trade setup')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:?!])/g, '$1')
    .replace(/\?+$/, '')
    .trim();
}

function sanitizeSuggestions(rawList: unknown): string[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const cleaned = cleanSuggestionText(item);
    if (cleaned.length < MIN_PROMPT_LEN || cleaned.length > MAX_PROMPT_LEN) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= MAX_FOLLOWUPS) break;
  }
  return out;
}

/**
 * Fallback for models that write an explicit trailing offer list ("Would you like me to:\n- ...")
 * instead of the hidden `<!--followups:[...]-->` tag. Strictly matches only a final 1-3 bullet offer.
 */
function extractTrailingProseOffer(text: string): { prefix: string; suggestions: string[] } | null {
  const trimmed = text.trimEnd();
  if (!trimmed || isInsideOpenCodeFence(trimmed)) return null;

  const lines = trimmed.split(/\r?\n/);
  const bullets: string[] = [];
  let idx = lines.length - 1;

  while (idx >= 0) {
    const line = lines[idx];
    if (!line.trim()) {
      if (bullets.length === 0) { idx -= 1; continue; }
      break;
    }
    const m = BULLET_LINE_RE.exec(line);
    if (m) {
      bullets.unshift(m[1]);
      idx -= 1;
      continue;
    }
    // Continuation line of a wrapped bullet (indented or plain line directly above a matched bullet is ignored)
    if (bullets.length > 0 && /^\s{2,}\S/.test(line)) {
      bullets[0] = `${line.trim()} ${bullets[0]}`;
      idx -= 1;
      continue;
    }
    break;
  }

  if (bullets.length === 0 || bullets.length > MAX_FOLLOWUPS) return null;

  // Skip blank lines between the bullets and the offer lead-in
  while (idx >= 0 && !lines[idx].trim()) idx -= 1;
  if (idx < 0 || !OFFER_LEAD_RE.test(lines[idx].trim())) return null;

  const suggestions = sanitizeSuggestions(bullets);
  if (suggestions.length === 0) return null;

  const prefix = lines.slice(0, idx).join('\n').trimEnd();
  return { prefix, suggestions };
}

/**
 * Extracts follow-up prompt suggestions from an assistant reply:
 * 1) Structured trailing `<!--followups:[...]-->` tag (preferred, always stripped), or
 * 2) Strict trailing `"Would you like me to:"` 1-3 bullet offer (fallback for models that skip the tag).
 */
export function parseFollowUpSuggestions(raw: string): ParsedFollowUpResult {
  if (!raw) return { cleanContent: '', contentWithoutTrailingOffer: '', suggestions: [], source: 'none' };

  const complete = COMPLETE_TAG_RE.exec(raw);
  if (complete) {
    const prefix = raw.slice(0, complete.index);
    if (!isInsideOpenCodeFence(prefix)) {
      let suggestions: string[] = [];
      try { suggestions = sanitizeSuggestions(JSON.parse(complete[1])); } catch { suggestions = []; }
      const clean = prefix.trimEnd();
      return { cleanContent: clean, contentWithoutTrailingOffer: clean, suggestions, source: suggestions.length > 0 ? 'tag' : 'none' };
    }
  }

  const partial = PARTIAL_TAG_RE.exec(raw);
  if (partial) {
    const prefix = raw.slice(0, partial.index);
    if (!isInsideOpenCodeFence(prefix)) {
      const clean = prefix.trimEnd();
      return { cleanContent: clean, contentWithoutTrailingOffer: clean, suggestions: [], source: 'none' };
    }
  }

  const proseOffer = extractTrailingProseOffer(raw);
  if (proseOffer) {
    return {
      cleanContent: raw,
      contentWithoutTrailingOffer: proseOffer.prefix,
      suggestions: proseOffer.suggestions,
      source: 'prose',
    };
  }

  return { cleanContent: raw, contentWithoutTrailingOffer: raw, suggestions: [], source: 'none' };
}

/** Strips hidden follow-up metadata tags for clipboard copies, quotes, and LLM history. */
export function stripFollowUpTag(raw: string): string {
  return parseFollowUpSuggestions(raw).cleanContent;
}

/** Strips raw Markdown syntax from a cited reply or selection for clean non-editable quote chips. */
export function formatQuotedExcerpt(raw: string, maxLen = 180): string {
  const cleaned = stripFollowUpTag(raw)
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/^\s{0,3}(?:>+\s*|#{1,6}\s+|[-*•]\s+|\d+[.)]\s+)/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 3)).trimEnd()}...`;
}
