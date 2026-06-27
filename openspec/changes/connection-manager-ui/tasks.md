# Tasks

## 1. Store Enhancements
- [x] 1.1 Add `search(query: string)` method to `useConnectionStore`
- [x] 1.2 Add `changeMasterPassword(oldPassword, newPassword)` method to `useConnectionStore`

## 2. HomePage Refactoring
- [x] 2.1 Split UI into "Saved Connections" and "Active Sessions" sections
- [x] 2.2 Add search input for saved connections
- [x] 2.3 Update `SessionCard` to show tags and edit button
- [x] 2.4 Add "Change Master Password" button in saved connections header

## 3. Edit Dialog
- [x] 3.1 Reuse connection dialog for editing
- [x] 3.2 Pre-fill form when editing existing connection
- [x] 3.3 Add tags input (comma separated) in dialog
- [x] 3.4 Save updated connection via `connectionStore.update` and `save`

## 4. Master Password Change Dialog
- [x] 4.1 Create change-password dialog
- [x] 4.2 Verify old password by attempting `load`
- [x] 4.3 Re-encrypt store with new password via `save`

## 5. i18n
- [x] 5.1 Add zh-CN keys for new labels
- [x] 5.2 Add en-US keys for new labels

## 6. Verification
- [x] 6.1 `pnpm type-check` passes
- [x] 6.2 `pnpm lint` passes
- [x] 6.3 `cd src-tauri && cargo test` passes
- [x] 6.4 `pnpm test:unit` passes
- [x] 6.5 `pnpm test:e2e` passes
