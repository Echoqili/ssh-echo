import { NavLink } from "react-router-dom";
import {
  Home,
  Terminal,
  FolderOpen,
  Database,
  Container,
  Network,
  ShieldCheck,
  Settings,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";

/**
 * 侧边栏导航
 *
 * a11y 改进：
 * - NavLink 自带 `aria-current="page"`（在 isActive 时自动加）
 * - 隐藏图标时补 `aria-label`
 * - 焦点环：focus-visible:ring
 */
export function Sidebar() {
  const { t } = useTranslation();

  const items = [
    { to: "/", icon: Home, label: t("nav.home") },
    { to: "/terminal", icon: Terminal, label: t("nav.terminal") },
    { to: "/sftp", icon: FolderOpen, label: t("nav.sftp") },
    { to: "/database", icon: Database, label: t("nav.database") },
    { to: "/docker", icon: Container, label: t("nav.docker") },
    { to: "/forward", icon: Network, label: t("nav.forward") },
    { to: "/audit", icon: ShieldCheck, label: t("nav.audit") },
    { to: "/settings", icon: Settings, label: t("nav.settings") },
  ];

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
    </aside>
  );
}
