# Settings User Guide Implementation Plan

> Execute the approved design in this session, preserving existing settings behavior.

**Goal:** Add an offline, bilingual user guide to the settings sidebar.

**Architecture:** A focused `UserGuide` component renders native details/summary sections and a shortcut table from existing locale resources. SettingsPage selects it alongside current sections; no new route, dependency or backend command is needed.

**Tech Stack:** React, TypeScript, react-i18next, Tailwind, Vitest, Playwright.

Approved design: [settings guide](../specs/2026-10-18-settings-user-guide-design.md).

## 1. Settings regression first

- [x] Create `src/__tests__/components/SettingsPage.test.tsx` with real locale resources and I18nextProvider/MemoryRouter. Assert the new sidebar entry opens the guide, appearance remains accessible, language changes update an open guide, and troubleshooting expands.
- [x] Run `pnpm test:unit src/__tests__/components/SettingsPage.test.tsx`; confirm missing guide entry causes failures before implementation.

## 2. Implement the approved guide

- [x] Add `src/components/Settings/UserGuide.tsx`: localized heading, description, six native collapsible chapters with quick start initially open, concise feature instructions and a semantic keyboard shortcut table.
- [x] Modify `src/pages/SettingsPage.tsx`: include `guide` in section selection, add a book icon sidebar entry before About, render UserGuide, and expose selected navigation with aria-current.
- [x] Add matching `settings.userGuide` and `userGuide` resources to `src/i18n/locales/zh-CN.json` and `en-US.json`. Follow actual UI: TOFU records, input-focus shortcut exclusions, partial-file preservation, manual candidate updates and Agent prerequisites.
- [x] Re-run the focused component tests, then the full frontend suite, ESLint and `pnpm build`.

## 3. Browser acceptance

- [x] Add `e2e/settings-guide.spec.ts`: open guide after taking the browser offline, use keyboard to expand a chapter, inspect quick-start/transfer guidance, and switch app language through settings. Existing Tauri mocks cover app startup only.
- [x] Run `pnpm exec playwright test e2e/settings-guide.spec.ts`, then full browser regression after focused checks pass; save guide screenshot for visual inspection.

## 4. Delivery and records

- [x] Review the component and localization, update CHANGELOG and `docs/project-status.md` with the feature and actual checks.
- [x] Build the Windows candidate and apply the previously authorized existing-install update; verify installed payload and startup, recording fresh checksums and preserving rollback files.
- [x] Commit and push verified changes to the authorized main branch, confirm a clean workspace, report the settings entry and remaining validation boundaries.

## Execution evidence — 2026-10-18

Frontend **138/138**, browser **60/60**, ESLint and TypeScript/Vite production build pass. The three new component tests first failed because the guide entry was absent. Guide locale keys match in both languages. The browser checks take the context offline after loading Settings, exercise Enter/Space expansion and shortcut-table visibility, switch languages and confirm the English log-directory label matches the guide. Chinese and English screenshots in local `test-results/settings-user-guide-{zh,en}.png` were visually checked.

Review corrections: explain that mismatched partial files must be reviewed/backed up/moved before selecting a new transfer; localize the existing log heading/help/button to match the English guide. Temporary test-query type/capitalization mistakes and concurrent dev-server/output-directory interference were corrected before the final successful checks.

`scripts/test-settings-guide-desktop.ps1` uses Windows UI Automation against only its spawned app window, with a temporary WebView2 profile. Before updating, it reached Settings and failed specifically on the missing guide entry in the old installed candidate. After updating, the same real desktop path passed with the guide heading, offline label and quick-start section visible. This check does not require a test SSH server or mock IPC. Native acceptance used the Chinese UI; bilingual and keyboard expansion checks used Chromium.

## Windows candidate and native acceptance

Feature commit: `6f3b2fe`. The updated **1.1.6 unsigned candidate** was built successfully and installed to the previously authorized `E:\download\SSH ECHO`; installer exit 0, registry version/path correct. `check-installed-binary.mjs` confirms every byte matches the built payload apart from the documented three-byte NSIS marker. The native UI Automation check exits 0 and reports `Passed=true`, heading `SSH ECHO 使用指南` and offline label `离线可读`. Only the test process tree and its temporary profile are cleaned afterwards.

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| `src-tauri/target/x86_64-pc-windows-msvc/release/ssh-echo.exe` | 13,218,304 | `B81D6DD601683EC4BF1F239BBAAE0E4A89B8FBCE8E9740FBB2F29DDFCAC8101F` |
| `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/SSH ECHO_1.1.6_x64-setup.exe` | 5,036,809 | `8DC9CCDD5138CDBAEAF7E62C8E355FE268967C92149115F7EB9CAA8C54A9369F` |
| Installed `E:\download\SSH ECHO\ssh-echo.exe` | 13,218,304 | `AD3E75BB775E5A956228BD5F55F8A523A8D5C51FAD22C4606C37466319899CE2` |

Native result: local `.dbg/settings-guide-native-2026-10-18.jsonl`. Pre-update exe/uninstaller/registry metadata were backed up and their hashes verified in `.dbg/installed-1.1.6-before-guide-149af1e4-786c-4ae6-bf1a-8f2899927db4/`; prior rollback backups remain available. This table is the latest local build evidence; prior reports retain checksums for historical builds with the same filenames.

No Rust backend behavior changed in this feature, so Rust SSH business suites were not repeated; the native application was rebuilt and the installed UI was tested directly. Existing cross-platform CI, independent machines, clean Windows install/uninstall and signing prerequisites remain separate pending items in `docs/project-status.md`.
