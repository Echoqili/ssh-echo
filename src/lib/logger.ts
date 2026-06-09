/**
 * 极简日志器 — dev 环境输出，生产环境静默
 * 用于替代 console.* 散落调用，统一接入 telemetry
 */
const isDev = import.meta.env.DEV;

export const logger = {
  debug(...args: unknown[]): void {
    if (isDev) console.debug(...args);
  },
  info(...args: unknown[]): void {
    if (isDev) console.info(...args);
  },
  warn(...args: unknown[]): void {
    if (isDev) console.warn(...args);
  },
  error(...args: unknown[]): void {
    if (isDev) console.error(...args);
  },
};
