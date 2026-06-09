# SFTP File Transfer Specification

## Purpose

Browse, upload, download, and edit files on remote servers via SFTP.

## Requirements

### Requirement: Directory Browsing

The system SHALL allow users to navigate the remote filesystem.

#### Scenario: List directory

- GIVEN an active SSH session
- WHEN the user opens SFTP and selects a path
- THEN the system SHALL list all entries (files and directories) at that path
- AND display `name`, `size`, `modified time`, `permissions` for each
- AND sort directories first, then alphabetically

#### Scenario: Breadcrumb navigation

- GIVEN the user is at `/var/log/nginx/`
- WHEN the user clicks the `var` segment in the breadcrumb
- THEN the system SHALL navigate to `/var/log/`
- AND refresh the file list

### Requirement: File Operations

The system SHALL support create, read, update, and delete for files and directories.

#### Scenario: Create directory

- GIVEN the user is in a remote directory
- WHEN the user clicks "New folder" and enters a name
- THEN the system SHALL call `sftp.mkdir` on the remote
- AND the new folder SHALL appear in the refreshed list

#### Scenario: Delete file or directory

- GIVEN the user selects a file or directory
- WHEN the user clicks "Delete" and confirms
- THEN the system SHALL call `sftp.remove` (or `sftp.rmdir` for directories)
- AND refresh the list

#### Scenario: Permission denied

- GIVEN the user attempts a write operation on a read-only path
- WHEN the SFTP call returns an error
- THEN the system SHALL display a toast with the error message
- AND the file list SHALL remain unchanged

### Requirement: File Read and Write

The system SHALL support reading file contents into the editor and writing changes back.

#### Scenario: Read a text file

- GIVEN the user double-clicks a text file
- WHEN the read completes
- THEN the system SHALL open the file in the Monaco editor
- AND show a "modified" badge if the file size exceeds 1 MB

#### Scenario: Save edits

- GIVEN an open file in the editor
- WHEN the user saves (Ctrl+S)
- THEN the system SHALL write the buffer back via `sftp.write_file`
- AND display a success toast
