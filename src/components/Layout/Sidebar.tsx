import { NavLink } from "react-router-dom";
import {
  Home,
  Terminal,
  FolderOpen,
  Database,
  Container,
  Network,
  Code2,
  KeyRound,
  ShieldCheck,
  Settings,
  Activity,
  Sun,
  Moon,
  Monitor,
  TerminalSquare,
  Bot,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { useThemeStore, type Theme } from "@/stores/themeStore";

const THEME_CYCLE: Theme[] = ["light", "dark", "auto"];
const THEME_ICON = { light: Sun, dark: Moon, auto: Monitor };

export function Sidebar() {
  const { t } = useTranslation();
  const { theme, setTheme } = useThemeStore();

  const items = [
    { to: "/", icon: Home, label: t("nav.home") },
    { to: "/terminal", icon: Terminal, label: t("nav.terminal") },
    { to: "/sftp", icon: FolderOpen, label: t("nav.sftp") },
    { to: "/database", icon: Database, label: t("nav.database") },
    { to: "/docker", icon: Container, label: t("nav.docker") },
    { to: "/forward", icon: Network, label: t("nav.forward") },
    { to: "/monitor", icon: Activity, label: t("nav.monitor") },
    { to: "/mcp", icon: Bot, label: t("nav.mcp") },
    { to: "/batch", icon: TerminalSquare, label: t("nav.batch") },
    { to: "/snippets", icon: Code2, label: t("nav.snippets") },
    { to: "/keys", icon: KeyRound, label: t("nav.keys") },
    { to: "/audit", icon: ShieldCheck, label: t("nav.audit") },
    { to: "/settings", icon: Settings, label: t("nav.settings") },
  ];

  const cycleTheme = () => {
    const idx = THEME_CYCLE.indexOf(theme);
    const next = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
    setTheme(next);
  };

  const ThemeIcon = THEME_ICON[theme];
  const themeLabel = t(`settings.${theme}`);

  return (
    <aside
      className="flex w-14 shrink-0 flex-col items-center gap-1 border-r bg-card py-3"
      aria-label="主导航"
    >
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === "/"}
          aria-label={item.label}
          className={({ isActive }) =>
            cn(
              "flex h-10 w-10 items-center justify-center rounded-md transition-colors",
              "hover:bg-accent hover:text-accent-foreground",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isActive && "bg-accent text-accent-foreground"
            )
          }
          title={item.label}
        >
          <item.icon className="h-5 w-5" aria-hidden="true" />
        </NavLink>
      ))}

      <button
        onClick={cycleTheme}
        aria-label={themeLabel}
        className="mt-auto flex h-10 w-10 items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={themeLabel}
      >
        <ThemeIcon className="h-5 w-5" aria-hidden="true" />
      </button>
    </aside>
  );
}
