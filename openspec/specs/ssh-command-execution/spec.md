# SSH Command Execution Specification

## Purpose

Execute commands and run interactive shells on remote SSH servers, with history and autocompletion support.

## Requirements

### Requirement: PTY Shell

The system SHALL provide a fully interactive PTY-backed terminal per session.

#### Scenario: Open a shell

- GIVEN an active SSH session
- WHEN the user navigates to the terminal page
- THEN the system SHALL allocate a PTY on the remote
- AND forward terminal I/O between xterm.js and the remote shell
- AND respect the user's locale (LANG) and terminal size

#### Scenario: Resize terminal

- GIVEN an open shell
- WHEN the user resizes the terminal window
- THEN the system SHALL send a `window-change` request to the remote
- AND the remote process group SHALL adjust accordingly

### Requirement: Command History

The system SHALL persist command history per session.

#### Scenario: Record executed commands

- GIVEN a user types a command and presses Enter
- WHEN the shell sends the command to the remote
- THEN the system SHALL append the command to the local history
- AND the history SHALL be deduplicated by command text
- AND frequency counter SHALL be incremented for repeated commands

#### Scenario: History palette

- GIVEN the user presses the configured key (default: Tab)
- WHEN the command palette is open
- THEN the system SHALL show matching history entries
- AND sort by frequency (desc) then recency (desc)

### Requirement: Autocomplete

The system SHALL provide command and file path completion sourced from the remote shell.

#### Scenario: File path completion

- GIVEN the user types a partial path starting with `/` or `~/`
- WHEN the palette is triggered
- THEN the system SHALL query the remote for matching entries
- AND display them in the palette

### Requirement: Background Tasks

The system SHALL support running long-lived commands without blocking the shell.

#### Scenario: Detached command

- GIVEN a long-running command (e.g., `npm run dev`)
- WHEN the user explicitly starts it in background mode
- THEN the system SHALL spawn the process with `nohup` or `setsid`
- AND return a task ID
- AND the main shell SHALL remain interactive
