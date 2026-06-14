import { describe, expect, it } from "vitest";
import { filterAuditEvents, summarizeAuditDetails } from "@/lib/audit";
import type { AuditEvent } from "@/lib/tauri";

const events: AuditEvent[] = [
  {
    id: 1,
    timestamp: 1000,
    category: "connection",
    action: "connect",
    status: "success",
    sessionId: "s1",
    host: "prod.example.com",
    username: "deploy",
    summary: "Connected to prod.example.com",
    details: { authMethod: "agent" },
    durationMs: 120,
  },
  {
    id: 2,
    timestamp: 2000,
    category: "command",
    action: "shell_command",
    status: "info",
    sessionId: "s1",
    host: "prod.example.com",
    username: "deploy",
    summary: "docker ps",
    details: {},
  },
  {
    id: 3,
    timestamp: 3000,
    category: "connection",
    action: "connect",
    status: "failure",
    host: "db.example.com",
    username: "root",
    summary: "Authentication failed",
    details: { error: "Permission denied" },
  },
];

describe("audit helpers", () => {
  it("filters by category, status, and free text", () => {
    const filtered = filterAuditEvents(events, {
      category: "connection",
      status: "failure",
      query: "db",
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe(3);
  });

  it("sorts newest first after filtering", () => {
    const filtered = filterAuditEvents(events, { query: "prod" });

    expect(filtered.map((event) => event.id)).toEqual([2, 1]);
  });

  it("summarizes details without exposing empty objects", () => {
    expect(summarizeAuditDetails({ authMethod: "agent", port: 22 })).toBe(
      "authMethod=agent, port=22",
    );
    expect(summarizeAuditDetails({})).toBe("None");
    expect(summarizeAuditDetails(undefined)).toBe("None");
  });
});
