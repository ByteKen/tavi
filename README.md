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
  <a href="#why-mt5-direct-feed">Direct Broker Feed</a> ·
  <a href="#data-providers">Data Providers</a> ·
  <a href="#downloads--unsigned-first-launch">Download</a> ·
  <a href="#connect-metatrader-5">Connect MT5</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="./LICENSE">License</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.11.0-2962ff?style=flat-square" alt="Version v0.11.0" />
  <a href="https://github.com/ByteKen/tavi/releases"><img src="https://img.shields.io/github/downloads/ByteKen/tavi/total?style=flat-square&color=2962ff" alt="GitHub Downloads" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-2962ff?style=flat-square" alt="Platform Windows macOS Linux" />
  <img src="https://img.shields.io/badge/license-GPL--3.0-2962ff?style=flat-square" alt="GPL-3.0 License" />
  <img src="https://img.shields.io/badge/MCP-ready-2962ff?style=flat-square" alt="MCP" />
</p>

<p align="center">
  <a href="https://github.com/ByteKen/tavi/actions/workflows/ci.yml"><img src="https://github.com/ByteKen/tavi/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://m8ven.ai/mcp/byteken/tavi?s=readme"><img src="https://m8ven.ai/badge/mcp/byteken/tavi" alt="M8ven Score" /></a>
</p>

Tavi is a free, open-source desktop charting, backtesting, and execution terminal for Windows, macOS, and Linux. Open it right away with free live crypto streams and optional FX, Gold, and US Stock APIs, or hook it straight into your local MetaTrader 5 terminal to chart and trade your broker's own live feed. No Tavi account, cloud relay, or monthly data plan.

> [!NOTE]
> All data stays local. API keys and MT5 passwords go into your OS credential vault (never plain JSON). Drawings, trade history, isolated per-provider bar caches, and journal screenshots stay in local SQLite files.

## Table of contents

- [Direct broker ticks with MetaTrader 5](#why-mt5-direct-feed)
- [Data providers](#data-providers)
- [Features](#features)
  - [Charts, multi-monitor layouts, and drawing tools](#charts-multi-monitor-layouts-and-drawing-tools)
  - [On-chart execution, prop-firm shield, and live paper trading](#on-chart-execution-prop-firm-shield-and-live-paper-trading)
  - [Backtesting, stress testing, and AI loop](#backtesting-stress-testing-and-ai-loop)
  - [Bar replay, trade journal, and Share Studio](#bar-replay-trade-journal-and-share-studio)
  - [AI chat and local MCP](#ai-chat-and-local-mcp)
- [Privacy and data flow](#privacy-and-data-flow)
- [Downloads and first launch](#downloads--unsigned-first-launch)
- [Connect MetaTrader 5](#connect-metatrader-5)
- [Build from source](#build-from-source)
- [Disclaimer](#disclaimer)
- [License and attribution](#license-and-attribution)

<a id="why-mt5-direct-feed"></a>
## Direct broker ticks with MetaTrader 5

Most web charts pull from a third-party reference feed whose spread and wicks do not match your broker, then put real-time data behind a paid tier. Connected to MetaTrader 5, Tavi reads directly from your local terminal over an authenticated Windows Named Pipe or `127.0.0.1` TCP socket.

You chart the exact bid, ask, spread, and candle closes you get filled on. Ticks move from MT5 to Tavi over local IPC in under a millisecond with no middleman server, no rate limits, and full access to every symbol and calendar event your broker lists.

## Data providers

Tavi separates **Market Data APIs** (standalone charting, live paper trading, scripting, replay, AI chat, and backtesting without MT5) from **MetaTrader 5** (direct local broker ticks and live execution). Each mode keeps its own watchlist, isolated paper/broker ledger, and per-provider SQLite bar cache so paper fills never mix with live accounts.

| Provider | Markets | Credentials | Transport and notes |
| :--- | :--- | :--- | :--- |
| **MetaTrader 5** | Full broker catalog (FX, Metals, Indices, Crypto) + live execution | Local MT5 install | Authenticated local Named Pipe / TCP loopback (zero API limits) |
| **Binance Public** | Crypto Spot (`BTC`, `ETH`, `SOL`, `XRP`, `PAXG`, ...) | None | Live public WebSocket + REST with automatic venue failover |
| **Coinbase Public** | USD Crypto Spot (`BTC-USD`, `ETH-USD`, `SOL-USD`, ...) | None | Live public WebSocket + REST |
| **OKX Public** | Global Crypto Spot and `XAUT` Gold (`BTC-USDT`, `XAUT-USDT`, ...) | None | Live public WebSocket + REST |
| **Twelve Data** | Global Forex, Gold (`XAU/USD`), Stocks, ETFs, Crypto | Free API key | Hybrid WebSocket + cached, quota-paced REST (`8 req/min`, `800/day`) |
| **Alpaca Markets** | US Stocks and ETFs (`AAPL`, `NVDA`, `TSLA`, `SPY`, `QQQ`, ...) | Free Paper API key | Live IEX quotes + 10k bars/call (`200 req/min`) |
| **OANDA v20** | Forex, Gold (`XAU`), Silver, Major Indices | fxTrade API token | Live HTTPS pricing stream + 5,000 candles/call (eligible fxTrade accounts) |

Switch between **Market Data APIs** (Combined Auto with per-feed toggles, or pinned to one provider) and **MetaTrader 5** anytime in **Settings > Data Sources**.

## Features

### Charts, multi-monitor layouts, and drawing tools

Charts run on TradingView Lightweight Charts v5 across 21 standard timeframes (`1m` to `1M`) plus custom resampled intervals, dark and light themes, live bar countdowns, custom timezone display, EMA/VWAP/volume overlays, and a sortable Watchlist with 15m sparklines and live `LONG`/`SHORT` badges.

Split the workspace into multi-pane layouts or drag any tab or pane off the main window into a standalone pop-out window for a second monitor, with synced symbols, synced crosshairs, and drag-back-to-dock.

The local scripting engine runs Pine Script v5-compatible indicators and strategies on your machine with live `input.*` overrides, `request.security` and `request.security_lower_tf`, `ticker.heikinashi` / `ticker.renko`, user-defined types and methods, `map` / `matrix` / `enum`, reusable libraries, and `.pine` import/export.

The drawing rail covers trendlines (`Shift` snaps horizontal/vertical), parallel channels, brushes, arrows, shapes, Fibonacci and Gann tools, anchored VWAP, fixed-range and anchored volume profiles, risk/reward boxes, price-scale tags, ~1,900 resizable emojis, a pinned floating bar, and a `Q` radial menu. Text notes, callouts, rectangles, order blocks, and FVGs edit inline on the chart.

### On-chart execution, prop-firm shield, and live paper trading

Standalone API mode runs a local paper broker (`$10,000` default with `$1k`-`$100k`/custom presets, `$0` commission, live bid/ask fills) that stays isolated from MT5. Switch to MT5 mode to route orders straight to your connected broker.

Both modes share the execution ticket with fixed lot or `%`-of-equity risk sizing, chart-click price picking for Limit and Stop orders, and a collapsible pre-trade checklist. Open positions and pending Limit/Stop orders draw directly on the chart: drag SL, TP, or pending entry levels on the canvas, or manage positions from the floating action bar (one-click close, partials, breakeven, and stacked cluster controls for 30+ layered entries).

When connected to MT5 (`TaviBridge.ex5`), you can arm per-ticket **Auto-BE** and **Partial TP (TP1/TP2)** rules that run inside the EA itself. Under **Settings > Prop & Risk**, the optional **Prop-Firm Rule Shield** adds custom firm profiles, hard daily drawdown lockout, high-impact news blackout windows, and post-loss cooldowns. Desktop price alerts trigger with audio and OS notifications while minimized to the tray.

### Backtesting, stress testing, and AI loop

Strategy runs execute in a Web Worker off the main UI thread so large date ranges do not stall the chart. A local SQLite warehouse (`bars_warehouse.db`) caches deep history from MT5, Market Data APIs, and imported CSV/TSV OHLCV files under separate per-provider keys.

The broker emulator supports `Lots`, `Risk%`, and `Units` sizing, `syminfo.pointvalue`, intrabar 4-tick / SL-first / Bar Magnifier simulation, partial exits, OCA groups, `strategy.risk.*` breakers, margin checks, spread/slippage/commission costs, and CSV export. The Rust Monte Carlo stress tester checks strategies against prop-firm rules and plots percentile equity fans. Inside AI Chat, `/loop` iterates on strategy candidates against an in-sample split while holding back a chronological out-of-sample segment the AI never sees.

### Bar replay, trade journal, and Share Studio

Bar Replay steps candle-by-candle through API history, MT5 history, or CSV imports on an isolated in-memory paper broker (`SIM`). Replay orders are hard-blocked in Rust and can never reach a broker account.

The Trade Journal logs tags, grades, notes, MAE/MFE edge stats, and automatic chart snapshots with entry/exit trade plots attached to a monthly P&L calendar. Weekly macro events load locally from MT5 and pin directly onto the chart. Share Studio exports chart snapshots, Trade Cards, and Monthly Performance cards locally with Hide `$` privacy mode and no cloud upload.

### AI chat and local MCP

The collapsible AI sidebar works bring-your-own-key with OpenAI, Anthropic, Google Gemini, OpenRouter, DeepSeek, Groq, Ollama, or any custom OpenAI-compatible endpoint. It supports streamed reasoning traces, effort settings, chart snapshots, offline local voice dictation, follow-up prompts, active chart timezone context, synchronized multi-window drawing cursors, and optional SSRF-checked web search.

For external agents such as Antigravity, OpenAI Codex (`config.toml`), Claude Desktop, Cursor, or Gemini CLI, copy the local Streamable HTTP config (`http://127.0.0.1:7420/mcp`, bearer-token authenticated) or inspect the 11-tool JSON schema under **Settings > AI & Agent > External MCP**. Every MCP tool is read-only: agents can query market structure, 32-bin volume profiles, session stats, trade history analytics, and backtest/stress results (`validate_pine_script`), draw up to 30 editable chart annotations (`draw_chart_plan`), or propose a manual-review ticket (`propose_ghost_setup`), but they cannot submit live orders.

## Privacy and data flow

| Data or action | Where it lives or goes |
| :--- | :--- |
| Market Data API keys, MT5 passwords, and AI API keys | OS credential vault (Credential Manager, Keychain, Secret Service) |
| Drawings, journal, screenshots, alerts | Local SQLite database in your Tavi app data directory |
| Historical bar cache for backtesting | Local `bars_warehouse.db` SQLite file (isolated per provider) |
| MT5 bridge and external MCP server | Authenticated loopback only (`127.0.0.1:7410` for MT5, `127.0.0.1:7420` for MCP) |
| Outbound network requests | Enabled Market Data APIs, cached provider logos, Google Fonts, GitHub Releases update checks, optional offline voice model download, and only when you invoke AI Chat, your chosen provider or web search |

<a id="downloads--unsigned-first-launch"></a>
## Downloads and first launch

Download the latest build from [GitHub Releases](https://github.com/ByteKen/tavi/releases):

| System | Recommended installer | Other builds |
| :--- | :--- | :--- |
| Windows | `Windows_x64.exe` | `.msi`, portable `.zip` (no install) |
| macOS (13.3+) | `MacOS_arm64.dmg` (Apple Silicon) or `MacOS_x64.dmg` (Intel) | `.app.tar.gz` updater archive |
| Linux | `Linux_x86_64.AppImage` or `Linux_arm64.AppImage` | `.deb`, portable `.tar.gz` |

Tavi is free open-source software without a paid Apple or Microsoft signing certificate, so your OS may show a warning on first launch:

- Windows: click More info, then Run anyway.
- macOS: drag Tavi into Applications. If Gatekeeper reports the ad-hoc build as damaged on Sonoma or Sequoia, clear the quarantine flag once in Terminal: `xattr -cr /Applications/Tavi.app`
- Linux: mark executable (`chmod +x tavi-*_Linux_*.AppImage && ./tavi-*_Linux_*.AppImage`). On Ubuntu 22.04+ without FUSE 2, install `libfuse2` or pass `--appimage-extract-and-run`.

## Connect MetaTrader 5

*Optional: skip this section if you only use standalone Market Data APIs for charting, live paper trading, replay, and backtesting.*

1. Install [MetaTrader 5](https://www.metatrader5.com/) (not bundled with Tavi).
2. Switch to **MetaTrader 5** in onboarding or Settings > Data Sources, then open the MT5 Account Manager. Tavi scans for MT5 folders automatically and deploys `TaviBridge.ex5` (use Browse Folder for custom paths).
3. Enter your MT5 login, password, and broker server, then connect. Make sure Algo Trading is enabled in MT5 (and Allow DLL imports on Windows). You can also enable silent MT5 auto-start on boot.

<details>
<summary>macOS, Linux (Wine), and remote VPS notes</summary>

- Wine on macOS/Linux: Tavi detects official macOS `MetaTrader 5.app`, CrossOver, Whisky, Bottles, and `~/.wine` prefixes automatically.
- MT5 local connection: in Tools > Options > Expert Advisors, enable Algo Trading and add `127.0.0.1` to allowed URLs (port `7410` stays local).
- Remote Windows PC or VPS: forward TCP port `7410` over SSH to connect Tavi to a remote MT5 terminal.
- Optional Linux packages: `libsecret-tools` (keyring storage), `libnotify-bin` (alerts), and `zenity` or `kdialog` (folder picker).

</details>

## Build from source

Prerequisites: Node.js 20+ (CI uses Node 24), npm, Rust stable, and OS WebView build tools (Visual Studio C++ Build Tools on Windows, Xcode Command Line Tools on macOS, or `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf` on Debian/Ubuntu).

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
