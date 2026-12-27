## Summary

<!-- Explain in your own words what problem this solves and what changed. -->

## Motivation & Approach

<!-- Link any related issue (`Closes #123`) and note why this approach was chosen or any tradeoffs. -->

## Verification

<!-- Describe how you tested this locally (app flow, commands run, screenshots for UI changes). -->

- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `cargo test --manifest-path engine/Cargo.toml --locked`

## Checklist

- [ ] Focused on one task with no unrelated formatting or file churn
- [ ] Follows existing architecture boundaries and ~250-line file guideline
- [ ] No secrets, `.env`, `*.db`, or live broker credentials committed
- [ ] Preserves MCP read-only isolation and MT5 / Paper / Replay separation
