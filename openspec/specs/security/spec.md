# Security Specification

## Purpose

Ensure that sensitive data, credentials, and host keys are handled securely throughout the application.

## Requirements

### Requirement: Password Handling

The system SHALL NOT persist passwords in plaintext.

#### Scenario: In-memory only

- GIVEN a user enters a password to connect
- WHEN the connection succeeds
- THEN the password SHALL be held in memory only
- AND SHALL NOT be written to disk, local storage, or logs

#### Scenario: Password field masking

- GIVEN a password input field
- WHEN the user types
- THEN the characters SHALL be masked
- AND the user MAY toggle visibility via an eye icon

### Requirement: Known Hosts File

The system SHALL maintain a `known_hosts` file with TOFU semantics.

#### Scenario: First connection accepts key

- GIVEN a new host
- WHEN the user accepts the host key prompt
- THEN the system SHALL write the key to `~/.ssh/ssh-echo-known-hosts`
- AND subsequent connections to the same host SHALL be auto-accepted

#### Scenario: Host key change

- GIVEN the host key changes (potential MITM)
- WHEN the user attempts to connect
- THEN the system SHALL refuse and show a security warning

### Requirement: Audit Logging

The system SHALL optionally log sensitive operations to a local file.

#### Scenario: Enable audit log

- GIVEN the user enables "Audit log" in settings
- WHEN a command is executed on a remote
- THEN the system SHALL append `{timestamp, host, command}` to `~/.ssh/ssh-echo-audit.log`

### Requirement: Tauri Command Isolation

The system SHALL expose only the minimum set of Tauri commands required by the UI, and they SHALL validate inputs.

#### Scenario: Untrusted input rejected

- GIVEN a malformed JSON payload sent to a Tauri command
- WHEN the input fails deserialization
- THEN the system SHALL return an error to the frontend
- AND the underlying Rust function SHALL NOT execute
