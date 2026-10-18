import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ArrowLeft, Sun, Moon, Monitor, Languages, Terminal, Shield, Activity, FolderOpen, Check, Network, ShieldCheck, RefreshCcw, BookOpen } from "lucide-react";
import { useThemeStore, type Theme } from "@/stores/themeStore";
import { cn } from "@/lib/utils";
import { isEnabled, setEnabled, getSentryDsn, setSentryDsn } from "@/lib/telemetry";
import { configApi, type AppConfig } from "@/lib/tauri";
import { TERMINAL_THEMES, type TerminalThemeName } from "@/lib/terminalThemes";
import { KnownHostsPanel } from "@/components/Settings/KnownHostsPanel";
import { UpdaterPanel } from "@/components/Settings/UpdaterPanel";
import { UserGuide } from "@/components/Settings/UserGuide";

/**
 * 设置页 - 极简分栏
 *
 * 设计：分栏式（导航 + 内容），类似 macOS 系统设置
 */
export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const { theme, setTheme, terminalTheme, setTerminalTheme } = useThemeStore();
  const [section, setSection] = useState<"appearance" | "terminal" | "ssh" | "security" | "guide" | "about">(
    "appearance"
  );

  const sections = [
    { id: "appearance" as const, icon: Sun, label: t("settings.appearance") },
    { id: "terminal" as const, icon: Terminal, label: t("settings.terminal") },
    { id: "ssh" as const, icon: Network, label: t("settings.ssh") },
    { id: "security" as const, icon: Shield, label: t("settings.security") },
    { id: "guide" as const, icon: BookOpen, label: t("settings.userGuide") },
    { id: "about" as const, icon: RefreshCcw, label: t("settings.about") },
  ];

  return (
    <div className="flex h-full">
      {/* Sidebar */}
      <div className="w-56 shrink-0 overflow-y-auto border-r bg-card/30 p-2">
        <Link
          to="/"
          className="mb-2 flex h-8 items-center gap-2 rounded px-2 text-sm text-muted-foreground hover:bg-accent"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回
        </Link>
        {sections.map((s) => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            aria-current={section === s.id ? "page" : undefined}
            className={cn(
              "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors",
              section === s.id ? "bg-accent" : "hover:bg-accent/50"
            )}
          >
            <s.icon className="h-3.5 w-3.5" />
            {s.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-2xl space-y-6">
          {section === "appearance" && (
            <>
              <Section title={t("settings.theme")}>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { v: "light" as Theme, icon: Sun, label: "浅色" },
                      { v: "dark" as Theme, icon: Moon, label: "深色" },
                      { v: "auto" as Theme, icon: Monitor, label: "跟随系统" },
                    ]
                  ).map((opt) => (
                    <button
                      key={opt.v}
                      onClick={() => setTheme(opt.v)}
                      className={cn(
                        "flex flex-col items-center gap-2 rounded-md border p-4 transition-colors",
                        theme === opt.v
                          ? "border-primary bg-primary/5"
                          : "hover:bg-accent"
                      )}
                    >
                      <opt.icon className="h-5 w-5" />
                      <span className="text-xs">{opt.label}</span>
                    </button>
                  ))}
                </div>
              </Section>

              <Section title={t("settings.language")}>
                <div className="flex items-center gap-2">
                  <Languages className="h-4 w-4 text-muted-foreground" />
                  <select
                    value={i18n.language}
                    onChange={(e) => i18n.changeLanguage(e.target.value)}
                    className="flex h-9 rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                  >
                    <option value="zh-CN">简体中文</option>
                    <option value="en-US">English</option>
                  </select>
                </div>
              </Section>
            </>
          )}

          {section === "terminal" && (
            <>
              <Section title={t("settings.terminalColorTheme")}>
                <p className="mb-3 text-xs text-muted-foreground">
                  {t("settings.terminalThemeHint")}
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {TERMINAL_THEMES.map((preset) => {
                    const selected = terminalTheme === preset.name;
                    return (
                      <button
                        key={preset.name}
                        onClick={() => setTerminalTheme(preset.name as TerminalThemeName)}
                        className={cn(
                          "group relative flex flex-col gap-1.5 rounded-md border p-2 text-left transition-colors",
                          selected ? "border-primary ring-1 ring-primary" : "hover:bg-accent"
                        )}
                      >
                        <div
                          className="flex h-8 items-center gap-1 rounded px-1.5"
                          style={{ backgroundColor: preset.theme.background }}
                        >
                          <span
                            className="font-mono text-[10px]"
                            style={{ color: preset.theme.foreground }}
                          >
                            {t(preset.labelKey)}
                          </span>
                        </div>
                        <div className="flex items-center gap-0.5 px-1">
                          {(["red", "green", "yellow", "blue", "magenta", "cyan"] as const).map((c) => (
                            <span
                              key={c}
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: (preset.theme as Record<string, string>)[c] }}
                            />
                          ))}
                        </div>
                        {selected && (
                          <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                            <Check className="h-3 w-3" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </Section>

              <Section title={t("settings.fontFamily")}>
                <input
                  type="text"
                  defaultValue="JetBrains Mono, Cascadia Code, monospace"
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </Section>
              <Section title={t("settings.fontSize")}>
                <input
                  type="number"
                  defaultValue={14}
                  min={10}
                  max={24}
                  className="flex h-9 w-32 rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </Section>
              <Section title={t("settings.scrollback")}>
                <input
                  type="number"
                  defaultValue={10000}
                  min={1000}
                  step={1000}
                  className="flex h-9 w-32 rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </Section>
            </>
          )}

          {section === "ssh" && (
            <>
              <Section title={t("terminal.keepaliveInterval")}>
                <p className="mb-3 text-xs text-muted-foreground">
                  {t("terminal.keepaliveIntervalHint")}
                </p>
                <KeepaliveIntervalInput />
              </Section>
            </>
          )}

          {section === "security" && (
            <Section title="加密">
              <div className="space-y-2 text-sm">
                <Row label="密码加密" value="AES-256-GCM" />
                <Row label="密钥派生" value="Argon2id" />
                <Row label="本地存储" value="~/.local/share/ssh-echo/" />
                <Row label="系统密钥库" value="已启用" success />
              </div>
            </Section>
          )}

          {section === "security" && (
            <Section
              title={
                <span className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4" />
                  {t("settings.knownHosts")}
                </span>
              }
            >
              <KnownHostsPanel />
            </Section>
          )}

          {section === "security" && (
            <Section
              title={
                <span className="flex items-center gap-2">
                  <Activity className="h-4 w-4" />
                  遥测（Telemetry）
                </span>
              }
            >
              <TelemetryToggle />
              <SentryConfig />
            </Section>
          )}

          {section === "security" && (
            <Section
              title={
                <span className="flex items-center gap-2">
                  <FolderOpen className="h-4 w-4" />
                  {t("settings.logs")}
                </span>
              }
            >
              <div className="space-y-2 text-sm">
                <p className="text-xs text-muted-foreground">
                  {t("settings.logsHint")}
                </p>
                <button
                  onClick={() => configApi.openLogDir()}
                  className="inline-flex h-9 items-center gap-2 rounded-md border bg-background px-3 text-sm hover:bg-accent"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  {t("settings.openLogDir")}
                </button>
              </div>
            </Section>
          )}

          {section === "guide" && <UserGuide />}

          {section === "about" && (
            <Section
              title={
                <span className="flex items-center gap-2">
                  <RefreshCcw className="h-4 w-4" />
                  {t("settings.aboutUpdates")}
                </span>
              }
            >
              <UpdaterPanel />
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <h3 className="mb-3 text-sm font-medium">{title}</h3>
      {children}
    </div>
  );
}

/** Telemetry 开关 — 暴露 telemetry 模块的 setEnabled 状态 */
function TelemetryToggle() {
  const [enabled, setLocalEnabled] = useState(isEnabled());

  const handleToggle = (next: boolean) => {
    setEnabled(next);
    setLocalEnabled(next);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium">启用错误/事件上报</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            关闭后所有 reporter 都不会触发，本地 console 输出也会停止
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="切换遥测开关"
          onClick={() => handleToggle(!enabled)}
          className={cn(
            "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
            enabled ? "bg-primary" : "bg-input"
          )}
        >
          <span
            className={cn(
              "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-background shadow-lg ring-0 transition-transform",
              enabled ? "translate-x-5" : "translate-x-0"
            )}
          />
        </button>
      </div>
      <div className="rounded-md border border-dashed bg-muted/30 p-2 text-xs text-muted-foreground">
        <p>状态：<span className="font-mono">{enabled ? "启用" : "禁用"}</span></p>
        <p>存储：<span className="font-mono">localStorage["ssh-echo-telemetry"]</span></p>
        <p>默认 reporter：<span className="font-mono">{import.meta.env.DEV ? "ConsoleReporter (dev)" : "NoopReporter (prod)"}</span></p>
      </div>
    </div>
  );
}

/** Sentry DSN 配置 */
function SentryConfig() {
  const [dsn, setLocalDsn] = useState(getSentryDsn());

  const handleSave = () => {
    setSentryDsn(dsn.trim());
  };

  return (
    <div className="mt-4 space-y-2 border-t pt-4">
      <p className="text-sm font-medium">Sentry DSN</p>
      <p className="text-xs text-muted-foreground">
        配置后错误/事件将上报到你的 Sentry 项目，自动替换默认 reporter
      </p>
      <div className="flex items-center gap-2">
        <input
          type="text"
          placeholder="https://xxx@o123.ingest.sentry.io/456"
          value={dsn}
          onChange={(e) => setLocalDsn(e.target.value)}
          className="flex h-9 flex-1 rounded-md border border-input bg-background px-3 font-mono text-xs outline-none focus:border-primary"
        />
        <button
          onClick={handleSave}
          className="inline-flex h-9 shrink-0 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          保存
        </button>
      </div>
      {dsn && (
        <p className="text-xs text-green-600">已配置 — 上报将发送到 Sentry</p>
      )}
    </div>
  );
}

function Row({ label, value, success }: { label: string; value: string; success?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b border-border/50 py-1.5 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("font-mono", success && "text-green-600")}>{value}</span>
    </div>
  );
}

/**
 * P1-3：SSH 心跳间隔输入框
 *
 * - 加载时从后端 AppConfig 读取 keepaliveInterval
 * - 修改时防抖（500ms）后调用 configApi.set 持久化
 * - 0 表示禁用心跳保活（前端会显示提示）
 */
function KeepaliveIntervalInput() {
  const { t } = useTranslation();
  const [value, setValue] = useState<number>(30);
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);

  // 初始化加载
  useEffect(() => {
    let disposed = false;
    configApi
      .get()
      .then((cfg: AppConfig) => {
        if (disposed) return;
        setValue(cfg.ssh.keepaliveInterval);
        setLoaded(true);
      })
      .catch(() => {
        if (!disposed) setLoaded(true);
      });
    return () => {
      disposed = true;
    };
  }, []);

  // 防抖保存
  useEffect(() => {
    if (!loaded) return;
    const timer = window.setTimeout(async () => {
      try {
        const cfg = await configApi.get();
        const next: AppConfig = {
          ...cfg,
          ssh: { ...cfg.ssh, keepaliveInterval: value },
        };
        await configApi.set(next);
        setSaved(true);
        window.setTimeout(() => setSaved(false), 1500);
      } catch {
        // 静默失败：保存失败时不打扰用户
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [value, loaded]);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="number"
          min={0}
          max={3600}
          step={5}
          value={value}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v >= 0) setValue(v);
          }}
          disabled={!loaded}
          className="flex h-9 w-32 rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary disabled:opacity-50"
        />
        {saved && (
          <span className="text-xs text-green-600">{t("common.success")}</span>
        )}
      </div>
      {value === 0 && (
        <p className="text-xs text-amber-600">
          {t("terminal.keepaliveDisabled")}
        </p>
      )}
    </div>
  );
}
