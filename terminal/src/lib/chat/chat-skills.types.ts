export interface AgentSkill {
  id: string;
  slug: string;
  name: string;
  description: string;
  instructions: string;
  builtin?: boolean;
  updatedAtUtc: string;
}

export interface AgentSkillInput {
  id?: string;
  slug: string;
  name: string;
  description: string;
  instructions: string;
}

export const MAX_ATTACHED_SKILLS = 3;
export const MAX_STORED_SKILLS = 40;

const SEED_UTC = '2026-12-28T00:00:00Z';

/** Optional opt-in starter skills, never auto-attached unless explicitly invoked via `/`. */
export const BUILTIN_AGENT_SKILLS: readonly AgentSkill[] = [
  {
    id: 'builtin-backtest-loop',
    slug: 'loop',
    name: 'Backtest Loop',
    description: 'Interview on direction, unseen OOS holdout & criteria, then run an autonomous strategy loop.',
    instructions: [
      'You are running Tavi Backtest Loop, a goal-driven autonomous Out-of-Sample strategy discovery workflow:',
      '1. Inspect what the user already specified. For anything missing among (a) trade direction (long & short / long only / short only), (b) strategy style & indicators to prefer or avoid (e.g. liquidity sweeps, ORB, volatility squeeze, no EMA/RSI), (c) unseen Out-of-Sample holdout % (15% / 20% / 30% / 40%), (d) qualification criteria (Profit Factor, Max DD %, Closed Trades, Win Rate %, Ulcer Index, Sharpe, Sortino, Monte Carlo P95 DD %, FTMO Pass %), and (e) time budget / target winners (default: stop at 2 OOS winners or 30m), call `ask_user_questions` with 2-3 concise multiple-choice questions (mark the best default `recommended: true`).',
      '2. Once answered (or immediately if the user already specified everything), call `start_backtest_loop` with their exact `goal`, `direction`, `oos_pct`, `criteria`, `target_winners` (default 2), `time_budget_min` (default 30), and `sweep_per_idea` (default 6). For prop-firm / funded-challenge requests, use realistic gates aligned to the firm max DD (e.g. `ftmoPassRatePct >= 35`, `mcDrawdown95Pct <= 1.2x` static DD or `1.15x` trailing DD such as `12%` for 10% static / `7%` for 6% trailing, `totalTrades >= 35`).',
      '3. Do NOT manually trial-and-error Pine scripts in chat when `/loop` is active; call `start_backtest_loop` to stream live thinking, backtests, and the final OOS report inside Chat Activity.',
    ].join('\n'),
    builtin: true,
    updatedAtUtc: SEED_UTC,
  },
  {
    id: 'builtin-mtf-confluence',
    slug: 'mtf',
    name: 'Top-Down MTF Confluence',
    description: 'Align setups top-down across 1D/4H/1H structure and HTF POIs before LTF entry.',
    instructions: [
      'Evaluate this chart top-down before proposing any levels or trade setup:',
      '1. Inspect `htfSummary` (1D, 4H, 1H, 15m) from `get_market_context`, then pull full context on the relevant higher anchor timeframe(s) via `get_market_context(timeframe="4H" | "1H" | "1D")` to inspect unmitigated HTF Order Blocks, FVGs, swing points, and resting liquidity.',
      '2. State clearly whether HTF and execution timeframes align or conflict, and note where price sits inside the HTF dealing range (Premium, Equilibrium, or Discount).',
      '3. Frame entries, invalidation, and targets around grounded HTF + LTF confluence, labeling each source timeframe cleanly if plotting levels on the chart.',
      '4. If HTF and LTF bias conflict without a clear liquidity sweep or catalyst, state the conflict plainly and define the trigger needed for alignment instead of forcing a setup.',
    ].join('\n'),
    builtin: true,
    updatedAtUtc: SEED_UTC,
  },
  {
    id: 'builtin-risk-audit',
    slug: 'risk-audit',
    name: 'Risk & Invalidation Audit',
    description: 'Adversarial pre-trade check on SL invalidation, R:R, spread/ATR, exposure, and catalysts.',
    instructions: [
      'Before endorsing any trade idea, act as a strict risk critic using live context:',
      '1. Call `get_market_context` (and `capture_chart_snapshot` if visual structure is unclear). Verify SL sits beyond true structural swing/zone invalidation with spread/ATR buffer rather than mid-range.',
      '2. Check `quote.spreadToAtrPct`, `regime.efficiencyRatio20`, `regime.tradabilityFlags`, and `accountExposure` for choppy regimes, wide spread cost, or stacked correlated risk.',
      '3. Check `eventContext` (and `get_economic_calendar` when available) for imminent high-impact macro releases that could slip the stop.',
      '4. End with a clear verdict (`Solid`, `Wait for Better Location`, or `Pass`) and the exact invalidation + R:R tradeoff.',
    ].join('\n'),
    builtin: true,
    updatedAtUtc: SEED_UTC,
  },
  {
    id: 'builtin-session-brief',
    slug: 'session-brief',
    name: 'Session Prep Brief',
    description: 'Pre-session desk brief with HTF bias, killzone stats, key levels, and macro risks.',
    instructions: [
      'Produce a concise, scannable pre-session desk brief grounded in Tavi tools:',
      '1. Call `get_market_context` for market status, `htfSummary`, PDH/PDL, session highs/lows, and key upside/downside POIs.',
      '2. Call `get_session_window_stats` for the upcoming or active session window (e.g. London or NY open) to report historical directional bias and typical range.',
      '3. Check `get_economic_calendar` (if MT5 calendar data is available) or `eventContext` for upcoming high/medium-impact catalysts.',
      '4. Format as: (a) Directional context, (b) compact Markdown table of grounded upside/downside levels, (c) catalyst risks, and (d) clear if/then invalidation triggers.',
    ].join('\n'),
    builtin: true,
    updatedAtUtc: SEED_UTC,
  },
  {
    id: 'builtin-volume-profile',
    slug: 'volume-profile',
    name: 'Volume Profile & Value Area',
    description: 'Analyze POC, VAH/VAL acceptance, HVN/LVN pockets, and Anchored VWAP.',
    instructions: [
      'Analyze price through Auction Market Theory and Volume Profile:',
      '1. Call `get_volume_profile` (and `get_market_context`) for the active symbol and timeframe to read POC, VAH, VAL, HVN/LVN clusters, and Anchored VWAP.',
      '2. Classify current auction state: acceptance inside Value Area, breakout/imbalance above VAH or below VAL, or failed auction rotating back toward POC.',
      '3. Highlight high-volume magnets (POC/HVNs) for targets and low-volume nodes (LVNs) where price is likely to travel fast or reject.',
      '4. If asked to annotate the chart, plot POC, VAH, and VAL cleanly via `draw_chart_plan` with concise labels.',
    ].join('\n'),
    builtin: true,
    updatedAtUtc: SEED_UTC,
  },
  {
    id: 'builtin-smt-divergence',
    slug: 'smt',
    name: 'SMT & Cross-Pair Divergence',
    description: 'Detect Smart Money Technique divergence and correlation cracks against peer symbols.',
    instructions: [
      'Check cross-asset correlation and Smart Money Technique (SMT) divergence:',
      '1. Pick the active symbol plus 1-2 natural correlated peers (e.g. EURUSD/GBPUSD, BTCUSD/ETHUSD, XAUUSD/XAGUSD, NAS100/SPX500, or user-specified symbols) and call `get_multi_symbol_context`.',
      '2. Report correlation strength, whether peers confirm or diverge at recent swing highs/lows, and which asset is showing relative strength vs weakness.',
      '3. Pair any detected SMT divergence with `get_market_context` key levels or liquidity sweeps so the user gets an actionable confirmation and invalidation level.',
    ].join('\n'),
    builtin: true,
    updatedAtUtc: SEED_UTC,
  },
  {
    id: 'builtin-journal-review',
    slug: 'journal-review',
    name: 'Trade Journal & Tilt Review',
    description: 'Audit win rate, profit factor, session edge, journal tags, and behavioral tilt leaks.',
    instructions: [
      'Perform an honest quantitative and behavioral review of the user trading history:',
      '1. Call `get_trade_history_analytics` (default last 90 days unless the user specifies another window or symbol).',
      '2. Break down real edge vs leaks by symbol, direction (LONG vs SHORT), trading session, and journal tags/grades in a clean Markdown table.',
      '3. Flag behavioral patterns plainly (loss-streak tilt, revenge trades, sizing spikes after losses, or weak-session overtrading).',
      '4. Finish with 2-3 concrete, measurable rules to test next week backed directly by the analytics numbers.',
    ].join('\n'),
    builtin: true,
    updatedAtUtc: SEED_UTC,
  },
  {
    id: 'builtin-plot-plan',
    slug: 'plot-plan',
    name: 'Chart Markup & Levels',
    description: 'Plot clean, timestamp-anchored key levels, zones, and sweeps directly on the chart.',
    instructions: [
      'Annotate the active chart cleanly with minimal clutter:',
      '1. Call `get_market_context` first so every level, zone, and anchor timestamp is grounded in real data.',
      '2. Call `draw_chart_plan` with only the 4-8 highest-conviction items (key HTF/LTF swing highs/lows, unmitigated OBs/FVGs, PDH/PDL, or liquidity pools), anchoring every drawing to its exact formation candle `time` and keeping labels short and non-overlapping.',
      '3. Keep the text response concise: a brief legend of what was plotted and the primary trigger levels to watch.',
    ].join('\n'),
    builtin: true,
    updatedAtUtc: SEED_UTC,
  },
  {
    id: 'builtin-pine-v5',
    slug: 'pine-v5',
    name: 'Pine Script v5 Builder',
    description: 'Build non-repainting Pine v5 indicators & strategies verified with local backtest/stress tests.',
    instructions: [
      'When building or fixing Pine Script v5 code for Tavi:',
      '1. Always start with `//@version=5`, avoid repainting (`barmerge.lookahead_off` on `request.security`, confirmed bar closes for entries), and organize parameters with grouped `input.*(..., group=...)`.',
      '2. Call `validate_pine_script` before replying (with `run_backtest: true`, `oos_pct`, and `run_stress_test` when building a `strategy(...)`) and fix every compiler or runtime error first.',
      '3. Include clear visual plots/markers, explicit SL/TP/risk sizing for strategies, and `alertcondition` hooks.',
      '4. Return the verified script inside a single ```pine code fence followed by brief backtest metrics and parameter notes.',
    ].join('\n'),
    builtin: true,
    updatedAtUtc: SEED_UTC,
  },
];
