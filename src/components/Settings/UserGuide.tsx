import { BookOpen, ChevronDown, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

const chapters = [
  { id: "quickStart", entries: ["connection", "authentication", "trust", "vault", "open"] },
  { id: "navigation", entries: ["sidebar", "palette", "statusBar", "home"] },
  { id: "connections", entries: ["password", "key", "organize", "import", "backup"] },
  { id: "terminal", entries: ["tabs", "history", "split", "search", "links", "record"] },
  { id: "files", entries: ["browse", "upload", "download", "pause", "partial", "edit"] },
  { id: "database", entries: ["connect", "tunnel", "query", "saved", "results", "er"] },
  { id: "docker", entries: ["inspect", "operate"] },
  { id: "forward", entries: ["local", "remote", "verify"] },
  { id: "monitor", entries: ["sample", "alerts"] },
  { id: "batch", entries: ["prepare", "execute", "results"] },
  { id: "snippets", entries: ["save", "insert", "reuse"] },
  { id: "keys", entries: ["import", "authorize"] },
  { id: "audit", entries: ["events", "recordings"] },
  { id: "mcp", entries: ["builtin", "server"] },
  { id: "settings", entries: ["appearance", "security", "updates"] },
  { id: "troubleshooting", entries: ["timeout", "authentication", "hostKey", "disconnect", "capacity", "permissions", "tools", "logs"] },
] as const;

const shortcuts = [
  { keys: "Ctrl / ⌘ + K", action: "palette" },
  { keys: "Ctrl / ⌘ + T", action: "newTab" },
  { keys: "Ctrl / ⌘ + W", action: "closeTab" },
  { keys: "Ctrl / ⌘ + Tab", action: "nextTab" },
  { keys: "Ctrl / ⌘ + Shift + Tab", action: "previousTab" },
  { keys: "Ctrl / ⌘ + 1…9", action: "selectTab" },
] as const;

/** Bundled reading content: no IPC calls or external document requests. */
export function UserGuide() {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLowerCase();

  const visibleChapters = useMemo(() => {
    if (!normalized) return chapters.map(chapter => ({ ...chapter, entries: chapter.entries as readonly string[] }));
    return chapters
      .map(chapter => ({
        ...chapter,
        entries: (chapter.entries as readonly string[]).filter(entry => {
          const steps: unknown = t(`userGuide.${chapter.id}.${entry}.steps`, { returnObjects: true });
          const texts = [
            t(`userGuide.${chapter.id}.${entry}.title`),
            t(`userGuide.${chapter.id}.${entry}.body`),
            ...(Array.isArray(steps) ? steps.filter((step): step is string => typeof step === "string") : []),
            ...(["example", "result", "note"] as const).map(field => (i18n.exists(`userGuide.${chapter.id}.${entry}.${field}`) ? t(`userGuide.${chapter.id}.${entry}.${field}`) : "")),
          ];
          return texts.join(" \n ").toLowerCase().includes(normalized);
        }),
      }))
      .filter(chapter => chapter.entries.length > 0);
  }, [normalized, i18n, t]);

  const matchCount = visibleChapters.reduce((total, chapter) => total + chapter.entries.length, 0);

  return (
    <section aria-labelledby="user-guide-title" className="space-y-4">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <BookOpen aria-hidden="true" className="h-5 w-5 text-muted-foreground" />
          <h1 id="user-guide-title" className="text-xl font-semibold">{t("userGuide.title")}</h1>
          <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{t("userGuide.offline")}</span>
        </div>
        <p className="text-sm leading-6 text-muted-foreground">{t("userGuide.description")}</p>
      </header>

      <div className="space-y-2">
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder={t("userGuide.searchPlaceholder")}
            aria-label={t("userGuide.searchPlaceholder")}
            className="h-9 w-full rounded-md border bg-background pl-8 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <p role="status" className="text-xs leading-5 text-muted-foreground">
          {normalized ? t("userGuide.searchResults", { count: matchCount }) : t("userGuide.searchHint")}
        </p>
      </div>

      {visibleChapters.length === 0 && (
        <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">{t("userGuide.searchEmpty")}</p>
      )}

      {visibleChapters.map((chapter) => {
        const List = chapter.id === "quickStart" ? "ol" : "ul";
        return (
          <details key={chapter.id} open={chapter.id === "quickStart" || normalized.length > 0} className="group rounded-lg border bg-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <h2 className="text-sm font-medium">{t(`userGuide.${chapter.id}.title`)}</h2>
              <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-4 border-t px-4 py-4">
              <List className={chapter.id === "quickStart" ? "list-decimal space-y-4 pl-5 marker:text-muted-foreground" : "space-y-4"}>
                {chapter.entries.map((entry) => (
                  <li key={entry} className="space-y-2 text-sm">
                    <h3 className="font-medium">{t(`userGuide.${chapter.id}.${entry}.title`)}</h3>
                    <p className="mt-1 leading-6 text-muted-foreground">{t(`userGuide.${chapter.id}.${entry}.body`)}</p>
                    <ol className="list-decimal space-y-2 pl-5 leading-6 marker:text-muted-foreground">
                      {(() => {
                        const steps: unknown = t(`userGuide.${chapter.id}.${entry}.steps`, { returnObjects: true });
                        return Array.isArray(steps) ? steps.filter((step): step is string => typeof step === "string").map((step, index) => <li key={index}>{step}</li>) : null;
                      })()}
                    </ol>
                    {(["example", "result", "note"] as const).map(field => {
                      const path = `userGuide.${chapter.id}.${entry}.${field}`;
                      if (!i18n.exists(path)) return null;
                      return (
                        <div key={field} className="rounded-md bg-muted/40 p-3 leading-6">
                          <p className="text-xs font-medium text-muted-foreground">{t(`userGuide.labels.${field}`)}</p>
                          {field === "example" ? <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-xs leading-6">{t(path)}</pre> : <p className="mt-1">{t(path)}</p>}
                        </div>
                      );
                    })}
                  </li>
                ))}
              </List>
              {chapter.id === "terminal" && (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-muted-foreground">{t("userGuide.shortcuts.hint")}</p>
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-left text-sm">
                      <caption className="sr-only">{t("userGuide.shortcuts.title")}</caption>
                      <thead className="bg-muted/40">
                        <tr>
                          <th scope="col" className="px-3 py-2 font-medium">{t("userGuide.shortcuts.keys")}</th>
                          <th scope="col" className="px-3 py-2 font-medium">{t("userGuide.shortcuts.action")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shortcuts.map((shortcut) => (
                          <tr key={shortcut.action} className="border-t">
                            <td className="whitespace-nowrap px-3 py-2"><kbd className="font-mono text-xs">{shortcut.keys}</kbd></td>
                            <td className="px-3 py-2 text-muted-foreground">{t(`userGuide.shortcuts.${shortcut.action}`)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </details>
        );
      })}
    </section>
  );
}
