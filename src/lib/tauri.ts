/**
 * Tauri API 封装
 * 提供类型安全的前后端调用，所有命令默认自动 toast 错误
 */
import { invoke as rawInvoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";

export interface InvokeOptions {
  /** 为 true 时不显示错误 toast（调用方自行处理） */
  silent?: boolean;
  /** 自定义错误前缀 */
  errorMessage?: string;
}

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === "string") return obj.message;
    try {
      return JSON.stringify(obj);
    } catch {
      return "Unknown error";
    }
  }
  return String(err);
}

export function friendlySshError(err: unknown): string {
  const raw = extractErrorMessage(err);
  const msg = raw.toLowerCase();
  if (msg.includes("os error 10060") || msg.includes("timed out") || msg.includes("time out") || msg.includes("没有正确答复") || msg.includes("连接") && msg.includes("超时")) {
    return "连接超时，请检查主机地址、端口和网络是否正常";
  }
  if (msg.includes("connection refused") || msg.includes("os error 10061") || msg.includes("拒绝访问") || msg.includes("actively refused")) {
    return "连接被拒绝，请检查端口是否正确或目标主机是否运行 SSH 服务";
  }
  if (msg.includes("auth") || msg.includes("authentication") || msg.includes("密码") || msg.includes("password")) {
    return "认证失败，请检查用户名、密码或密钥";
  }
  if (msg.includes("host key") || msg.includes("known hosts") || msg.includes("fingerprint")) {
    return "主机密钥验证失败";
  }
  return raw;
}

async function invokeToast<T>(
  cmd: string,
  args?: Record<string, unknown>,
  options?: InvokeOptions,
): Promise<T> {
  try {
    return await rawInvoke<T>(cmd, args);
  } catch (err) {
    if (!options?.silent) {
      const prefix = options?.errorMessage ? `${options.errorMessage}: ` : "";
      const message = extractErrorMessage(err);
      toast.error(`${prefix}${message}`);
    }
    throw err;
  }
}

async function invokeSilent<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  return rawInvoke<T>(cmd, args);
}

/** 监听后端异步错误事件 */
export function listenSshError(
  onError: (payload: {
    id: string;
    message: string;
    details?: Record<string, unknown>;
    timestamp: number;
  }) => void,
): Promise<() => void> {
  return listen("ssh://error", (event) => {
    onError(event.payload as {
      id: string;
      message: string;
      details?: Record<string, unknown>;
      timestamp: number;
    });
  });
}

/** WebView2 进程失败事件（Windows CIG 拦截等） */
export interface WebviewProcessFailure {
  id: string;
  reason: string;
  reasonCode: number;
  kind: string;
  message: string;
  hint: string;
  failureSourceModulePath?: string | null;
  processDescription?: string | null;
  exitCode?: number | null;
  isIntegrityFailure: boolean;
  timestamp: number;
}

export const WEBVIEW_PROCESS_FAILED_EVENT = "ssh://webview-process-failed";

/** 监听 WebView2 进程失败事件 */
export function listenWebviewProcessFailure(
  onFailure: (payload: WebviewProcessFailure) => void,
): Promise<() => void> {
  return listen(WEBVIEW_PROCESS_FAILED_EVENT, (event) => {
    const payload = event.payload as WebviewProcessFailure;
    if (payload && typeof payload.message === "string") {
      onFailure(payload);
    }
  });
}

/** 拉取启动早期（前端监听注册前）缓存的 WebView2 进程失败事件 */
export function getLastWebviewProcessFailure(): Promise<WebviewProcessFailure | null> {
  return invokeSilent<WebviewProcessFailure | null>("webview_health_last_failure");
}

// ============= SSH =============

export const sshApi = {
  connect: (config: SshConnectConfig) =>
    invokeToast<string>("ssh_connect", { config }, { silent: true }),
  disconnect: (sessionId: string) =>
    invokeToast<void>("ssh_disconnect", { sessionId }),
  execute: (sessionId: string, command: string) =>
    invokeToast<CommandResult>("ssh_execute", { sessionId, command }),
  /** 启动 PTY Shell（实时数据流） */
  startShell: (sessionId: string, cols: number, rows: number) =>
    invokeToast<void>("ssh_start_shell", { sessionId, cols, rows }),
  /** 向 PTY Shell 写入数据 */
  writeShell: (sessionId: string, data: string) =>
    invokeToast<void>("ssh_write_shell", { sessionId, data }),
  /** 调整 PTY Shell 大小 */
  resizeShell: (sessionId: string, cols: number, rows: number) =>
    invokeToast<void>("ssh_resize_shell", { sessionId, cols, rows }),
  listSessions: () => invokeToast<SshSession[]>("ssh_list_sessions"),
  /** 重连会话（使用后端保存的 HostConfig 重建连接） */
  reconnect: (sessionId: string) =>
    invokeToast<void>("ssh_reconnect", { sessionId }),
  /** 查询会话详情（含状态） */
  sessionInfo: (sessionId: string) =>
    invokeSilent<SshSessionInfo | null>("ssh_session_info", { sessionId }),
  importFromConfig: () => invokeToast<HostConfig[]>("ssh_import_config"),
  /** 获取命令补全建议 */
  autocomplete: (query: string, limit = 20) =>
    invokeToast<Suggestion[]>("ssh_autocomplete", { query, limit }),
  /** 同步远端 shell 命令到自动补全引擎（连接建立后调用） */
  syncRemoteCommands: (sessionId: string) =>
    invokeToast<number>("ssh_sync_remote_commands", { sessionId }),
  /** 记录命令到历史 */
  recordCommand: (command: string, sessionId?: string) =>
    invokeToast<void>("ssh_record_command", { command, sessionId }),
  /** 搜索历史 */
  searchHistory: (query: string, limit = 50) =>
    invokeToast<HistoryEntry[]>("ssh_search_history", { query, limit }),
  /** 列出结构化活动日志 */
  auditList: (filter?: AuditFilter) =>
    invokeToast<AuditEvent[]>("ssh_audit_list", { filter }),
  /** 清空结构化活动日志 */
  auditClear: () => invokeToast<void>("ssh_audit_clear"),
  /** 开始终端录制 */
  recordingStart: (sessionId: string) =>
    invokeToast<TerminalRecordingSummary>("ssh_recording_start", { sessionId }),
  /** 停止终端录制 */
  recordingStop: (sessionId: string) =>
    invokeToast<TerminalRecording>("ssh_recording_stop", { sessionId }),
  /** 列出终端录制 */
  recordingList: () =>
    invokeToast<TerminalRecordingSummary[]>("ssh_recording_list"),
  /** 读取终端录制 */
  recordingGet: (recordingId: string) =>
    invokeToast<TerminalRecording>("ssh_recording_get", { recordingId }),
  /** 删除终端录制 */
  recordingDelete: (recordingId: string) =>
    invokeToast<void>("ssh_recording_delete", { recordingId }),
  /** 导出终端录制为 asciicast v2 */
  recordingExportAsciicast: (recordingId: string, width = 120, height = 32) =>
    invokeToast<string>("ssh_recording_export_asciicast", {
      recordingId,
      width,
      height,
    }),
  /** 查询会话是否正在录制 */
  recordingIsActive: (sessionId: string) =>
    invokeToast<boolean>("ssh_recording_is_active", { sessionId }),
  /** 列出已知主机 */
  listKnownHosts: () => invokeToast<KnownHost[]>("ssh_list_known_hosts"),
  /** 移除已知主机 */
  removeKnownHost: (host: string, port: number) =>
    invokeToast<void>("ssh_remove_known_host", { host, port }),
  /** 自动导入其他客户端的连接 */
  autoImport: () => invokeToast<ImportResult[]>("ssh_auto_import"),
  /** 导入 DBeaver */
  importDbeaver: () => invokeToast<ImportResult | null>("ssh_import_dbeaver"),
  /** 导入 DataGrip */
  importDatagrip: () => invokeToast<ImportResult | null>("ssh_import_datagrip"),
  /** 导入 MobaXterm */
  importMobaxterm: () => invokeToast<ImportResult | null>("ssh_import_mobaxterm"),
  /** 导入 WinSCP */
  importWinscp: () => invokeToast<ImportResult | null>("ssh_import_winscp"),
  /** 列出端口转发规则 */
  listPortForwards: () => invokeToast<ForwardRule[]>("ssh_list_port_forwards"),
  /** 创建本地端口转发 */
  addLocalForward: (
    sessionId: string,
    localBind: string,
    remoteHost: string,
    remotePort: number,
  ) =>
    invokeToast<ForwardRule>("ssh_add_local_forward", {
      sessionId,
      localBind,
      remoteHost,
      remotePort,
    }),
  /** 创建动态 SOCKS5 转发 */
  addDynamicForward: (sessionId: string, localBind: string) =>
    invokeToast<ForwardRule>("ssh_add_dynamic_forward", { sessionId, localBind }),
  /** 创建远程端口转发 */
  addRemoteForward: (
    sessionId: string,
    remoteBind: string,
    localHost: string,
    localPort: number,
  ) =>
    invokeToast<ForwardRule>("ssh_add_remote_forward", {
      sessionId,
      remoteBind,
      localHost,
      localPort,
    }),
  /** 停止端口转发 */
  stopPortForward: (ruleId: string) =>
    invokeToast<void>("ssh_stop_port_forward", { ruleId }),
};

// ============= Connection =============

export const connectionApi = {
  /** 保存加密连接配置 */
  save: (configs: SavedConnection[], masterPassword: string) =>
    invokeToast<void>("connection_save", { configs, masterPassword }),
  /** 加载加密连接配置 */
  load: (masterPassword: string) =>
    invokeToast<SavedConnection[]>("connection_load", { masterPassword }),
  /** 检查是否已保存过配置 */
  hasStore: () => invokeSilent<boolean>("connection_has_store"),
  /** 导出加密连接配置到文件 */
  export: (configs: SavedConnection[], masterPassword: string, targetPath: string) =>
    invokeToast<void>("connection_export", { configs, masterPassword, targetPath }),
  /** 从文件导入加密连接配置 */
  import: (masterPassword: string, sourcePath: string) =>
    invokeToast<SavedConnection[]>("connection_import", { masterPassword, sourcePath }),
};

// ============= Database =============

export const dbApi = {
  /** 建立数据库连接（返回 conn_id） */
  connect: (config: DbConnectionConfig) =>
    invokeToast<string>("db_connect", { config }),
  /** 测试连接（不写入管理器），返回耗时（毫秒） */
  testConnection: (config: DbConnectionConfig) =>
    invokeToast<number>("db_test_connection", { config }),
  /** 断开数据库连接 */
  disconnect: (connId: string) => invokeToast<void>("db_disconnect", { connId }),
  /** 列出所有数据库 */
  listDatabases: (connId: string) =>
    invokeToast<string[]>("db_list_databases", { connId }),
  /** 列出数据库的表 */
  listTables: (connId: string, database: string) =>
    invokeToast<TableInfo[]>("db_list_tables", { connId, database }),
  /** 描述表结构 */
  describeTable: (connId: string, database: string, table: string) =>
    invokeToast<ColumnInfo[]>("db_describe_table", { connId, database, table }),
  /** 获取整库 ER schema（表结构 + 外键），仅 SQL 库支持 */
  getErSchema: (connId: string, database: string) =>
    invokeSilent<ErSchema>("db_get_er_schema", { connId, database }),
  /** 执行 SQL（自动判断查询/非查询） */
  execute: (connId: string, sql: string, queryId?: string) =>
    invokeToast<QueryResult>("db_execute", { connId, sql, queryId }),
  /** 取消正在执行的 SQL */
  cancelQuery: (queryId: string) =>
    invokeToast<void>("db_cancel_query", { queryId }),
  /** 列出所有活跃连接 ID */
  listConnections: () => invokeToast<string[]>("db_list_connections"),

  // ============= SQL History =============
  historyList: (connId?: string) =>
    invokeToast<SqlHistoryEntry[]>("db_history_list", { connId }),
  historyClear: () => invokeToast<void>("db_history_clear"),
  historyAdd: (entry: Omit<SqlHistoryEntry, "id">) =>
    invokeToast<number>("db_history_add", { entry }),
};

// ============= SFTP =============

export const sftpApi = {
  /** 列出目录内容 */
  listDir: (sessionId: string, path: string) =>
    invokeToast<SftpFileEntry[]>("sftp_list_dir", { sessionId, path }),
  /** 读取文件（返回字节数组，一次性；小文件用） */
  readFile: (sessionId: string, path: string) =>
    invokeToast<number[]>("sftp_read_file", { sessionId, path }),
  /** 写入文件（一次性，小文件用） */
  writeFile: (sessionId: string, path: string, contents: number[]) =>
    invokeToast<void>("sftp_write_file", { sessionId, path, contents }),
  /** 查询文件元信息（size/mtime），不存在时返回 null — 用于断点续传判断 */
  stat: (sessionId: string, path: string) =>
    invokeSilent<SftpFileStat | null>("sftp_stat", { sessionId, path }),
  /** 读取指定范围字节（大文件分块下载） */
  readRange: (sessionId: string, path: string, offset: number, length: number) =>
    invokeSilent<number[]>("sftp_read_range", { sessionId, path, offset, length }),
  /** 在指定 offset 写入块（大文件分块上传/断点续传） */
  writeRange: (
    sessionId: string,
    path: string,
    offset: number,
    mode: "overwrite" | "append",
    data: number[],
  ) => invokeSilent<number>("sftp_write_range", { sessionId, path, offset, mode, data }),
  /** 创建目录 */
  createDir: (sessionId: string, path: string) =>
    invokeToast<void>("sftp_create_dir", { sessionId, path }),
  /** 删除文件 */
  removeFile: (sessionId: string, path: string) =>
    invokeToast<void>("sftp_remove_file", { sessionId, path }),
  /** 删除目录 */
  removeDir: (sessionId: string, path: string) =>
    invokeToast<void>("sftp_remove_dir", { sessionId, path }),
  /** 重命名文件或目录 */
  rename: (sessionId: string, oldPath: string, newPath: string) =>
    invokeToast<void>("sftp_rename", { sessionId, oldPath, newPath }),
  /** 修改文件或目录权限 */
  setPermissions: (sessionId: string, path: string, permissions: number) =>
    invokeToast<void>("sftp_set_permissions", { sessionId, path, permissions }),
};

// ============= Docker =============

export const dockerApi = {
  /** 列出所有容器（包括已停止的） */
  listContainers: (sessionId: string) =>
    invokeToast<DockerContainer[]>("docker_list_containers", { sessionId }),
  /** 启动容器 */
  startContainer: (sessionId: string, containerId: string) =>
    invokeToast<void>("docker_start_container", { sessionId, containerId }),
  /** 停止容器 */
  stopContainer: (sessionId: string, containerId: string) =>
    invokeToast<void>("docker_stop_container", { sessionId, containerId }),
  /** 重启容器 */
  restartContainer: (sessionId: string, containerId: string) =>
    invokeToast<void>("docker_restart_container", { sessionId, containerId }),
  /** 删除容器（强制） */
  removeContainer: (sessionId: string, containerId: string) =>
    invokeToast<void>("docker_remove_container", { sessionId, containerId }),
  /** 获取容器日志 */
  containerLogs: (sessionId: string, containerId: string, tail?: number) =>
    invokeToast<string>("docker_container_logs", { sessionId, containerId, tail }),
  /** 列出镜像 */
  listImages: (sessionId: string) =>
    invokeToast<DockerImage[]>("docker_list_images", { sessionId }),
  /** 获取容器资源使用统计 */
  containerStats: (sessionId: string, containerId: string) =>
    invokeToast<DockerContainerStats>("docker_container_stats", { sessionId, containerId }),
  /** 删除镜像 */
  removeImage: (sessionId: string, imageId: string) =>
    invokeToast<void>("docker_remove_image", { sessionId, imageId }),
  /** 检查远程主机是否安装了 Docker */
  checkAvailable: (sessionId: string) =>
    invokeToast<boolean>("docker_check_available", { sessionId }),
  /** 获取 Docker 系统信息摘要 */
  systemInfo: (sessionId: string) =>
    invokeToast<Record<string, unknown>>("docker_system_info", { sessionId }),
};

// ============= Monitor =============
export interface SystemMetrics {
  timestamp: number;
  cpuPercent: number;
  memoryUsed: number;
  memoryTotal: number;
  diskUsed: number;
  diskTotal: number;
  networkRx: number;
  networkTx: number;
  loadAvg: [number, number, number];
  uptime: number;
  hostname?: string;
}

export const monitorApi = {
  /** 采集一次服务器指标（CPU / MEM / DISK / NET） */
  collectMetrics: (sessionId: string) =>
    invokeSilent<SystemMetrics>("monitor_collect_metrics", { sessionId }),
};

// ============= MCP =============

/** 一个暴露给 AI 助手调用的 MCP 工具描述 */
export interface McpTool {
  name: string;
  description: string;
  category: string;
  /** JSON Schema 描述的入参结构 */
  inputSchema: Record<string, unknown>;
}

/** 外部 MCP 服务器配置 */
export interface McpServerConfig {
  command: string;
  args?: string[];
  enabled?: boolean;
}

/** 外部 MCP 服务器运行状态 */
export interface McpServerStatus {
  running: boolean;
  pid?: number;
  command?: string;
  lastError?: string;
  startedAt?: number;
}

/** 一次工具调用的返回结果 */
export interface McpCallResult {
  /** 结构化返回内容 */
  content: unknown;
  /** 工具是否以"业务错误"结束（如命令非零退出） */
  isError: boolean;
}

export const mcpApi = {
  /** 列出内置 MCP 工具目录 */
  listTools: () => invokeSilent<McpTool[]>("mcp_list_tools"),
  /** 调用一个内置 MCP 工具（分发到已连接 SSH 会话） */
  callTool: (name: string, params?: Record<string, unknown>) =>
    invokeSilent<McpCallResult>("mcp_call_tool", { name, params }),
  /** 查询外部 MCP 服务器状态 */
  serverStatus: () => invokeSilent<McpServerStatus>("mcp_server_status"),
  /** 启动外部 MCP 服务器 */
  startServer: (config: McpServerConfig) =>
    invokeToast<McpServerStatus>("mcp_start_server", { config }),
  /** 停止外部 MCP 服务器（幂等） */
  stopServer: () => invokeToast<McpServerStatus>("mcp_stop_server"),
  /** 读取 MCP 安全护栏配置 */
  getSecurityConfig: () => invokeSilent<McpSecurityConfig>("mcp_get_security_config"),
  /** 更新 MCP 安全护栏配置（原子落盘） */
  updateSecurityConfig: (security: McpSecurityConfig) =>
    invokeSilent<McpSecurityConfig>("mcp_update_security_config", { security }),
  /** 纯校验预演：不执行命令、不写审计 */
  evaluatePolicy: (tool: string, params?: Record<string, unknown>) =>
    invokeSilent<PolicyEvaluation>("mcp_evaluate_policy", { tool, params }),
};

// ============= Config =============
export const configApi = {
  get: () => invokeToast<AppConfig>("config_get"),
  set: (config: AppConfig) => invokeToast<void>("config_set", { config }),
  reset: () => invokeToast<void>("config_reset"),
  /** 打开日志目录 */
  openLogDir: () => invokeToast<string>("open_log_dir"),
};

// ============= Keychain =============
export const keychainApi = {
  setMasterPassword: (password: string) =>
    invokeToast<void>("keychain_set_master_password", { password }),
  getMasterPassword: () =>
    invokeSilent<string | null>("keychain_get_master_password"),
  hasMasterPassword: () =>
    invokeSilent<boolean>("keychain_has_master_password"),
  deleteMasterPassword: () =>
    invokeToast<void>("keychain_delete_master_password"),
};

// ============= SSH Keys =============
export const sshKeyApi = {
  /** 列出所有已管理的 SSH 密钥（仅元数据） */
  list: () => invokeSilent<SshKey[]>("ssh_key_list"),
  /** 导入（注册）一个已存在的私钥文件；passphrase 仅用于解析验证，不落盘 */
  import: (name: string, path: string, passphrase?: string) =>
    invokeToast<SshKey>("ssh_key_import", { name, path, passphrase }),
  /** 测试私钥文件能否解析（不持久化） */
  test: (path: string, passphrase?: string) =>
    invokeToast<SshKeyInfo>("ssh_key_test", { path, passphrase }),
  /** 删除已管理的密钥（仅移除元数据，不删除私钥文件） */
  delete: (id: string) => invokeToast<boolean>("ssh_key_delete", { id }),
};

// ============= Types =============

export interface SshConnectConfig {
  name: string;
  host: string;
  port: number;
  user: string;
  auth_method: "password" | "publickey" | "agent";
  password?: string;
  identity_file?: string;
  identity_passphrase?: string;
  timeout?: number;
}

export interface SshSession {
  id: string;
  host: string;
  username: string;
  status: string;
  createdAt: number;
}

/** 会话详情（含状态，由后端 SessionInfo 序列化） */
export interface SshSessionInfo {
  id: string;
  host: string;
  username: string;
  status: string;
  createdAt: number;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

export interface HostConfig {
  name: string;
  host: string;
  port: number;
  user: string;
  authMethod?: "password" | "publickey" | "agent";
  identityFile?: string;
}

export type McpSecurityLevel = "strict" | "balanced" | "relaxed";

export interface McpSecurityConfig {
  securityLevel: McpSecurityLevel;
  forbidRmCommands: boolean;
  extraAllowedCommands: string[];
  remoteBaseDir: string;
  sensitivePaths: string[];
  auditMcpCalls: boolean;
  allowedServerBinaries: string[];
}

export type McpPolicyErrorCode =
  | "rm_forbidden"
  | "catastrophic_command_blocked"
  | "command_not_allowed"
  | "shell_metachar_blocked"
  | "invalid_remote_path"
  | "path_out_of_bounds"
  | "sensitive_path_blocked"
  | "binary_not_allowed";

/** 与后端 Error::McpPolicy / PolicyError 扁平序列化形状一致 */
export interface McpPolicyError {
  type: "McpPolicy";
  code: McpPolicyErrorCode;
  message: string;
  hint?: string | null;
  hardBlock: boolean;
}

export interface PolicyEvaluation {
  allowed: boolean;
  error?: McpPolicyError;
}

/** 从 IPC 异常中识别结构化策略拦截错误 */
export function parseMcpPolicyError(err: unknown): McpPolicyError | null {
  if (!err || typeof err !== "object") return null;
  const obj = err as Record<string, unknown>;
  if (obj.type !== "McpPolicy" || typeof obj.code !== "string" || typeof obj.message !== "string") {
    return null;
  }
  return {
    type: "McpPolicy",
    code: obj.code as McpPolicyErrorCode,
    message: obj.message,
    hint: typeof obj.hint === "string" ? obj.hint : null,
    hardBlock: obj.hardBlock === true,
  };
}

export interface AppConfig {
  theme: string;
  language: string;
  terminal: {
    fontFamily: string;
    fontSize: number;
    cursorBlink: boolean;
    scrollback: number;
    shell: string;
  };
  ssh: {
    defaultTimeout: number;
    keepaliveInterval: number;
    strictHostKeyChecking: boolean;
    compression: boolean;
  };
  security: {
    passwordCipher: string;
    autoLockMinutes: number;
    requireMasterPassword: boolean;
  };
  ui: {
    showSidebar: boolean;
    showStatusbar: boolean;
    tabPosition: string;
    accentColor: string;
  };
  mcpSecurity: McpSecurityConfig;
}

export interface Suggestion {
  text: string;
  description?: string;
  source: "history" | "builtin" | "remoteshell" | "filepath";
  score: number;
  frequency: number;
}

export interface HistoryEntry {
  id: string;
  sessionId: string;
  host: string;
  command: string;
  timestamp: string;
  exitCode: number;
}

export type AuditCategory =
  | "connection"
  | "command"
  | "shell"
  | "file"
  | "database"
  | "security"
  | "system";

export type AuditStatus = "started" | "success" | "failure" | "info";

export interface AuditEvent {
  id: number;
  timestamp: number;
  category: AuditCategory;
  action: string;
  status: AuditStatus;
  sessionId?: string;
  host?: string;
  username?: string;
  summary: string;
  details?: Record<string, unknown>;
  durationMs?: number;
}

export interface AuditFilter {
  sessionId?: string;
  category?: AuditCategory;
  status?: AuditStatus;
  query?: string;
  limit?: number;
}

export type RecordingStatus = "active" | "completed";

export interface RecordingFrame {
  offsetMs: number;
  stream: "output";
  data: string;
}

export interface TerminalRecordingSummary {
  id: string;
  sessionId: string;
  host: string;
  username: string;
  startedAt: number;
  endedAt?: number;
  durationMs: number;
  bytes: number;
  frameCount: number;
  status: RecordingStatus;
}

export interface TerminalRecording extends TerminalRecordingSummary {
  frames: RecordingFrame[];
}

export interface KnownHost {
  host: string;
  port: number;
  keyType: string;
  publicKey: string;
  fingerprintSha256: string;
  addedAt: number;
}

export interface ImportResult {
  source: "ssh-config" | "dbeaver" | "datagrip" | "mobaxterm" | "winscp";
  hosts: SshConnectConfig[];
  errors: string[];
  totalFound: number;
}

// ============= Database Types =============

export type DbType =
  | "mysql"
  | "postgresql"
  | "oscar"
  | "sqlite"
  | "mongodb"
  | "redis"
  | "influxdb"
  | "oracle";

/** ER 图：单表列 */
export interface ErColumn {
  name: string;
  dataType: string;
  isPrimaryKey: boolean;
}

/** ER 图：单表 */
export interface ErTable {
  name: string;
  columns: ErColumn[];
}

/** ER 图：外键关系（from → to） */
export interface ErForeignKey {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
}

/** ER 图：整库 schema（仅 SQL 库可获取） */
export interface ErSchema {
  database: string;
  tables: ErTable[];
  foreignKeys: ErForeignKey[];
}

/** SSH 隧道配置（用于通过跳板机连接内网 DB） */
export interface SshTunnelConfig {
  /** 已连接的 SSH 会话 ID */
  sshSessionId: string;
  /** 内网数据库主机 */
  remoteHost: string;
  /** 内网数据库端口 */
  remotePort: number;
}

/** 数据库连接配置 */
export interface DbConnectionConfig {
  name: string;
  dbType: DbType;
  host: string;
  port: number;
  username: string;
  password?: string;
  database?: string;
  /** 可选 SSH 隧道 */
  sshTunnel?: SshTunnelConfig;
}

/** 数据库表信息 */
export interface TableInfo {
  name: string;
  schema?: string;
  tableType: string;
  rows?: number;
}

/** 数据库列信息 */
export interface ColumnInfo {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  defaultValue?: string;
}

/** SQL 执行结果 */
export interface QueryResult {
  columns: string[];
  rows: Array<Array<string | number | boolean | null>>;
  affectedRows: number;
  executionTimeMs: number;
  isQuery: boolean;
  lastInsertId?: number;
  warning?: string;
}

/** SQL 执行历史条目 */
export interface SqlHistoryEntry {
  id: number;
  connId: string;
  sql: string;
  summary: string;
  executionTimeMs: number;
  /** Unix 毫秒 */
  executedAt: number;
  isQuery: boolean;
  success: boolean;
  error?: string;
  rowCount: number;
}

// ============= SFTP Types =============

/** SFTP 文件条目 */
export interface SftpFileEntry {
  name: string;
  path: string;
  size: number;
  isDir: boolean;
  /** Unix 秒 */
  modified: number;
  /** 八进制权限字符串，如 "755" */
  permissions: string;
}

/** P2-2：SFTP 文件元信息（用于断点续传检测已上传字节数） */
export interface SftpFileStat {
  size: number;
  modified: number;
  isDir: boolean;
  permissions: string;
}

// ============= Docker Types =============

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  status: string;
  state: string;
  ports: string[];
  created: number;
}

export interface DockerImage {
  id: string;
  repository: string;
  tag: string;
  size: string;
  created: number;
}

export interface DockerContainerStats {
  containerId: string;
  name: string;
  cpuPercent: number;
  memUsage: string;
  memPercent: number;
  netIo: string;
  blockIo: string;
  pids: number;
}

// ============= Port Forward Types =============

export type ForwardKind = "local" | "remote" | "dynamic";

export interface ForwardRule {
  id: string;
  kind: ForwardKind;
  localAddr: string;
  remoteAddr: string;
  sessionId: string;
  active: boolean;
}

// ============= Connection Types =============

export interface SavedConnection {
  id: string;
  name: string;
  host: string;
  port: number;
  user: string;
  authMethod: "password" | "publickey" | "agent";
  password?: string;
  identityFile?: string;
  passphrase?: string;
  tags: string[];
  groupId?: string | null;
  favorite?: boolean;
}

// ============= SSH Key Types =============

/** 已管理的 SSH 密钥（元数据，不含私钥本体） */
export interface SshKey {
  id: string;
  name: string;
  /** ed25519 / rsa-sha2-512 / ecdsa-sha2-nistp256 等 */
  keyType: string;
  /** SHA256:base64 格式指纹 */
  fingerprint: string;
  /** 私钥文件路径（原位引用，不复制） */
  path: string;
  /** OpenSSH 格式公钥文本（"ssh-ed25519 AAAA... comment"） */
  publicKey: string;
  /** 私钥是否需要 passphrase */
  hasPassphrase: boolean;
  /** 密钥长度（bits） */
  bits?: number | null;
  /** 注释（公钥末尾 comment 字段） */
  comment?: string | null;
  addedAt: number;
}

/** 解析私钥文件得到的瞬时信息（不持久化） */
export interface SshKeyInfo {
  keyType: string;
  fingerprint: string;
  publicKey: string;
  hasPassphrase: boolean;
  bits?: number | null;
  comment?: string | null;
}
