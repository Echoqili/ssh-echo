# v0.6 Production Grade — Design

## Context

v0.5 delivered features but no engineering infrastructure. v0.6 closes the gap with **7 focused, low-risk additions**. No new user-facing features — this is purely an investment in robustness.

## Goals

- ≥ 30% unit test coverage on stores and utility code
- CI runs in ≤ 5 minutes
- Zero unhandled errors escape to the user as a blank screen
- All interactive elements reachable via keyboard
- Production errors are observable (locally at minimum)

## Non-Goals

- Migrating to TypeScript strict everywhere (already enabled)
- Full E2E with Playwright (deferred to v0.7)
- i18n completion (zh-CN already complete, en-US is best-effort)
- Storybook (deferred)
- Sentry SDK integration (only the interface is added; Sentry wiring is configuration)

## Decisions

### Decision 1: Vitest over Jest

- **Why**: Native ESM, 5× faster, Vite ecosystem alignment
- **Trade-off**: Slightly less mature than Jest for edge cases
- **Mitigation**: `@testing-library/jest-dom` for matchers

### Decision 2: ErrorBoundary only catches render errors, not async

- **Why**: React 19 ErrorBoundary API is sync-only
- **Mitigation**: Existing try/catch + toast pattern handles async

### Decision 3: Telemetry is opt-in and local-only by default

- **Why**: Zero Telemetry is a marketing promise
- **Default**: Console reporter (debug builds only)
- **Future**: Pluggable Sentry adapter

### Decision 4: Skeleton via CSS animation, no library

- **Why**: Avoid `react-loading-skeleton` dependency for 30 lines of CSS
- **Approach**: Tailwind `animate-pulse` + gray rect

### Decision 5: CI runs on `windows-latest` only

- **Why**: Tauri is the bottleneck; cross-platform matrix adds 30 min CI
- **Future**: Add `macos-latest` + `ubuntu-latest` matrix when release pipeline needs it

## Component Sketches

```
<ErrorBoundary fallback={...} onError={...}>
  <App />
</ErrorBoundary>

<Skeleton variant="text|card|table-row" />

telemetry.reportError(err, context)
  → console.error in dev
  → no-op in prod
  → future: Sentry.captureException
```

## Test Strategy

| Layer | Framework | Coverage Goal |
|-------|-----------|---------------|
| Stores (Zustand) | vitest | 80% |
| Utilities (csvEscape, uuid, formatXxx) | vitest | 90% |
| Components (SessionCard, ErrorBoundary) | vitest + Testing Library | 50% |
| Pages | smoke tests only | 20% |
| E2E (Playwright) | deferred | — |

## Risks

- **R1**: Vitest + react-router conflicts in jsdom. **Mitigation**: Use `MemoryRouter` in tests
- **R2**: CI cost. **Mitigation**: Cache `pnpm` + `cargo` between runs
- **R3**: Sentry SDK adds ~80 KB. **Mitigation**: Interface only, no SDK

## Rollout

Single PR. Behind the scenes — no flag required.
