# Delta: Connection Loss Resilience

## ADDED Requirements

### Requirement: Connection Loss Detection

The system SHALL detect when a database connection has been lost and prompt the user to reconnect.

#### Scenario: Detect loss on error

- GIVEN an active database connection
- WHEN any operation (list databases, describe table, run query) returns an error
- AND the error message matches known patterns (`"connection"`, `"broken pipe"`, `"session not found"`, `"MySQL server has gone away"`)
- THEN the system SHALL classify the error as a connection loss
- AND the connection SHALL be removed from the pool

#### Scenario: User notification

- GIVEN a connection loss is detected
- WHEN the operation that triggered the error returns
- THEN the system SHALL display a toast: "Connection lost. Please reconnect."
- AND no automatic reconnection SHALL be attempted

#### Scenario: Reconnection flow

- GIVEN the user sees the connection-lost toast
- WHEN the user clicks "Connect" in the connection dialog
- THEN a new connection SHALL be opened
- AND the UI state SHALL be cleared (no stale tree, no stale results)
