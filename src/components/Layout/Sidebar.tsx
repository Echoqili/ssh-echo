import { NavLink } from "react-router-dom";
import {
  Home,
  Terminal,
  FolderOpen,
  Database,
  Container,
  Settings,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";

/**
 * 侧边栏导航
 */
export function Sidebar() {
  const { t } = useTranslation();

  const items = [
    { to: "/", icon: Home, label: t("nav.home") },
    { to: "/terminal", icon: Terminal, label: t("nav.terminal") },
    { to: "/sftp", icon: FolderOpen, label: t("nav.sftp") },
    { to: "/database", icon: Database, label: t("nav.database") },
    { to: "/docker", icon: Container, label: t("nav.docker") },
    { to: "/settings", icon: Settings, label: t("nav.settings") },
  ];

  return (
    <aside className="flex w-14 shrink-0 flex-col items-center gap-1 border-r bg-card py-3">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === "/"}
          className={({ isActive }) =>
            cn(
              "flex h-10 w-10 items-center justify-center rounded-md transition-colors",
              "hover:bg-accent hover:text-accent-foreground",
              isActive && "bg-accent text-accent-foreground"
            )
          }
          title={item.label}
        >
          <item.icon className="h-5 w-5" />
        </NavLink>
      ))}
    </aside>
  );
}
