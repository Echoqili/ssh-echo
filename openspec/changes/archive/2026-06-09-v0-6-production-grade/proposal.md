# v0.6 Production Grade

## Why

v0.5 shipped features, but the codebase is not yet **production-grade** by industry standards:

- **No automated tests** — refactors risk regressions; zero safety net
- **No CI pipeline** — every push is a leap of faith
- **No error boundaries** — a single React render error blanks the entire window
- **No loading/empty states** — users see a blank screen during async operations
- **No accessibility** — keyboard users and screen reader users are excluded
- **No observability** — when something goes wrong, we have no breadcrumbs
- **No public docs** — the project is opaque to newcomers

Without these, the app cannot credibly be called a "v1.0 candidate".

## What Changes

- **A. Global ErrorBoundary** — catches uncaught render errors, shows recovery UI, reports to monitoring
- **B. Skeleton loading states** — animated placeholders during async loads (sessions, history, command palette)
- **C. Test framework** — Vitest + Testing Library + jsdom, with tests for stores, utilities, and key components
- **D. CI pipeline** — GitHub Actions: type-check → lint → test → tauri:build (cross-platform matrix)
- **E. Accessibility** — keyboard nav, `aria-label` on icon buttons, visible focus rings, color-contrast ≥ 4.5:1
- **F. Error monitoring** — pluggable reporter interface (`telemetry.reportError`) with a console-only default; Sentry-ready
- **G. Public docs** — `README.md` (install, use, architecture, screenshots) + `CHANGELOG.md` (Keep a Changelog format)

## Capabilities Affected

- **`ui-product`** — ErrorBoundary, Skeleton, a11y
- **`persistence`** — telemetry settings in localStorage
- **`security`** — error reporting sanitization (no passwords in reports)

No new capabilities. All extensions to existing domains.

## Impact

- **New files**:
  - `src/components/ErrorBoundary/ErrorBoundary.tsx`
  - `src/components/Skeleton/Skeleton.tsx` + variants
  - `src/lib/telemetry.ts` (reporter interface + console default)
  - `src/__tests__/setup.ts`, `src/__tests__/stores/*.test.ts`, `src/__tests__/lib/*.test.ts`
  - `vitest.config.ts`
  - `.github/workflows/ci.yml`
  - `README.md`, `CHANGELOG.md`
- **Modified files**:
  - `package.json` — add `vitest`, `@testing-library/react`, `jsdom`
  - `src/App.tsx` — wrap in `ErrorBoundary`
  - `src/pages/HomePage.tsx`, `DatabasePage.tsx` — add `Skeleton` for loading
  - `src/components/Layout/Sidebar.tsx` — add `aria-label`
  - `tsconfig.json` — add `"types": ["vitest/globals"]`
- **Dependencies**: vitest 2, @testing-library/react 16, @testing-library/jest-dom, jsdom
- **Migration**: None. Default reporter is no-op
