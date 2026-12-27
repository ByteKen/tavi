<div align="center">
  <img src="./docs/tavi.png" alt="Tavi logo" width="96" />
  <h1>Tavi</h1>
</div>

<p align="center">
  <img src="./docs/preview.png" alt="Tavi desktop charting, backtesting, and trading terminal" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/ByteKen/tavi/releases">Releases</a> ·
  <a href="#table-of-contents">Contents</a> ·
  <a href="#data-providers">Data Providers</a> ·
  <a href="#downloads--unsigned-first-launch">Download</a> ·
  <a href="#connect-metatrader-5">Connect MT5</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="./LICENSE">License</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.10.0-2962ff?style=flat-square" alt="Version v0.10.0" />
  <img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-2962ff?style=flat-square" alt="Platform Windows macOS Linux" />
  <img src="https://img.shields.io/badge/license-GPL--3.0-2962ff?style=flat-square" alt="GPL-3.0 License" />
  <img src="https://img.shields.io/badge/MCP-ready-2962ff?style=flat-square" alt="MCP" />
</p>

<p align="center">
  <a href="https://github.com/ByteKen/tavi/actions/workflows/ci.yml"><img src="https://github.com/ByteKen/tavi/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://m8ven.ai/mcp/byteken/tavi?s=readme"><img src="https://m8ven.ai/badge/mcp/byteken/tavi" alt="M8ven Score" /></a>
</p>

Tavi is a free, open-source desktop charting, strategy backtesting, and trading terminal for Windows, macOS, and Linux. It runs standalone out of the box with free real-time crypto streams and optional Forex, Gold, and US Stock APIs, or connects locally to MetaTrader 5 for broker feeds and live order execution. No Tavi account or subscription is required.

> [!NOTE]
> Everything stays on your machine. Market Data API keys, MT5 passwords, and optional AI API keys live in your OS credential vault instead of plain JSON. Drawings, trade history, isolated per-provider bar caches, and journal screenshots stay in local SQLite databases.

## Table of contents

- [Data providers](#data-providers)
- [Features](#features)
  - [Charts, watchlist, and drawing tools](#charts-watchlist-and-drawing-tools)
  - [Execution, live paper trading, and risk controls](#execution-live-paper-trading-and-risk-controls)
  - [Backtesting, stress testing, and AI loop](#backtesting-stress-testing-and-ai-loop)
  - [Bar replay, journal, and Share Studio](#bar-replay-journal-and-share-studio)
  - [AI chat and local MCP](#ai-chat-and-local-mcp)
- [Privacy and data flow](#privacy-and-data-flow)
- [Downloads and first launch](#downloads--unsigned-first-launch)
- [Connect MetaTrader 5](#connect-metatrader-5)
- [Build from source](#build-from-source)
- [Disclaimer](#disclaimer)
- [License and attribution](#license-and-attribution)

## Data providers

Tavi separates **Market Data APIs** (standalone charting, live paper trading, custom scripting, replay, AI chat, and backtesting with no MT5 required) from **MetaTrader 5** (dedicated local broker feed and live order execution). Each mode keeps its own watchlist, isolated paper/broker ledger, and namespaced SQLite candle cache so external API quotes and paper fills never collide with real broker accounts.

| Provider | Markets | Credentials | Transport and notes |
| :--- | :--- | :--- | :--- |
| **Binance Public** | Crypto Spot (`BTC`, `ETH`, `SOL`, `XRP`, `PAXG`, ...) | None | Real-time public WebSocket + REST (automatic failover across enabled crypto venues) |
| **Coinbase Public** | USD Crypto Spot (`BTC-USD`, `ETH-USD`, `SOL-USD`, ...) | None | Real-time public WebSocket + REST |
| **OKX Public** | Global Crypto Spot and `XAUT` Gold (`BTC-USDT`, `XAUT-USDT`, ...) | None | Real-time public WebSocket + REST |
| **Twelve Data** | Global Forex, Gold (`XAU/USD`), Stocks, ETFs, Crypto | Free API key | Hybrid WebSocket (plan-supported symbols) + cached, quota-paced REST (`8 req/min`, `800/day`, automatic closed-market backoff) |
| **Alpaca Markets** | US Stocks and ETFs (`AAPL`, `NVDA`, `TSLA`, `SPY`, `QQQ`, ...) | Free Paper API key | Real-time IEX quotes + 10k bars/call (`200 req/min`) |
| **OANDA v20** | Forex, Gold (`XAU`), Silver, Major Indices | fxTrade API token | Live HTTPS pricing stream + 5,000 candles/call (requires an eligible US/UK/EU/AU/SG/CA fxTrade account; tokens are unavailable on OGM demos) |
| **MetaTrader 5** | Full broker catalog (FX, Metals, Indices, Crypto) + Live Execution | Local MT5 install | Direct local Named Pipe / TCP loopback (`zero API limits`) |

Switch between **Market Data APIs** (Combined Auto with per-feed enable/pause toggles that keep saved keys intact, or pinned to a single venue) and **MetaTrader 5** anytime under **Settings > Data Sources** with staged **Apply Changes**, or during first-launch onboarding.

## Features

### Charts, watchlist, and drawing tools

Tavi renders charts with TradingView Lightweight Charts v5 across 21 standard timeframes (`1m` to `1M`) plus custom resampled intervals, with full app themes (dark and light presets), a custom color picker, live bar countdowns, configurable timezone display, built-in overlays (EMA, VWAP, volume), and a filterable, sortable Watchlist with 15m sparklines, tick flashes, and live `LONG`/`SHORT` position badges.

The built-in clean-room scripting engine runs custom indicators and strategies locally using Pine Script v5-compatible syntax without leaving your machine. It supports live `input.*` overrides, `request.security` and `request.security_lower_tf`, synthetic `ticker.heikinashi` / `ticker.renko` series, user-defined types and methods, `map` / `matrix` / `enum`, local reusable libraries, syntax highlighting, and `.pine` import/export.

The drawing toolbar includes trendlines (hold `Shift` to snap horizontal or vertical), parallel channels, brushes, arrows, shapes, Fibonacci and Gann templates, anchored VWAP, fixed-range and anchored volume profiles, risk/reward boxes, and color-coded price-scale tags. Text notes, callouts, rectangles, order blocks, and FVGs edit inline on the chart. You can stamp ~1,900 Unicode emojis with corner resize handles, pin tools to a floating bar, or press `Q` to open the radial favorites menu.

### Execution, live paper trading, and risk controls

- **Market Data APIs (Live Paper Trading)**: Enabled automatically in standalone API mode using a persistent local paper account (`$10,000` default with `$1k`-`$100k`/custom presets and reset, `$0` commission, live bid/ask fills). Market, limit, and stop orders, SL/TP triggers, chart drag lines, Close All, Performance Calendar, and Share Studio cards (badged `PAPER`) stay strictly isolated from MetaTrader 5.
- **MetaTrader 5 (Live Broker Execution)**: When switched to MT5 mode, orders route directly to your connected broker terminal.

Both modes share the same execution ticket with fixed lot sizes or percentage-of-equity risk sizing, default stop-loss and take-profit offsets, a pre-trade checklist, and daily drawdown lockout. Open positions draw directly on the chart with one-click close, move-to-breakeven, and draggable SL/TP lines, alongside a layered Close All control (all trades, active symbol, winners, or losers). Desktop price alerts trigger with audio and OS notifications even while minimized to the tray, and the MT5 bridge reconnects automatically after system sleep.

### Backtesting, stress testing, and AI loop

Strategy testing runs locally off the main UI thread so large history windows do not freeze the chart.

- Local SQLite bar warehouse (`bars_warehouse.db`) caches deep history pulls from MT5, Market Data APIs, and imported CSV/TSV OHLCV datasets under isolated per-provider keys.
- The Web Worker broker emulator executes Pine Script v5-compatible strategies with `Lots`, `Risk%`, and `Units` sizing, `syminfo.pointvalue`, intrabar 4-tick / SL-first / Bar Magnifier execution, partial exits, OCA groups, `strategy.risk.*` breakers, margin simulation, spread/slippage/commission costs, Trades Analysis, and CSV export.
- The Rust Monte Carlo stress tester evaluates trades against prop-firm rules (FTMO, FundedNext, and custom targets) and renders percentile equity fan charts.
- The `/loop` skill in AI Chat generates and tests strategy candidates against an in-sample split while holding back a chronological out-of-sample (OOS) segment the AI never sees. Each step streams live inside Chat Activity.

### Bar replay, journal, and Share Studio

Bar Replay steps candle-by-candle through Market Data API history, MT5 history, or imported CSV files using an isolated in-memory paper broker (`SIM`). Replay orders are hard-blocked at the engine boundary and can never reach a live broker account.

The Trade Journal stores tags, grades, written notes, and automatic chart screenshots (including drawings) tied to a monthly P&L calendar. Weekly macro events load locally when connected to MT5 and can be pinned onto the chart. Share Studio exports Chart & Drawings snapshots, minimalist Trade Cards, and Monthly Performance cards locally with Hide `$` privacy mode and no cloud upload.

### AI chat and local MCP

The collapsible AI sidebar works bring-your-own-key with OpenAI, Anthropic, Google Gemini, OpenRouter, DeepSeek, Groq, Ollama, or any custom OpenAI-compatible server. It supports streamed reasoning traces, effort controls, chart screenshots, offline local voice dictation, clickable follow-up prompts, active chart timezone awareness, and optional SSRF-checked web search.

For external agents such as Antigravity, OpenAI Codex (`config.toml`), Claude Desktop, Cursor, or Gemini CLI, copy the ready-made local Streamable HTTP config (`http://127.0.0.1:7420/mcp`) or inspect/copy the live 11-tool JSON schema under Settings > AI & Agent > External MCP. Every MCP tool is non-executing: agents can inspect market structure, 32-bin volume profiles, session stats, trade history analytics, and deep strategy backtest/OOS/stress results (`validate_pine_script`), draw up to 30 editable chart tools (`draw_chart_plan`), or propose a trade ticket for manual review (`propose_ghost_setup`), but they cannot place live orders.

## Privacy and data flow

| Data or action | Where it lives or goes |
| :--- | :--- |
| Market Data API keys, MT5 passwords & AI API keys | OS credential vault (Credential Manager, Keychain, Secret Service) |
| Drawings, journal, screenshots, alerts | Local SQLite database in your Tavi app data directory |
| Historical bar cache for backtesting | Local `bars_warehouse.db` SQLite file (isolated per provider) |
| MT5 bridge & external MCP server | Loopback only (`127.0.0.1:7410` for MT5, `127.0.0.1:7420` for MCP) |
| Outbound network requests | Selected Market Data APIs (Binance, Coinbase, OKX, Twelve Data, Alpaca, OANDA), cached provider logos, Google Fonts, GitHub Releases update checks, optional offline voice model download, and only when you invoke AI Chat, your chosen provider or web search |

<a id="downloads--unsigned-first-launch"></a>
## Downloads and first launch

Download the latest build from [GitHub Releases](https://github.com/ByteKen/tavi/releases):

| System | Recommended installer | Other builds |
| :--- | :--- | :--- |
| Windows | `Windows_x64.exe` | `.msi`, portable `.zip` (no install) |
| macOS (13.3+) | `MacOS_arm64.dmg` (Apple Silicon) or `MacOS_x64.dmg` (Intel) | `.app.tar.gz` updater archive |
| Linux | `Linux_x86_64.AppImage` or `Linux_arm64.AppImage` | `.deb`, portable `.tar.gz` |

Tavi is free open-source software without a paid Apple or Microsoft signing certificate, so your OS may warn on first launch:

- Windows: click More info, then Run anyway.
- macOS: drag Tavi into Applications. If Gatekeeper reports the ad-hoc build as damaged on Sonoma or Sequoia, clear the quarantine attribute once in Terminal: `xattr -cr /Applications/Tavi.app`
- Linux: mark the file executable (`chmod +x tavi-*_Linux_*.AppImage && ./tavi-*_Linux_*.AppImage`). On Ubuntu 22.04+ without FUSE 2, install `libfuse2` or pass `--appimage-extract-and-run`.

## Connect MetaTrader 5

*Optional: skip this section if you only use standalone Market Data APIs for charting, live paper trading, replay, and backtesting.*

1. Install [MetaTrader 5](https://www.metatrader5.com/) (not bundled with Tavi).
2. Switch to **MetaTrader 5** in onboarding or Settings > Data Sources, then open the MT5 Account Manager. Tavi scans for MT5 folders automatically and deploys `TaviBridge.ex5` (use Browse Folder for custom paths).
3. Enter your MT5 login, password, and broker server, then connect. Make sure Algo Trading is enabled in MT5 (and Allow DLL imports on Windows). You can also enable silent MT5 auto-start on app launch.

<details>
<summary>macOS, Linux (Wine), and remote VPS notes</summary>

- Wine on macOS/Linux: Tavi scans official macOS `MetaTrader 5.app`, CrossOver, Whisky, Bottles, and `~/.wine` prefixes automatically.
- MT5 local connection: in Tools > Options > Expert Advisors, enable Algo Trading and add `127.0.0.1` to allowed URLs (port `7410` stays local).
- Remote Windows PC or VPS: forward TCP port `7410` over SSH to connect Tavi to a remote MT5 terminal.
- Optional Linux packages: `libsecret-tools` (keyring storage), `libnotify-bin` (alerts), and `zenity` or `kdialog` (folder picker).

</details>

## Build from source

Prerequisites: Node.js 20+ (CI uses Node 24), npm, Rust stable, and your OS WebView build tools (Visual Studio C++ Build Tools on Windows, Xcode Command Line Tools on macOS, or `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf` on Debian/Ubuntu).

```bash
git clone https://github.com/ByteKen/tavi.git
cd tavi
npm install

npm run tauri:dev                                        # Run desktop app in dev mode
npm run tauri:build                                      # Build native installer for current OS
npm run typecheck                                        # TypeScript check
npm test && npm run test:scripts                         # Run frontend & release script tests
cargo test --manifest-path engine/Cargo.toml --locked    # Run Rust unit & integration tests
```

To recompile the MQL5 bridge after editing `bridge/TaviBridge.mq5` on Windows:

```powershell
& "C:\Program Files\MetaTrader 5\MetaEditor64.exe" /compile:"$PWD\bridge\TaviBridge.mq5" /log
```

## Disclaimer

Tavi is an independent open-source project and is not affiliated with, sponsored by, or endorsed by MetaQuotes Ltd., TradingView, Inc., or any exchange, data vendor, or broker. MetaTrader 5 and MQL5 are trademarks of MetaQuotes Ltd.; TradingView, Pine Script, and Lightweight Charts are trademarks of TradingView, Inc. Tavi's scripting runtime is an independent clean-room implementation built solely for local compatibility and is not an official TradingView runtime.

Trading carries substantial risk of loss. This software is provided "AS IS" without warranty of any kind and does not constitute financial or investment advice. Test on a demo account first and verify that local bridge EAs are permitted by your broker or prop firm.

## License and attribution

Licensed under the [GNU General Public License v3.0](./LICENSE) (`GPL-3.0-only`). The standalone MT5 bridge plugin (`bridge/TaviBridge.mq5`) is licensed separately under the [Apache License 2.0](./bridge/LICENSE). See [NOTICE](./NOTICE) for trademark reservations and third-party disclosures.

- Charting powered by [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/) (`Copyright 2023 TradingView, Inc.`, Apache-2.0).
- Optional broker execution and economic calendar events are read locally from your connected MetaTrader 5 terminal.
