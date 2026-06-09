# SSH Connection Specification

## Purpose

Manage SSH connections to remote servers, including configuration, authentication, and connection lifecycle.

## Requirements

### Requirement: Connection Establishment

The system SHALL establish SSH connections using one of three authentication methods.

#### Scenario: Password authentication

- GIVEN the user provides host, port, username, and password
- WHEN the user initiates a connection
- THEN the system SHALL authenticate via password
- AND return a unique session ID

#### Scenario: Public key authentication

- GIVEN the user provides host, port, username, and a path to a private key
- WHEN the user initiates a connection
- THEN the system SHALL load the private key
- AND authenticate using the key
- AND return a unique session ID

#### Scenario: SSH agent authentication

- GIVEN the user provides host, port, username, and selects agent auth
- WHEN the user initiates a connection
- THEN the system SHALL delegate authentication to the running SSH agent
- AND return a unique session ID

### Requirement: Connection Configuration Import

The system SHALL parse and import hosts from `~/.ssh/config`.

#### Scenario: Standard config import

- GIVEN the user has a valid `~/.ssh/config` file
- WHEN the user clicks "Import from SSH config"
- THEN the system SHALL parse all `Host` entries
- AND create Session records for each (status: disconnected)
- AND skip entries missing `HostName` or `User`

### Requirement: Session Disconnection

The system SHALL cleanly close SSH sessions on user request or app shutdown.

#### Scenario: Manual disconnect

- GIVEN an active session
- WHEN the user requests disconnection
- THEN the system SHALL close the underlying TCP connection
- AND remove the session from the session manager
- AND emit a `session-disconnected` event

#### Scenario: Connection lost detection

- GIVEN an active session
- WHEN the TCP connection drops unexpectedly
- THEN the system SHALL detect the disconnect
- AND mark the session as `error`
- AND emit a `session-error` event with the reason

### Requirement: Known Hosts Verification

The system SHALL verify remote host keys against a `known_hosts` file using TOFU (Trust On First Use) policy.

#### Scenario: First connection to a host

- GIVEN the host's key is not in `known_hosts`
- WHEN the user connects for the first time
- THEN the system SHALL prompt to add the key
- AND on accept, write the key to `known_hosts`

#### Scenario: Known host mismatch

- GIVEN the host's key differs from the entry in `known_hosts`
- WHEN the user attempts to connect
- THEN the system SHALL refuse the connection
- AND display a security warning with both key fingerprints
