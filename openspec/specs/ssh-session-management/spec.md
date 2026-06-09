# SSH Session Management Specification

## Purpose

Track and manage the lifecycle of multiple concurrent SSH sessions.

## Requirements

### Requirement: Session Registry

The system SHALL maintain a registry of all known sessions, both active and disconnected.

#### Scenario: List sessions

- GIVEN sessions exist in the registry
- WHEN the user opens the home page
- THEN the system SHALL display the 6 most recently used sessions
- AND sort by `lastActiveAt` descending

### Requirement: Session Metadata

The system SHALL persist session metadata across app restarts.

#### Scenario: Persist session info

- GIVEN the user creates a new session
- WHEN the session is registered
- THEN the system SHALL save `{id, name, host, port, username, authMethod, createdAt, lastActiveAt}` to local storage

#### Scenario: Reload after restart

- GIVEN the app starts
- WHEN the home page loads
- THEN the system SHALL restore the session list from local storage
- AND mark all as `disconnected` until reconnected

### Requirement: Multiple Concurrent Sessions

The system SHALL support multiple active sessions simultaneously.

#### Scenario: Connect to two servers

- GIVEN the user connects to server A
- WHEN the user opens a new tab and connects to server B
- THEN both sessions SHALL remain active
- AND switching tabs SHALL not affect the other

### Requirement: Session Keepalive

The system SHALL send periodic keepalive packets to detect dead connections.

#### Scenario: Keepalive interval

- GIVEN an active session
- WHEN 30 seconds pass without user input
- THEN the system SHALL send an SSH keepalive
- AND if 3 consecutive keepalives fail
- THEN the system SHALL mark the session as `error`

### Requirement: Session Cleanup

The system SHALL release resources when a session ends.

#### Scenario: Cleanup on disconnect

- GIVEN a session is disconnecting
- WHEN the close handshake completes
- THEN the system SHALL release the channel and socket
- AND remove the session from the active map
- AND clear any associated PTY buffers
