# Delta: Result Export

## ADDED Requirements

### Requirement: Result Export to CSV

The system SHALL allow exporting query results to CSV via the native save dialog.

#### Scenario: Export to CSV

- GIVEN query results are displayed with at least one row
- WHEN the user clicks "Export CSV"
- THEN the system SHALL open a save-file dialog with `.csv` filter
- AND on accept, write the result with proper CSV escaping

#### Scenario: CSV escaping

- GIVEN a cell value containing `,` / `"` / `\n`
- WHEN the file is written
- THEN the cell SHALL be wrapped in double quotes
- AND embedded `"` SHALL be doubled to `""`
- AND cells with non-string values SHALL be JSON-stringified

#### Scenario: Empty results

- GIVEN query results have zero rows
- WHEN the user views the result toolbar
- THEN the export buttons SHALL be hidden
- AND no action SHALL be triggerable

### Requirement: Result Export to JSON

The system SHALL allow exporting query results to JSON via the native save dialog.

#### Scenario: Export to JSON

- GIVEN query results are displayed
- WHEN the user clicks "Export JSON"
- THEN the system SHALL open a save-file dialog with `.json` filter
- AND on accept, write a JSON array of objects (column name → value)
- AND the JSON SHALL be pretty-printed (2-space indent)
