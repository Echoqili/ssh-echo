/**
 * Telemetry — 错误/事件上报接口
 *
 * 默认 reporter 在 dev 环境输出到 console，prod 是 no-op。
 * 用户可在 Settings 中开关，关闭时不进行任何网络调用。
 *
 * 接入新 reporter 时实现 `Reporter` 接口并通过 `setReporter()` 注册。
 * SentryReporter 已内置，在设置页配置 DSN 后自动激活。
 */

import * as Sentry from "@sentry/react";
import { logger } from "./logger";

export type ErrorContext = Record<string, unknown>;

export interface Reporter {
  captureException(err: Error, context?: ErrorContext): void;
  captureEvent(name: string, data?: Record<string, unknown>): void;
}

class NoopReporter implements Reporter {
  captureException(_err: Error, _context?: ErrorContext): void {
    // 静默
  }
  captureEvent(_name: string, _data?: Record<string, unknown>): void {
    // 静默
  }
}

class ConsoleReporter implements Reporter {
  captureException(err: Error, context?: ErrorContext): void {
    logger.error("[telemetry] exception", err, context);
  }
  captureEvent(name: string, data?: Record<string, unknown>): void {
    logger.debug(`[telemetry] event: ${name}`, data);
  }
}

let currentReporter: Reporter =
  import.meta.env.DEV ? new ConsoleReporter() : new NoopReporter();

let enabled =
  typeof localStorage !== "undefined" &&
  localStorage.getItem("ssh-echo-telemetry") === "1";

/** 切换 reporter（用于设置面板） */
export function setReporter(reporter: Reporter): void {
  currentReporter = reporter;
}

/** 全局开关：禁用时不发任何事件 */
export function setEnabled(flag: boolean): void {
  enabled = flag;
  if (typeof localStorage !== "undefined") {
    if (flag) localStorage.setItem("ssh-echo-telemetry", "1");
    else localStorage.removeItem("ssh-echo-telemetry");
  }
  if (flag) {
    const dsn = getSentryDsn();
    if (dsn) initSentry(dsn);
  }
}

export function isEnabled(): boolean {
  return enabled;
}

/** 敏感字段黑名单（上报前自动剔除） */
const SENSITIVE_KEYS = [
  "password",
  "passphrase",
  "privatekey",
  "private_key",
  "token",
  "secret",
  "apikey",
  "api_key",
];

/** 递归清洗 context：剔除敏感字段值 */
function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[depth-limit]";
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((v) => sanitize(v, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.includes(k.toLowerCase())) {
      out[k] = "[redacted]";
    } else {
      out[k] = sanitize(v, depth + 1);
    }
  }
  return out;
}

/** 上报错误（同 message 1 分钟内仅上报 1 次） */
const errorThrottleMap = new Map<string, number>();
const ERROR_THROTTLE_MS = 60_000;

export function reportError(err: Error, context?: ErrorContext): void {
  if (!enabled) return;
  const now = Date.now();
  const last = errorThrottleMap.get(err.message);
  if (last && now - last < ERROR_THROTTLE_MS) return;
  errorThrottleMap.set(err.message, now);
  const clean = context ? (sanitize(context) as ErrorContext) : undefined;
  currentReporter.captureException(err, clean);
}

/** 上报事件 */
export function reportEvent(name: string, data?: Record<string, unknown>): void {
  if (!enabled) return;
  const clean = data ? (sanitize(data) as Record<string, unknown>) : undefined;
  currentReporter.captureEvent(name, clean);
}

// ─── Sentry Reporter ───────────────────────────────────────────────

const SENTRY_DSN_KEY = "ssh-echo-sentry-dsn";
let sentryInitialized = false;

/**
 * SentryReporter — 将 captureException / captureEvent 转发到 Sentry SDK。
 * 调用 initSentry() 后自动注册为当前 reporter。
 */
class SentryReporter implements Reporter {
  captureException(err: Error, context?: ErrorContext): void {
    Sentry.captureException(err, {
      extra: context,
    });
  }
  captureEvent(name: string, data?: Record<string, unknown>): void {
    Sentry.captureEvent({
      message: name,
      extra: data,
    });
  }
}

/** 初始化 Sentry SDK 并注册 SentryReporter */
export function initSentry(dsn: string): void {
  if (!enabled || !dsn || sentryInitialized) return;
  Sentry.init({
    dsn,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.1,
    beforeSend: (event) => (enabled ? event : null),
    beforeSendTransaction: (event) => (enabled ? event : null),
    release: import.meta.env.VITE_APP_VERSION ?? "0.1.0",
  });
  sentryInitialized = true;
  setReporter(new SentryReporter());
  logger.info("[telemetry] Sentry initialized");
}

/** 保存 DSN 到 localStorage 并初始化 */
export function setSentryDsn(dsn: string): void {
  if (typeof localStorage !== "undefined") {
    if (dsn) localStorage.setItem(SENTRY_DSN_KEY, dsn);
    else localStorage.removeItem(SENTRY_DSN_KEY);
  }
  if (dsn) initSentry(dsn);
}

/** 读取已保存的 DSN */
export function getSentryDsn(): string {
  return typeof localStorage !== "undefined"
    ? localStorage.getItem(SENTRY_DSN_KEY) ?? ""
    : "";
}
