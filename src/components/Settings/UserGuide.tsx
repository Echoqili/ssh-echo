import { BookOpen, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

const chapters = [
  { id: "quickStart", entries: ["connection", "authentication", "trust", "vault", "open"] },
  { id: "terminal", entries: ["tabs", "split"] },
  { id: "files", entries: ["upload", "download", "pause", "partial"] },
  { id: "tools", entries: ["database", "docker", "forward", "monitor", "batch", "snippets", "keys", "audit", "mcp"] },
  { id: "settings", entries: ["appearance", "security", "updates"] },
  { id: "troubleshooting", entries: ["timeout", "authentication", "hostKey", "capacity", "logs"] },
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
  const { t } = useTranslation();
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

      {chapters.map((chapter) => {
        const List = chapter.id === "quickStart" ? "ol" : "ul";
        return (
          <details key={chapter.id} open={chapter.id === "quickStart"} className="group rounded-lg border bg-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <h2 className="text-sm font-medium">{t(`userGuide.${chapter.id}.title`)}</h2>
              <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-4 border-t px-4 py-4">
              <List className={chapter.id === "quickStart" ? "list-decimal space-y-4 pl-5 marker:text-muted-foreground" : "space-y-4"}>
                {chapter.entries.map((entry) => (
                  <li key={entry} className="text-sm">
                    <h3 className="font-medium">{t(`userGuide.${chapter.id}.${entry}.title`)}</h3>
                    <p className="mt-1 leading-6 text-muted-foreground">{t(`userGuide.${chapter.id}.${entry}.body`)}</p>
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
