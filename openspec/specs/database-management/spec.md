# Database Management Specification

## Purpose

Connect to MySQL / PostgreSQL servers (with optional SSH tunnel), browse schemas, and execute SQL queries.

## Requirements

### Requirement: Direct Connection

The system SHALL connect to a database server over TCP using the provided credentials.

#### Scenario: MySQL connection

- GIVEN the user enters `host`, `port`, `username`, `password`, and optionally `database`
- WHEN the user clicks "Connect"
- THEN the system SHALL open a MySQL connection via sqlx
- AND pool up to 5 connections
- AND display a success toast with the server version

#### Scenario: Wrong password

- GIVEN the user enters an incorrect password
- WHEN the connection is attempted
- THEN the system SHALL reject the connection
- AND display a toast with the server's error message

### Requirement: SSH Tunnel

The system SHALL support tunneling database traffic through an active SSH session.

#### Scenario: Tunnel configuration

- GIVEN the user enables "Use SSH tunnel" and selects an SSH session
- WHEN the user enters the remote `host` and `port` of the database
- THEN the system SHALL open a local TCP listener on `127.0.0.1`
- AND forward all traffic to the remote `host:port` via the SSH session
- AND the database connection SHALL target the local listener

### Requirement: Schema Browser

The system SHALL display a tree of databases → tables → columns.

#### Scenario: List databases

- GIVEN an active connection
- WHEN the user expands the root node
- THEN the system SHALL fetch databases via `information_schema.SCHEMATA`
- AND display them as children

#### Scenario: List tables in a database

- GIVEN the user expands a database node
- WHEN the expand event fires
- THEN the system SHALL fetch tables via `information_schema.TABLES`
- AND filter by `TABLE_SCHEMA = <selected_db>`

#### Scenario: Describe table columns

- GIVEN the user expands a table
- THEN the system SHALL fetch column info via `information_schema.COLUMNS`
- AND display `name`, `type`, `nullable`, `key`, `default`

### Requirement: Query Execution

The system SHALL execute SQL queries and display results in a tabular view.

#### Scenario: SELECT query

- GIVEN the user types a `SELECT` and presses Ctrl+Enter
- THEN the system SHALL execute via `sqlx::query`
- AND return columns and rows
- AND render them in a virtual-scrolled table

#### Scenario: Non-query (INSERT/UPDATE/DELETE)

- GIVEN the user types an `UPDATE` statement
- THEN the system SHALL execute via `sqlx::execute`
- AND display "affected rows" and execution time

#### Scenario: Query error

- GIVEN a syntax error in the SQL
- WHEN the database returns an error
- THEN the system SHALL display the error message in red
- AND keep the SQL in the editor for correction

### Requirement: Connection Loss Resilience

The system SHALL detect when a database connection is lost and prompt the user to reconnect.

#### Scenario: TCP connection lost

- GIVEN a long-lived connection
- WHEN a subsequent query fails with "Connection not found" or "broken pipe"
- THEN the system SHALL remove the connection from the pool
- AND display a toast: "Connection lost. Please reconnect."
