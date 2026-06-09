# v0.3 SFTP — Design

## Channel Lifecycle

Each SFTP operation opens a new subsystem channel via the active SSH session:

```rust
let channel = session.channel_open_subsystem("sftp").await?;
let sftp = SftpSession::new(channel).await?;
let entries = sftp.read_dir(path).await?;
```

Trade-off: slightly more overhead per call, but no cleanup of long-lived channels on session drop.

## Frontend State

- `path: string` — current directory
- `entries: SftpFileEntry[]` — sorted list
- `selected: string | null` — selected entry name
- `loading: boolean`

## Error Handling

- Sniff error message for "session not found" / "ssh" → toast "Connection lost"
- Generic errors → toast with message
