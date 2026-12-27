# Contributing to Tavi

Tavi welcomes focused bug fixes, tests, data-provider improvements, scripting features, and documentation updates across its Tauri v2 / Rust engine and React / TypeScript frontend. For new features, UI overhauls, or bridge/MCP protocol changes, open an issue first to align on scope and architecture.

## AI-assisted contributions

AI-assisted contributions are welcome. Using coding agents or LLMs for research, implementation, refactoring, or test writing is completely fine, with one firm rule:

> [!IMPORTANT]
> Every pull request must have a **human owner** (the PR author by default) who understands and takes full responsibility for the entire diff, including all code, tests, math, edge cases, and behavioral claims.

Before requesting review on any AI-assisted change:

- Read the surrounding codebase and review your final diff line by line.
- Run the application locally (`npm run tauri:dev`) and exercise the real user flows you changed.
- Verify that every new dependency, API endpoint, or schema matches real upstream behavior rather than assumptions.
- Confirm that error handling, market-mode isolation, and security checks were not weakened or bypassed.
- Write the PR summary in your own words, explaining the problem, approach, tradeoffs, and verification.

Maintainers will not debug, untangle, or rewrite unverified generated code on a contributor's behalf.

## Local development setup

### Prerequisites

- **Node.js 20+** (CI runs Node.js 24) and npm
- **Rust stable** toolchain (`rustup`, `cargo`)
- **Platform WebView dependencies**:
  - **Windows**: Visual Studio C++ Build Tools (MSVC) and WebView2
  - **macOS**: Xcode Command Line Tools
  - **Linux (Debian/Ubuntu)**: `libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf`

### Clone and run

```bash
git clone https://github.com/ByteKen/tavi.git
cd tavi
npm ci
npm run tauri:dev
```

For fast frontend iteration without compiling the Rust shell, you can also run `npm run dev` (browser preview on `http://localhost:1420`), though native Tauri commands, credential storage, Market Data APIs, and the MT5 bridge require `npm run tauri:dev`.

### Verification lanes

Run the checks that match the layers you modified (CI runs all of these across Windows, macOS, and Linux):

| Area touched | Commands to run |
| :--- | :--- |
| Frontend TypeScript & UI (`terminal/src/`) | `npm run typecheck` · `npm test` · `npm run build` |
| Rust engine (`engine/src/`, `engine/tests/`) | `cargo test --manifest-path engine/Cargo.toml --locked` |
| Release & CI scripts (`.github/scripts/`) | `npm run test:scripts` · `node .github/scripts/verify-release-version.mjs` |
| MQL5 bridge (`bridge/TaviBridge.mq5`) | Recompile `bridge/TaviBridge.ex5` in MetaEditor and run Rust bridge tests |

> [!NOTE]
> Tauri's compile-time context macro expects `terminal/dist` to exist when running `cargo test` in a fresh clone. Run `npm run build` (or create an empty `terminal/dist` directory) before running `cargo test` for the first time.

## Repository layout and conventions

Tavi enforces clean layer separation so domain logic stays testable without UI frameworks, databases, or live broker connections.

| Directory | Responsibility & rules |
| :--- | :--- |
| `terminal/src/components/features/` | Feature-colocated React screens, views, modals, and cards (`kebab-case`, explicit named exports). Promote to `components/shared/` only when reused across 3+ features. |
| `terminal/src/lib/` | Pure client logic (chart math, backtest worker, clean-room scripting engine, live paper broker, drawing geometry, chat utilities, bridge clients). No React components. |
| `terminal/src/stores/` | Zustand state stores. Keep the store dependency graph cycle-free; compose multi-store reactive hooks under `terminal/src/hooks/` instead of importing sibling stores in cycles. |
| `engine/src/domain/` | Pure Rust domain types, protocol definitions, and routing rules with zero Tauri, HTTP, SQLite, or OS imports. |
| `engine/src/ports/` | Inward-owned Rust traits (`repository`, `secrets`, `supervisor`) implemented by outer adapters. |
| `engine/src/use_cases/` | Pure application logic (`market_context/`, `chat/`, `chart_plan/`, `backtest/`, `analytics/`, `replay/`). |
| `engine/src/adapters/` | Outer infrastructure grouped by subsystem (`agent/`, `data_api/`, `llm/`, `mcp/`, `mt5/`, `platform/`, `storage/`, `voice/`, `ws/`). |
| `engine/src/handlers/` | Thin Tauri `#[tauri::command]` entry points that validate inputs, delegate inward, and return sanitized `ApiError` payloads. |
| `tests/` & `engine/tests/` | All frontend Vitest suites live under `tests/terminal/` (never inside `terminal/src/`), script tests under `tests/scripts/`, Rust unit tests in `#[cfg(test)]` modules, and Rust integration tests under `engine/tests/`. |

### Code quality guidelines

- **Focused files**: Keep source files roughly 150 to 250 lines max. Split cohesive helpers or sub-views cleanly rather than growing monolithic files.
- **Direct, readable code**: Match surrounding conventions and avoid speculative wrappers, drive-by formatting edits, or broad file moves unrelated to your change.
- **Generated files**: Do not hand-edit generated Tauri capability schemas under `engine/gen/`.
- **Tauri lockstep**: Keep `@tauri-apps/api`, `@tauri-apps/cli`, and the Rust `tauri` crate aligned on matching minor/patch lines when upgrading dependencies.

## Common extension paths

- **Adding a Market Data API provider**:
  1. Register the provider variant, preset metadata, symbol normalization, and routing in `engine/src/domain/data_source/`.
  2. Implement the HTTP/stream adapter under `engine/src/adapters/data_api/` and wire dispatch/polling in `dispatch.rs`, `poller.rs`, and `handlers/data_source_handler.rs`.
  3. Update `terminal/src/lib/bridge/data-source-client.ts`, provider logo mapping, and Settings UI if needed.
  4. Add offline parser and routing coverage in `engine/tests/data_source_tests.rs`.
- **Adding or modifying an MCP tool**:
  1. Define the schema and handler under `engine/src/adapters/mcp/` and register it in `tools.rs`.
  2. Every tool must declare all four boolean MCP annotation hints (`readOnlyHint`, `destructiveHint: false`, `idempotentHint`, `openWorldHint`) and pass `every_mcp_and_web_tool_declares_all_four_boolean_annotation_hints`.
  3. Keep all MCP tools strictly non-executing (context inspection and visual staging only).
- **Extending the clean-room scripting engine**:
  1. Keep lexer, parser, runtime, indicator, and strategy logic modular under `terminal/src/lib/script/`.
  2. Add unit and backtest behavior tests under `tests/terminal/lib/script/` and `tests/terminal/lib/backtest/`.
  3. Implementations must remain clean-room local code compatible with Pine Script v5 syntax (never copy proprietary source or assets).

## Safety, privacy, and licensing invariants

Because Tavi handles brokerage connections, financial calculations, and user API keys, pull requests must preserve these guarantees:

- **Strict execution isolation**: Market Data APIs, Live Paper Trading, and Bar Replay must stay completely isolated from MetaTrader 5 accounts. Live ticks, balances, positions, pending orders, closed trade history, watchlists, and SQLite bar caches (`bars_warehouse.db`) must never mix across modes.
- **Fail-closed local servers**: The MT5 bridge (`127.0.0.1:7410`), local MCP server (`127.0.0.1:7420`), and WS context stream (`127.0.0.1:7421`) bind to loopback only, enforce strict `Host` and `Origin` allowlists, and never emit wildcard CORS headers (`Access-Control-Allow-Origin: *`).
- **Credential & repo hygiene**: API keys and MT5 passwords belong exclusively in the OS credential vault (never plain JSON config files). Never commit `.env`, `*.key`, `*.db`, real broker logins, or local `.agents/` files.
- **License boundaries**: Tavi is licensed under `GPL-3.0-only`, while `bridge/TaviBridge.mq5` is licensed separately under `Apache-2.0`. Keep `bridge/TaviBridge.ex5` compiled and synced with `BUNDLED_EA_VERSION` in `engine/src/domain/bridge_protocol.rs` whenever modifying the EA, and preserve trademark notices in `NOTICE`.

## Git workflow and submitting a PR

1. Fork the repository and keep your branch updated against `main`:

```bash
git remote add upstream https://github.com/ByteKen/tavi.git
git checkout main
git pull upstream main
git checkout -b fix/short-descriptive-name
```

2. Make small, logical commits and verify your changes locally.
3. Rebase onto the latest `main` before opening your PR:

```bash
git pull --rebase upstream main
```

4. Open a pull request against `main` using the PR template. Include screenshots or short screen recordings for UI changes, link any related issue, and explain how you tested the change in the running desktop app.

### Pre-PR checklist

- [ ] Built and verified the behavior locally in `npm run tauri:dev`
- [ ] Ran `npm run typecheck`, `npm test`, and `cargo test --manifest-path engine/Cargo.toml --locked` as applicable
- [ ] Kept the diff scoped to one task with files under ~250 lines and no unrelated churn
- [ ] Preserved MT5 / Paper / Replay isolation, non-executing MCP guardrails, and credential hygiene
- [ ] Confirmed no secrets, databases, `.agents/` files, or hand-edited `engine/gen/` files are staged
- [ ] Reviewed the full diff personally and wrote the PR description in my own words
