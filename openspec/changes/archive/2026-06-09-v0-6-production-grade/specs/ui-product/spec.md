# Delta: Production Hardening

## ADDED Requirements

### Requirement: Global Error Boundary

The system SHALL wrap the React tree in an error boundary that catches uncaught render errors.

#### Scenario: Caught render error

- GIVEN a child component throws during render
- WHEN the error propagates up
- THEN the boundary SHALL display a fallback UI
- AND the fallback SHALL offer a "Reload" button
- AND `telemetry.reportError` SHALL be called

#### Scenario: Recovery

- GIVEN the user clicks "Reload" on the fallback
- WHEN the boundary re-mounts
- THEN the React tree SHALL be re-initialized
- AND any global state in Zustand SHALL persist

### Requirement: Loading Skeletons

The system SHALL display skeleton placeholders during async data loads.

#### Scenario: Initial session load

- GIVEN the home page is mounting
- WHEN the session store has not yet hydrated
- THEN 6 skeleton cards SHALL render in place of session cards
- AND the skeleton SHALL use a pulse animation

#### Scenario: History load

- GIVEN the user opens the database history panel
- WHEN the history is being fetched
- THEN 5 skeleton rows SHALL render

### Requirement: Accessibility

The system SHALL meet baseline accessibility requirements.

#### Scenario: Icon-only buttons

- GIVEN a `<button>` containing only an icon
- WHEN rendered
- THEN it SHALL have an `aria-label` attribute
- AND the label SHALL describe the action (e.g., "Delete", "Refresh")

#### Scenario: Keyboard navigation

- GIVEN the user navigates with `Tab`
- WHEN focus moves through interactive elements
- THEN each element SHALL show a visible focus ring
- AND the order SHALL match the visual order

#### Scenario: Active nav link

- GIVEN a sidebar nav link
- WHEN the current route matches the link
- THEN the link SHALL have `aria-current="page"`
- AND it SHALL be visually distinct

#### Scenario: Command palette dialog

- GIVEN the command palette is open
- WHEN the dialog renders
- THEN it SHALL have `role="dialog"` and `aria-modal="true"`
- AND focus SHALL be trapped within the dialog
- AND `Esc` SHALL close it

### Requirement: Test Coverage

The system SHALL have automated tests for stores, utilities, and key components.

#### Scenario: Store tests

- GIVEN the `savedQueryStore`
- WHEN tested
- THEN `add` / `remove` / `byConn` SHALL be covered
- AND ≥ 80% line coverage SHALL be achieved

#### Scenario: Utility tests

- GIVEN the utility functions
- WHEN tested
- THEN `csvEscape` (with commas, quotes, newlines) SHALL be covered
- AND `uuid` (length, format) SHALL be covered
- AND `formatBytes` (edge cases: 0, 1023, 1024) SHALL be covered

#### Scenario: Component tests

- GIVEN key components
- WHEN tested
- THEN `ErrorBoundary` SHALL be tested for catch + recovery
- AND `SessionCard` SHALL be tested for all 4 action buttons rendering
