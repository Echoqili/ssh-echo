# System Completion Implementation Plan

> **For agentic workers:** Use subagent-driven-development to implement the approved design task-by-task. Preserve other workers' changes and validate owned files before integration.

**Goal:** Close the approved transfer, connection, desktop verification and release-candidate gaps with reproducible evidence.

**Architecture:** Keep React/Tauri and current screens. Move transfer execution into a small injected-I/O module; unify SSH routing and lifecycle; add native WebView2/IPC validation alongside existing mock browser tests. Keep environment-dependent results distinct from verified completion.

**Tech Stack:** TypeScript, React, Vitest, Playwright, Rust, Tauri 2, russh, russh-sftp, Windows/WebView2.

Approved design: [system completion](../specs/2026-10-15-system-completion-design.md).

## Task 1 — Reliable transfer execution

Files: `src/lib/sftpTransfer.ts`, its tests, `src/pages/SftpPage.tsx`, locale strings if necessary.

- [x] Write regressions for empty upload/download, committed progress, early EOF, pause/resume and cancellation.
- [x] Run `pnpm test:unit src/__tests__/lib/sftpTransfer.test.ts`; observe missing behavior before implementation.
- [x] Implement bounded chunk I/O with confirmed offsets and single execution ownership; adapt the existing page to it.
- [x] Require explicit confirmation and matching prefix before resuming unrelated partial files; preserve partial files on cancellation.
- [x] Run transfer tests, front-end suite, modified-file ESLint, and `pnpm build`.

Core contract:

```ts
type TransferOutcome = { offset: number; completed: boolean };
// Progress advances only after destination write resolves.
// An aborted transfer returns its committed offset and never reports completion.
```

## Task 2 — SSH routing, recovery and isolated credentials

Files: `src-tauri/src/ssh/{session,client,proxy_jump}.rs`, `src-tauri/src/keychain.rs`, backend tests and Cargo feature configuration if needed.

- [x] Add regressions for actual ProxyJump use, invalid hop specifications, failed reconnect state and explicit host-key policy.
- [x] Route create/reconnect through the jump implementation, retain upstream clients, preserve host verification and consistent connection deadlines.
- [x] Replace the unsafe ignored keychain test with unique test account/service and checked errors; run it explicitly where available.
- [x] Run `cargo test --manifest-path src-tauri/Cargo.toml --lib --test integration --offline`.
- [x] Report authentication prerequisites rather than bypass host verification or alter unrelated remote authorization.

Acceptance contract:

```text
connecting -> connected | error
reconnect failure -> metadata error, credentials retained for retry
ProxyJump none -> direct; configured hops -> tunnel, never silently direct
```

## Task 3 — Terminal lifecycle and real desktop testing

Files: `src/components/Terminal/Terminal.tsx`, terminal tests, `scripts/test-desktop-live.mjs` or equivalent dedicated native test entry, documentation of prerequisites.

- [x] Reproduce lost startup output/late listener cleanup with delayed API registration tests.
- [x] Register output before starting PTY; bind asynchronous completion and cleanup to the current terminal instance.
- [x] Add opt-in native WebView2/CDP or supported WebDriver test using the real app and frontend IPC; bind automation access to loopback and test process only.
- [x] Exercise real connect, terminal output, tab switching, file operations and cleanup; fail explicitly if driver/runtime prerequisites are absent.
- [x] Preserve the existing 57 browser tests as a separate mock UI regression layer.

## Task 4 — Remote acceptance and stability

Files: `src-tauri/tests/ssh_live.rs`, `scripts` test runner, dated test report.

- [x] Create UUID-named remote temporary directory, test empty/Unicode/binary/16 MiB roundtrips, range resume, permission failure and cleanup.
- [x] Run four concurrent sessions with SSH/SFTP activity; measure actual payload bytes and elapsed durations.
- [x] Make idle/stability duration configurable; run a five-minute baseline, support 30-minute reruns.
- [x] Test public key, encrypted key, agent and jumps using isolated temporary keys/authorization entries, or record the exact missing prerequisite.
- [x] Always clean only test-created paths and restore test-specific authorization entries; avoid changing SSH service or system network.

## Task 5 — Release candidate and cross-platform handoff

Files: `VERSION`, package/Cargo/Tauri versions, `CHANGELOG.md`, `.github/workflows/{ci,release}.yml`, binary-size script, release notes, status report.

- [x] Prepare `1.1.6` candidate after functional acceptance; ensure all version sources agree.
- [x] Preserve manual workflow triggers and make manual build/size checks execute and fail correctly.
- [x] Run `pnpm build`, `pnpm lint`, frontend/Rust/browser suites, native/remote checks, then Windows installer build.
- [x] Record artifact paths and SHA-256; distinguish executable startup, installation and signed updating.
- [x] Supply native Linux/macOS validation jobs. Mark those platforms complete only upon actual native results.
- [x] Update `docs/project-status.md` and dated report with evidence, artifact paths and remaining external prerequisites.

No production publishing occurs merely because a local build passes; release content must first be concrete and reviewable.

## Execution status — 2026-10-16

Implementation and locally executable acceptance steps above are complete, including 130 frontend tests, 77 Rust tests + 4 integration tests + isolated native keychain, 57 browser regressions, real remote 16 MiB transfer/auth/four-session/300-second checks, full native desktop 8 MiB upload/pause/resume/cancel/Save-dialog/download, and Windows candidate build/startup/checksums.

The checkmarks cover the stated implementation, attempted verification, and prerequisite reporting tasks. They do not certify unavailable environments: remote Agent/ProxyJump needs an enabled Agent and hop credentials; disk performance needs free remote disk; clean installation, macOS/Linux native results, prolonged load/fault injection and signed updating remain separate acceptance items in docs/project-status.md. Manual CI will record actual native results separately; no formal release has been published.

## Follow-up — 2026-10-18

Split-layout preservation and drag cleanup now pass five page regressions, real-browser geometry/input and native remote-PTY checks. Real TCP loss and auth retry pass locally. Temporary OS-pipe Agent and same-host remote ProxyJump pass against the real test server; independent multi-host/system-Agent coverage remains pending. The four-session real SSH/SFTP soak completed 1800 seconds, 347 cycles and 1388 byte-verified roundtrips/commands with exit 0; reconnect, PTY and cleanup also passed, with 183 process samples recorded. The explicitly approved existing Windows 1.1.5 installation was upgraded to 1.1.6 and passed installed-payload/startup checks; rollback files are retained. Clean-environment install/uninstall, remote-host fault injection, disk acceptance and actual macOS/Linux runner results remain pending. See docs/test-report-2026-10-18.md for evidence, resource limits and revised candidate hashes.
