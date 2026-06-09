# UI & Product Specification

## Purpose

Define cross-cutting UI patterns and product-level behaviors that span multiple pages.

## Requirements

### Requirement: Global Command Palette

The system SHALL provide a `Cmd/Ctrl+K` command palette accessible from any page.

#### Scenario: Open palette

- GIVEN the user presses `Cmd+K` (macOS) or `Ctrl+K` (Windows/Linux)
- WHEN no input element is focused
- THEN the system SHALL open the palette overlay
- AND focus the search input

#### Scenario: Navigate to page

- GIVEN the palette is open
- WHEN the user types "terminal" and presses Enter
- THEN the system SHALL navigate to `/terminal`
- AND close the palette

#### Scenario: Search sessions

- GIVEN the palette is open
- WHEN the user types a host name fragment
- THEN the system SHALL filter matching sessions
- AND Enter SHALL navigate to `/terminal/<sessionId>`

### Requirement: Session Card Actions

The system SHALL expose a one-click entry to all four primary functions per saved session.

#### Scenario: Card action buttons

- GIVEN a session card on the home page
- WHEN the user hovers
- THEN four buttons SHALL appear: Terminal, SFTP, Database, Docker
- AND clicking each navigates to the corresponding page

### Requirement: SQL Saved Queries

The system SHALL allow users to save and quickly recall frequently used SQL queries.

#### Scenario: Save current query

- GIVEN the user has typed SQL in the editor
- WHEN the user clicks "Save" and provides a name
- THEN the query SHALL be persisted to local storage
- AND the default name SHALL be the first 40 chars of the first line

#### Scenario: Recall a saved query

- GIVEN the saved-queries panel is open
- WHEN the user clicks a saved entry
- THEN the SQL SHALL be loaded into the editor
- AND `lastUsedAt` SHALL be updated

### Requirement: Result Export

The system SHALL allow exporting query results to CSV or JSON.

#### Scenario: Export to CSV

- GIVEN query results are displayed
- WHEN the user clicks "Export CSV"
- THEN the system SHALL open a save-file dialog
- AND write the result with proper CSV escaping

#### Scenario: Export to JSON

- GIVEN query results are displayed
- WHEN the user clicks "Export JSON"
- THEN the system SHALL write a JSON array of objects (column name → value)

### Requirement: Keyboard Shortcuts

The system SHALL provide keyboard shortcuts for common actions.

#### Scenario: Execute SQL

- GIVEN the SQL editor is focused
- WHEN the user presses `Cmd/Ctrl+Enter`
- THEN the query SHALL execute

#### Scenario: Toggle panels

- GIVEN any page
- WHEN the user presses `Cmd/Ctrl+B`
- THEN the sidebar SHALL collapse/expand
