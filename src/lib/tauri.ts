/**
 * Tauri API 封装
 * 提供类型安全的前后端调用
 */
import { invoke } from "@tauri-apps/api/core";

// ============= SSH =============

export const sshApi = {
  connect: (config: SshConnectConfig) =>
    invoke<string>("ssh_connect", { config }),
  disconnect: (sessionId: string) =>
    invoke<void>("ssh_disconnect", { sessionId }),
  execute: (sessionId: string, command: string) =>
    invoke<CommandResult>("ssh_execute", { sessionId, command }),
  /** 启动 PTY Shell（实时数据流） */
  startShell: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("ssh_start_shell", { sessionId, cols, rows }),
  /** 向 PTY Shell 写入数据 */
  writeShell: (sessionId: string, data: string) =>
    invoke<void>("ssh_write_shell", { sessionId, data }),
  /** 调整 PTY Shell 大小 */
  resizeShell: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("ssh_resize_shell", { sessionId, cols, rows }),
  listSessions: () => invoke<SshSession[]>("ssh_list_sessions"),
  importFromConfig: () => invoke<HostConfig[]>("ssh_import_config"),
  /** 获取命令补全建议 */
  autocomplete: (query: string, limit = 20) =>
    invoke<Suggestion[]>("ssh_autocomplete", { query, limit }),
  /** 记录命令到历史 */
  recordCommand: (command: string, sessionId?: string) =>
    invoke<void>("ssh_record_command", { command, sessionId }),
  /** 搜索历史 */
  searchHistory: (query: string, limit = 50) =>
    invoke<HistoryEntry[]>("ssh_search_history", { query, limit }),
  /** 列出结构化活动日志 */
  auditList: (filter?: AuditFilter) =>
    invoke<AuditEvent[]>("ssh_audit_list", { filter }),
  /** 清空结构化活动日志 */
  auditClear: () => invoke<void>("ssh_audit_clear"),
  /** 开始终端录制 */
  recordingStart: (sessionId: string) =>
    invoke<TerminalRecordingSummary>("ssh_recording_start", { sessionId }),
  /** 停止终端录制 */
  recordingStop: (sessionId: string) =>
    invoke<TerminalRecording>("ssh_recording_stop", { sessionId }),
  /** 列出终端录制 */
  recordingList: () =>
    invoke<TerminalRecordingSummary[]>("ssh_recording_list"),
  /** 读取终端录制 */
  recordingGet: (recordingId: string) =>
    invoke<TerminalRecording>("ssh_recording_get", { recordingId }),
  /** 删除终端录制 */
  recordingDelete: (recordingId: string) =>
    invoke<void>("ssh_recording_delete", { recordingId }),
  /** 导出终端录制为 asciicast v2 */
  recordingExportAsciicast: (recordingId: string, width = 120, height = 32) =>
    invoke<string>("ssh_recording_export_asciicast", {
      recordingId,
      width,
      height,
    }),
  /** 查询会话是否正在录制 */
  recordingIsActive: (sessionId: string) =>
    invoke<boolean>("ssh_recording_is_active", { sessionId }),
  /** 列出已知主机 */
  listKnownHosts: () => invoke<KnownHost[]>("ssh_list_known_hosts"),
  /** 移除已知主机 */
  removeKnownHost: (host: string, port: number) =>
    invoke<void>("ssh_remove_known_host", { host, port }),
  /** 自动导入其他客户端的连接 */
  autoImport: () => invoke<ImportResult[]>("ssh_auto_import"),
  /** 导入 DBeaver */
  importDbeaver: () => invoke<ImportResult | null>("ssh_import_dbeaver"),
  /** 导入 DataGrip */
  importDatagrip: () => invoke<ImportResult | null>("ssh_import_datagrip"),
  /** 列出端口转发规则 */
  listPortForwards: () => invoke<ForwardRule[]>("ssh_list_port_forwards"),
  /** 创建本地端口转发 */
  addLocalForward: (
    sessionId: string,
    localBind: string,
    remoteHost: string,
    remotePort: number,
  ) =>
    invoke<ForwardRule>("ssh_add_local_forward", {
      sessionId,
      localBind,
      remoteHost,
      remotePort,
    }),
  /** 创建动态 SOCKS5 转发 */
  addDynamicForward: (sessionId: string, localBind: string) =>
    invoke<ForwardRule>("ssh_add_dynamic_forward", { sessionId, localBind }),
  /** 创建远程端口转发 */
  addRemoteForward: (
    sessionId: string,
    remoteBind: string,
    localHost: string,
    localPort: number,
  ) =>
    invoke<ForwardRule>("ssh_add_remote_forward", {
      sessionId,
      remoteBind,
      localHost,
      localPort,
    }),
  /** 停止端口转发 */
  stopPortForward: (ruleId: string) =>
    invoke<void>("ssh_stop_port_forward", { ruleId }),
};

// ============= Connection =============

export const connectionApi = {
  /** 保存加密连接配置 */
  save: (configs: SavedConnection[], masterPassword: string) =>
    invoke<void>("connection_save", { configs, masterPassword }),
  /** 加载加密连接配置 */
  load: (masterPassword: string) =>
    invoke<SavedConnection[]>("connection_load", { masterPassword }),
  /** 检查是否已保存过配置 */
  hasStore: () => invoke<boolean>("connection_has_store"),
};

// ============= Database =============

export const dbApi = {
  /** 建立数据库连接（返回 conn_id） */
  connect: (config: DbConnectionConfig) =>
    invoke<string>("db_connect", { config }),
  /** 测试连接（不写入管理器），返回耗时（毫秒） */
  testConnection: (config: DbConnectionConfig) =>
    invoke<number>("db_test_connection", { config }),
  /** 断开数据库连接 */
  disconnect: (connId: string) => invoke<void>("db_disconnect", { connId }),
  /** 列出所有数据库 */
  listDatabases: (connId: string) =>
    invoke<string[]>("db_list_databases", { connId }),
  /** 列出数据库的表 */
  listTables: (connId: string, database: string) =>
    invoke<TableInfo[]>("db_list_tables", { connId, database }),
  /** 描述表结构 */
  describeTable: (connId: string, database: string, table: string) =>
    invoke<ColumnInfo[]>("db_describe_table", { connId, database, table }),
  /** 执行 SQL（自动判断查询/非查询） */
  execute: (connId: string, sql: string, queryId?: string) =>
    invoke<QueryResult>("db_execute", { connId, sql, queryId }),
  /** 鍙栨秷姝ｅ湪鎵ц鐨?SQL */
  cancelQuery: (queryId: string) =>
    invoke<void>("db_cancel_query", { queryId }),
  /** 列出所有活跃连接 ID */
  listConnections: () => invoke<string[]>("db_list_connections"),

  // ============= SQL History =============
  historyList: (connId?: string) =>
    invoke<SqlHistoryEntry[]>("db_history_list", { connId }),
  historyClear: () => invoke<void>("db_history_clear"),
  historyAdd: (entry: Omit<SqlHistoryEntry, "id">) =>
    invoke<number>("db_history_add", { entry }),
};

// ============= SFTP =============

export const sftpApi = {
  /** 列出目录内容 */
  listDir: (sessionId: string, path: string) =>
    invoke<SftpFileEntry[]>("sftp_list_dir", { sessionId, path }),
  /** 读取文件（返回字节数组） */
  readFile: (sessionId: string, path: string) =>
    invoke<number[]>("sftp_read_file", { sessionId, path }),
  /** 写入文件 */
  writeFile: (sessionId: string, path: string, contents: number[]) =>
    invoke<void>("sftp_write_file", { sessionId, path, contents }),
  /** 创建目录 */
  createDir: (sessionId: string, path: string) =>
    invoke<void>("sftp_create_dir", { sessionId, path }),
  /** 删除文件 */
  removeFile: (sessionId: string, path: string) =>
    invoke<void>("sftp_remove_file", { sessionId, path }),
  /** 删除目录 */
  removeDir: (sessionId: string, path: string) =>
    invoke<void>("sftp_remove_dir", { sessionId, path }),
  /** 重命名文件或目录 */
  rename: (sessionId: string, oldPath: string, newPath: string) =>
    invoke<void>("sftp_rename", { sessionId, oldPath, newPath }),
  /** 修改文件或目录权限 */
  setPermissions: (sessionId: string, path: string, permissions: number) =>
    invoke<void>("sftp_set_permissions", { sessionId, path, permissions }),
};

// ============= Docker =============

export const dockerApi = {
  /** 列出所有容器（包括已停止的） */
  listContainers: (sessionId: string) =>
    invoke<DockerContainer[]>("docker_list_containers", { sessionId }),
  /** 启动容器 */
  startContainer: (sessionId: string, containerId: string) =>
    invoke<void>("docker_start_container", { sessionId, containerId }),
  /** 停止容器 */
  stopContainer: (sessionId: string, containerId: string) =>
    invoke<void>("docker_stop_container", { sessionId, containerId }),
  /** 重启容器 */
  restartContainer: (sessionId: string, containerId: string) =>
    invoke<void>("docker_restart_container", { sessionId, containerId }),
  /** 删除容器（强制） */
  removeContainer: (sessionId: string, containerId: string) =>
    invoke<void>("docker_remove_container", { sessionId, containerId }),
  /** 获取容器日志 */
  containerLogs: (sessionId: string, containerId: string, tail?: number) =>
    invoke<string>("docker_container_logs", { sessionId, containerId, tail }),
  /** 列出镜像 */
  listImages: (sessionId: string) =>
    invoke<DockerImage[]>("docker_list_images", { sessionId }),
  /** 获取容器资源使用统计 */
  containerStats: (sessionId: string, containerId: string) =>
    invoke<DockerContainerStats>("docker_container_stats", { sessionId, containerId }),
  /** 删除镜像 */
  removeImage: (sessionId: string, imageId: string) =>
    invoke<void>("docker_remove_image", { sessionId, imageId }),
  /** 检查远程主机是否安装了 Docker */
  checkAvailable: (sessionId: string) =>
    invoke<boolean>("docker_check_available", { sessionId }),
  /** 获取 Docker 系统信息摘要 */
  systemInfo: (sessionId: string) =>
    invoke<Record<string, unknown>>("docker_system_info", { sessionId }),
};

// ============= Config =============
export const configApi = {
  get: () => invoke<AppConfig>("config_get"),
  set: (config: AppConfig) => invoke<void>("config_set", { config }),
  reset: () => invoke<void>("config_reset"),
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

export interface AppConfig {
  theme: string;
  language: string;
  terminal: {
    fontFamily: string;
    fontSize: number;
    cursorBlink: boolean;
    scrollback: number;
  };
  ssh: {
    defaultTimeout: number;
    keepaliveInterval: number;
    strictHostKeyChecking: boolean;
  };
  security: {
    autoLockMinutes: number;
    requireMasterPassword: boolean;
  };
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

export type DbType = "mysql" | "postgresql" | "sqlite" | "mongodb" | "redis";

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
}
