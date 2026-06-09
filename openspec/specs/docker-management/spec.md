# Docker Management Specification

## Purpose

Manage Docker containers and images on remote servers via SSH.

## Requirements

### Requirement: Container Listing

The system SHALL list running and stopped containers.

#### Scenario: List running containers

- GIVEN an active SSH session with Docker installed
- WHEN the user opens the Docker page
- THEN the system SHALL execute `docker ps --format json` on the remote
- AND parse the JSON output
- AND display a table of containers

#### Scenario: List all containers

- GIVEN the user toggles "Show stopped"
- THEN the system SHALL execute `docker ps -a --format json`
- AND include exited containers in the list

### Requirement: Container Operations

The system SHALL support start, stop, restart, and remove operations.

#### Scenario: Stop a container

- GIVEN a running container is selected
- WHEN the user clicks "Stop"
- THEN the system SHALL execute `docker stop <id>` on the remote
- AND refresh the container list

#### Scenario: View container logs

- GIVEN a container is selected
- WHEN the user clicks "Logs"
- THEN the system SHALL execute `docker logs --tail 200 <id>`
- AND stream the output into a monospaced panel

### Requirement: Image Operations

The system SHALL support listing, building, and removing images.

#### Scenario: List images

- GIVEN the Docker page is open
- THEN the system SHALL execute `docker images --format json`
- AND display `repository`, `tag`, `size`, `created`

#### Scenario: Remove image

- GIVEN an image is selected
- WHEN the user clicks "Remove" and confirms
- THEN the system SHALL execute `docker rmi <id>`
