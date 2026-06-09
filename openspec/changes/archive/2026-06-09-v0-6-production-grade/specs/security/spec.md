# Delta: CI Pipeline

## ADDED Requirements

### Requirement: Continuous Integration

The system SHALL run automated checks on every push and pull request.

#### Scenario: CI workflow

- GIVEN a push to any branch
- WHEN GitHub Actions triggers
- THEN the following steps SHALL run in order:
  1. `pnpm install --frozen-lockfile`
  2. `pnpm type-check`
  3. `pnpm lint`
  4. `pnpm test:run`
  5. `pnpm tauri:build` (on `windows-latest`)
- AND any failure SHALL mark the run red
- AND a green check SHALL be required before merge

#### Scenario: Caching

- GIVEN a CI run
- WHEN pnpm dependencies are needed
- THEN the cache SHALL restore from `~/.local/share/pnpm/store` keyed by `pnpm-lock.yaml` hash
- AND `~/.cargo` SHALL be cached between runs

#### Scenario: PR status

- GIVEN a pull request
- WHEN CI completes
- THEN a status check SHALL be reported
- AND branch protection (if configured) SHALL block merge on failure
