# Delta: Session Card Actions

## ADDED Requirements

### Requirement: Session Card Multi-Action

The system SHALL expose a one-click entry to all four primary functions per saved session on the home page.

#### Scenario: Card action buttons

- GIVEN a session card on the home page
- WHEN the user views the card
- THEN four buttons SHALL be visible: Terminal, SFTP, Database, Docker
- AND clicking Terminal navigates to `/terminal/<sessionId>`
- AND clicking SFTP navigates to `/sftp/<sessionId>`
- AND clicking Database navigates to `/database` with the session pre-selected
- AND clicking Docker navigates to `/docker/<sessionId>`

#### Scenario: Card delete

- GIVEN a session card on the home page
- WHEN the user hovers over the card
- THEN a delete (trash) icon SHALL appear
- AND clicking it SHALL show a `confirm()` prompt
- AND on accept, the session SHALL be removed from the store
- AND the home page list SHALL refresh

#### Scenario: Empty card actions

- GIVEN no saved sessions exist
- WHEN the user views the home page
- THEN an empty state SHALL be shown
- AND no action buttons SHALL be rendered
