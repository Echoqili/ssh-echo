# Connection Library Specification — Delta

## Purpose

Extend the connection library UI on the home page to allow users to search, edit, tag, and manage master password for saved SSH connections.

## Requirements

### Requirement: Separate Saved Connections Section

The system SHALL display saved connections in a dedicated section on the home page, separate from active sessions.

#### Scenario: User views home page with saved connections

- GIVEN the user has unlocked the encrypted connection store
- WHEN the home page renders
- THEN a "Saved Connections" section SHALL list all saved connections
- AND an "Active Sessions" section SHALL list currently connected sessions

### Requirement: Search Saved Connections

The system SHALL allow users to search saved connections by name, host, or tag.

#### Scenario: User types in search box

- GIVEN the user is on the home page
- WHEN the user types into the saved connections search box
- THEN the list SHALL update in real-time to show only connections whose name, host, or any tag contains the query

### Requirement: Edit Saved Connection

The system SHALL allow users to edit any field of a saved connection.

#### Scenario: User edits connection

- GIVEN the user has selected a saved connection
- WHEN the user opens the edit dialog, changes fields, and saves
- THEN the connection SHALL be updated in the store
- AND the encrypted store SHALL be re-saved with the master password

### Requirement: Tags

The system SHALL allow users to add, remove, and view tags on saved connections.

#### Scenario: User edits tags

- GIVEN the user is editing a connection
- WHEN the user enters comma-separated tags and saves
- THEN the connection SHALL store the tags as an array
- AND tags SHALL be visible on the connection card

### Requirement: Change Master Password

The system SHALL allow users to change the master password used to encrypt the connection store.

#### Scenario: User changes master password

- GIVEN the user has unlocked the connection store
- WHEN the user provides the old password and a new password
- THEN the system SHALL decrypt the store with the old password
- AND re-encrypt and save it with the new password
- AND update any in-memory master password state
