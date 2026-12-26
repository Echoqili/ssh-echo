import { create } from "zustand";
import {
  extractErrorMessage,
  mcpApi,
  parseMcpPolicyError,
  sshApi,
  type McpTool,
  type McpServerStatus,
  type McpServerConfig,
  type McpCallResult,
  type McpSecurityConfig,
  type McpPolicyError,
  type PolicyEvaluation,
} from "@/lib/tauri";

interface McpState {
  /** 内置工具目录 */
  tools: McpTool[];
  /** 已连接会话 ID 列表（用于工具调用的 sessionId 选择） */
  sessions: string[];
  /** 外部 MCP 服务器运行状态 */
  status: McpServerStatus | null;
  /** 当前 MCP 安全护栏配置 */
  securityConfig: McpSecurityConfig | null;

  loadingTools: boolean;
  loadingStatus: boolean;
  loadingSessions: boolean;
  loadingSecurity: boolean;
  /** 工具调用中 */
  calling: boolean;
  /** 启动/停止外部服务器中 */
  starting: boolean;
  stopping: boolean;
  /** 保存安全配置中 */
  savingSecurity: boolean;

  /** 最近一次错误（用户可见） */
  error: string | null;
  /** 最近一次结构化策略拦截错误 */
  policyError: McpPolicyError | null;
  /** 最近一次工具调用结果 */
  lastResult: McpCallResult | null;
  /** 最近调用的工具名 */
  lastTool: string | null;

  /** 加载工具目录 */
  loadTools: () => Promise<void>;
  /** 加载外部服务器状态 */
  loadStatus: () => Promise<void>;
  /** 加载已连接会话列表 */
  loadSessions: () => Promise<void>;
  /** 加载 MCP 安全护栏配置 */
  loadSecurityConfig: () => Promise<void>;
  /** 更新 MCP 安全护栏配置 */
  updateSecurityConfig: (security: McpSecurityConfig) => Promise<boolean>;
  /** 纯校验预演（不执行命令、不写审计） */
  evaluatePolicy: (tool: string, params?: Record<string, unknown>) => Promise<PolicyEvaluation | null>;
  /** 调用内置工具（含边界校验） */
  callTool: (name: string, params?: Record<string, unknown>) => Promise<McpCallResult | null>;
  /** 启动外部 MCP 服务器（含前端边界校验） */
  startServer: (config: McpServerConfig) => Promise<void>;
  /** 停止外部 MCP 服务器 */
  stopServer: () => Promise<void>;
  /** 清除错误 */
  clearError: () => void;
}

export const useMcpStore = create<McpState>()((set) => ({
  tools: [],
  sessions: [],
  status: null,
  securityConfig: null,

  loadingTools: false,
  loadingStatus: false,
  loadingSessions: false,
  loadingSecurity: false,
  calling: false,
  starting: false,
  stopping: false,
  savingSecurity: false,

  error: null,
  policyError: null,
  lastResult: null,
  lastTool: null,

  loadTools: async () => {
    set({ loadingTools: true, error: null });
    try {
      const tools = await mcpApi.listTools();
      set({ tools });
    } catch (err) {
      set({ error: extract(err) });
    } finally {
      set({ loadingTools: false });
    }
  },

  loadStatus: async () => {
    set({ loadingStatus: true });
    try {
      const status = await mcpApi.serverStatus();
      set({ status });
    } catch (err) {
      set({ error: extract(err) });
    } finally {
      set({ loadingStatus: false });
    }
  },

  loadSessions: async () => {
    set({ loadingSessions: true });
    try {
      // 后端 ssh_list_sessions 返回 string[]（会话 ID），此处按真实类型使用
      const sessions = (await sshApi.listSessions()) as unknown as string[];
      set({ sessions: Array.isArray(sessions) ? sessions : [] });
    } catch {
      // 无会话或非致命：保持空列表
      set({ sessions: [] });
    } finally {
      set({ loadingSessions: false });
    }
  },

  loadSecurityConfig: async () => {
    set({ loadingSecurity: true });
    try {
      const securityConfig = await mcpApi.getSecurityConfig();
      set({ securityConfig });
    } catch (err) {
      set({ error: extract(err), policyError: parseMcpPolicyError(err) });
    } finally {
      set({ loadingSecurity: false });
    }
  },

  updateSecurityConfig: async (security) => {
    set({ savingSecurity: true, error: null, policyError: null });
    try {
      const securityConfig = await mcpApi.updateSecurityConfig(security);
      set({ securityConfig });
      return true;
    } catch (err) {
      set({ error: extract(err), policyError: parseMcpPolicyError(err) });
      return false;
    } finally {
      set({ savingSecurity: false });
    }
  },

  evaluatePolicy: async (tool, params) => {
    try {
      return await mcpApi.evaluatePolicy(tool, params);
    } catch (err) {
      set({ error: extract(err), policyError: parseMcpPolicyError(err) });
      return null;
    }
  },

  callTool: async (name, params) => {
    if (!name) {
      set({ error: "tool name is required" });
      return null;
    }
    set({ calling: true, error: null, policyError: null, lastTool: name });
    try {
      const result = await mcpApi.callTool(name, params);
      set({ lastResult: result });
      return result;
    } catch (err) {
      set({ error: extract(err), policyError: parseMcpPolicyError(err) });
      return null;
    } finally {
      set({ calling: false });
    }
  },

  startServer: async (config) => {
    // 前端边界校验：命令不能为空
    if (!config.command || !config.command.trim()) {
      set({ error: "server command must not be empty" });
      return;
    }
    set({ starting: true, error: null, policyError: null });
    try {
      const status = await mcpApi.startServer({
        command: config.command.trim(),
        args: config.args ?? [],
        enabled: config.enabled ?? false,
      });
      set({ status });
    } catch (err) {
      set({ error: extract(err), policyError: parseMcpPolicyError(err) });
    } finally {
      set({ starting: false });
    }
  },

  stopServer: async () => {
    set({ stopping: true, error: null });
    try {
      const status = await mcpApi.stopServer();
      set({ status });
    } catch (err) {
      set({ error: extract(err) });
    } finally {
      set({ stopping: false });
    }
  },

  clearError: () => set({ error: null, policyError: null }),
}));

function extract(err: unknown): string {
  return extractErrorMessage(err);
}
