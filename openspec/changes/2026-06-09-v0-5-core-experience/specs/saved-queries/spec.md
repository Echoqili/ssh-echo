# Delta: SQL Saved Queries

## ADDED Requirements

### Requirement: SQL Saved Queries

The system SHALL allow users to save and quickly recall frequently used SQL queries.

#### Scenario: Save current query

- GIVEN the user has typed non-empty SQL in the editor
- WHEN the user clicks "Save" and provides a name
- THEN the query SHALL be persisted to localStorage
- AND the default name SHALL be the first 40 characters of the first non-empty line
- AND the entry SHALL include `connId` if a connection is active

#### Scenario: Save with empty SQL

- GIVEN the editor is empty
- WHEN the user clicks "Save"
- THEN the system SHALL show an error toast: "SQL cannot be empty"
- AND no entry SHALL be created

#### Scenario: Recall a saved query

- GIVEN the saved-queries panel is open
- WHEN the user clicks a saved entry
- THEN the SQL SHALL be loaded into the editor
- AND `lastUsedAt` SHALL be updated to the current timestamp

#### Scenario: Filter by connection

- GIVEN the saved-queries panel is open
- WHEN a connection is active
- THEN the system SHALL show connection-scoped queries first
- AND global queries (no `connId`) appended at the bottom

#### Scenario: Delete a saved query

- GIVEN a saved query entry in the panel
- WHEN the user clicks the delete button and confirms
- THEN the entry SHALL be removed from localStorage
- AND the panel SHALL refresh

### Requirement: Persistence Cap

The system SHALL cap the number of saved queries at 200 entries.

#### Scenario: Cap enforcement

- GIVEN the localStorage already holds 200 saved queries
- WHEN the user adds a 201st
- THEN the system SHALL drop the oldest entry (FIFO)
- AND the new entry SHALL be persisted
