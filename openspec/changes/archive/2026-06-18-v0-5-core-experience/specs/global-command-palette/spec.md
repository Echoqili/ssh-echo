# Delta: Global Command Palette

## ADDED Requirements

### Requirement: Global Command Palette

The system SHALL provide a `Cmd/Ctrl+K` command palette accessible from any page.

#### Scenario: Open palette

- GIVEN the user presses `Cmd+K` (macOS) or `Ctrl+K` (Windows/Linux)
- WHEN no input element is focused
- THEN the system SHALL open the palette overlay
- AND focus the search input
- AND display a list of all candidate items

#### Scenario: Close palette

- GIVEN the palette is open
- WHEN the user presses `Esc` or `Cmd+K` again
- THEN the system SHALL close the overlay
- AND restore focus to the previous element

#### Scenario: Search and navigate

- GIVEN the palette is open
- WHEN the user types a query
- THEN the system SHALL filter items by case-insensitive substring match on `label` and `sub`
- AND re-rank items: navigation, sessions, history

#### Scenario: Keyboard selection

- GIVEN the palette is open
- WHEN the user presses `ArrowDown` / `ArrowUp`
- THEN the highlighted index SHALL move
- AND pressing `Enter` SHALL trigger the highlighted item's action

#### Scenario: Result type indicators

- GIVEN items in the palette
- THEN each item SHALL display a small badge indicating its kind
- AND kinds SHALL be one of: `nav`, `session`, `history`, `action`

### Requirement: Status Bar Shortcut Hint

The system SHALL display a `Cmd/Ctrl+K` hint chip in the status bar.

#### Scenario: Display platform-aware chip

- GIVEN the user is on macOS
- WHEN the status bar renders
- THEN the chip SHALL display `⌘K`
- AND on Windows / Linux SHALL display `Ctrl K`
- AND the chip SHALL be clickable to open the palette
