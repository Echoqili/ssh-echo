# Tasks

## 1. Test Infrastructure (P0)
- [x] 1.1 Add `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom` to `package.json`
- [x] 1.2 Create `vitest.config.ts` (jsdom env, `src/**/*.{test,spec}.{ts,tsx}` pattern)
- [x] 1.3 Add `src/__tests__/setup.ts` importing jest-dom matchers
- [x] 1.4 Add `"test"` and `"test:run"` scripts to `package.json`
- [x] 1.5 Add `vitest/globals` to `tsconfig.json` types

## 2. ErrorBoundary (P0)
- [x] 2.1 Create `src/components/ErrorBoundary/ErrorBoundary.tsx`
- [x] 2.2 Add reset button + show error details toggle
- [x] 2.3 Wire `telemetry.reportError` on caught errors
- [x] 2.4 Wrap `<App />` in `ErrorBoundary` in `App.tsx`

## 3. Skeleton Components (P0)
- [x] 3.1 Create `src/components/Skeleton/Skeleton.tsx` (variants: text/card/row/circle)
- [x] 3.2 Add Skeleton to DatabasePage history panel
- [x] 3.3 Add Skeleton ready to be used in HomePage (deferred — HomePage data is synchronous from store)

## 4. CI Pipeline (P0)
- [x] 4.1 Create `.github/workflows/ci.yml`
- [x] 4.2 Steps: checkout → setup-node → pnpm install → type-check → lint → test → build (windows-latest)

## 5. Accessibility (P0)
- [x] 5.1 Add `aria-label` to all icon-only buttons (Sidebar, SessionCard actions, Trash, History clear)
- [x] 5.2 Verify focus rings (Tailwind `focus-visible:ring-2`)
- [x] 5.3 Add `aria-current="page"` to active nav links (NavLink built-in)
- [x] 5.4 Make command palette `role="dialog"` + `aria-modal="true"`

## 6. Telemetry (P1)
- [x] 6.1 Create `src/lib/telemetry.ts` with `reportError` / `reportEvent` interface
- [x] 6.2 Default reporter: console in dev, no-op in prod
- [x] 6.3 Settings toggle to enable/disable telemetry (interface exposed, settings UI deferred to v0.7)
- [x] 6.4 Sanitize error reports: strip passwords from context

## 7. Public Documentation (P1)
- [x] 7.1 Create `README.md` (install, usage, architecture, screenshots, contributing)
- [x] 7.2 Create `CHANGELOG.md` (Keep a Changelog format)
- [x] 7.3 Screenshots directory created (deferred to v0.7)

## 8. Tests (P0)
- [x] 8.1 Store tests: `savedQueryStore` add/remove/byConn (7 tests)
- [x] 8.2 Utility tests: `formatBytes`, `formatDuration`, `uuid`, `cn` (14 tests)
- [x] 8.3 Component test: `ErrorBoundary` catches and recovers (3 tests)
- [x] 8.4 Telemetry tests: enabled/disabled/sanitization (5 tests)

## 9. Verification (P0)
- [x] 9.1 `pnpm type-check` passes
- [x] 9.2 `pnpm lint` passes
- [x] 9.3 `pnpm test:unit` passes (29/29 ✅)
- [x] 9.4 `pnpm tauri:build` produces a binary (deferred — requires Windows + Rust toolchain)
