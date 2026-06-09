# Delta: Telemetry Settings

## ADDED Requirements

### Requirement: Telemetry Configuration

The system SHALL allow users to enable or disable telemetry reporting.

#### Scenario: Telemetry disabled by default

- GIVEN a fresh install
- WHEN the app starts
- THEN telemetry SHALL be disabled
- AND no network calls SHALL be made for reporting

#### Scenario: Enable telemetry

- GIVEN the user toggles "Enable telemetry" in Settings
- WHEN the setting is saved
- THEN `reportError` / `reportEvent` SHALL be wired to the configured reporter

#### Scenario: Sanitize error context

- GIVEN an error report is generated
- WHEN the report is constructed
- THEN the report SHALL strip fields named `password`, `privateKey`, `passphrase`, `token`
- AND the report SHALL NOT include the full SQL of database history

### Requirement: Performance Metrics

The system SHALL record key startup metrics.

#### Scenario: Cold-start time

- GIVEN the app launches
- WHEN the root component renders
- THEN the system SHALL record `domContentLoaded` and `firstRender` timestamps
- AND expose them via `telemetry.reportEvent('startup', {...})`
