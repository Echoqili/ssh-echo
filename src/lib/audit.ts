import type { AuditEvent, AuditFilter } from "@/lib/tauri";

export function filterAuditEvents(
  events: AuditEvent[],
  filter: AuditFilter = {},
): AuditEvent[] {
  const query = filter.query?.trim().toLowerCase();

  return events
    .filter((event) => {
      if (filter.sessionId && event.sessionId !== filter.sessionId) {
        return false;
      }
      if (filter.category && event.category !== filter.category) {
        return false;
      }
      if (filter.status && event.status !== filter.status) {
        return false;
      }
      if (!query) return true;

      const details = summarizeAuditDetails(event.details).toLowerCase();
      return [
        event.summary,
        event.action,
        event.sessionId,
        event.host,
        event.username,
        details,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    })
    .sort((a, b) => b.timestamp - a.timestamp);
}

export function summarizeAuditDetails(
  details: Record<string, unknown> | undefined,
): string {
  if (!details || Object.keys(details).length === 0) {
    return "None";
  }

  return Object.entries(details)
    .map(([key, value]) => `${key}=${formatDetailValue(value)}`)
    .join(", ");
}

function formatDetailValue(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}
