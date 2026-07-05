# SFTP File Transfer Specification — Delta

## Purpose

Extend SFTP file operations with drag-and-drop upload, rename, and permission modification.

## Requirements

### Requirement: Drag-and-Drop Upload

The system SHALL allow users to upload files by dragging them from the local file manager into the SFTP file list.

#### Scenario: Drop files into current directory

- GIVEN the user is viewing a remote directory in SFTP
- WHEN the user drags one or more local files over the file list and releases
- THEN the system SHALL display a visual drop indicator while dragging
- AND upload each file to the current remote directory
- AND refresh the file list when complete

#### Scenario: Drop is cancelled

- GIVEN the user is dragging files over the file list
- WHEN the user moves the cursor out of the drop area before releasing
- THEN the visual drop indicator SHALL disappear
- AND no upload SHALL start

### Requirement: Rename

The system SHALL allow users to rename a remote file or directory.

#### Scenario: Rename selected entry

- GIVEN the user has selected a file or directory
- WHEN the user clicks the "Rename" button and enters a new name
- THEN the system SHALL call `sftp.rename`
- AND refresh the file list

#### Scenario: Rename cancelled

- GIVEN the rename prompt is open
- WHEN the user cancels or enters an empty name
- THEN no SFTP call SHALL be made

### Requirement: Permission Modification

The system SHALL allow users to change the Unix permissions of a remote file or directory.

#### Scenario: Set permissions from detail panel

- GIVEN the user has selected a file or directory
- WHEN the user enters a valid octal permission (e.g. `755`) in the detail panel and confirms
- THEN the system SHALL call `sftp.set_permissions`
- AND refresh the file list to show the new permission

#### Scenario: Invalid permission input

- GIVEN the user enters a non-octal or out-of-range value
- WHEN the input is submitted
- THEN the system SHALL show a validation error
- AND no SFTP call SHALL be made
