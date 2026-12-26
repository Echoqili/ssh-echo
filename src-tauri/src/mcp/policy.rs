//! 内置 MCP 安全护栏策略引擎（纯计算，无 I/O 副作用）
//!
//! 对齐 ssh-licco 的多级安全护栏：`Strict` / `Balanced` / `Relaxed`、
//! 全局 rm 硬拦截、灾难性命令硬拦截、远程路径边界与敏感路径保护。

use serde::{Deserialize, Serialize};
use std::fmt;

use crate::config::{McpSecurityConfig, McpSecurityLevel};

/// 策略拦截错误（IPC 结构化载荷，字段 camelCase）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyError {
    pub code: McpPolicyErrorCode,
    pub message: String,
    pub hint: Option<String>,
    /// true 表示硬拦截，不能通过调用参数绕过
    pub hard_block: bool,
}

impl fmt::Display for PolicyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.message, self.code.as_str())
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum McpPolicyErrorCode {
    RmForbidden,
    CatastrophicCommandBlocked,
    CommandNotAllowed,
    ShellMetacharBlocked,
    InvalidRemotePath,
    PathOutOfBounds,
    SensitivePathBlocked,
    BinaryNotAllowed,
}

impl McpPolicyErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::RmForbidden => "rm_forbidden",
            Self::CatastrophicCommandBlocked => "catastrophic_command_blocked",
            Self::CommandNotAllowed => "command_not_allowed",
            Self::ShellMetacharBlocked => "shell_metachar_blocked",
            Self::InvalidRemotePath => "invalid_remote_path",
            Self::PathOutOfBounds => "path_out_of_bounds",
            Self::SensitivePathBlocked => "sensitive_path_blocked",
            Self::BinaryNotAllowed => "binary_not_allowed",
        }
    }
}

const RM_HINT: &str = "请改用受路径保护的 SFTP 删除能力；确需放开 shell 删除时，请由本人在「设置 → MCP 安全」中关闭 forbid_rm_commands 并确认保存";
const CATASTROPHIC_HINT: &str = "该命令属于不可逆的灾难性操作，任何安全级别下均被禁止";
const PATH_HINT: &str = "请调整到允许访问的远端目录，或在「设置 → MCP 安全」中修改 remote_base_dir / sensitivePaths";
const BINARY_HINT: &str = "请在「设置 → MCP 安全」的 allowedServerBinaries 中显式添加该可执行文件";

fn policy_error(
    code: McpPolicyErrorCode,
    message: &str,
    hint: Option<&str>,
    hard_block: bool,
) -> PolicyError {
    PolicyError {
        code,
        message: message.to_string(),
        hint: hint.map(str::to_string),
        hard_block,
    }
}

/// 将命令拆分为 token：空白与常见分隔符/引号均作为边界，便于发现包装绕过
fn tokenize(command: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    for ch in command.chars() {
        if ch.is_whitespace()
            || matches!(
                ch,
                ';' | '&' | '|' | '(' | ')' | '`' | '\'' | '"' | '\n' | '\r' | '\0'
            )
        {
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
        } else {
            current.push(ch);
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn basename(token: &str) -> &str {
    token.rsplit(['/', '\\']).next().unwrap_or(token)
}

fn lower(s: &str) -> String {
    s.to_lowercase()
}

/// 全局 rm 硬拦截：无视 security_level 与任何调用参数
pub fn check_rm_forbidden(command: &str, config: &McpSecurityConfig) -> Result<(), PolicyError> {
    if !config.forbid_rm_commands {
        return Ok(());
    }
    let tokens = tokenize(command);
    for token in &tokens {
        let base = lower(basename(token));
        if matches!(base.as_str(), "rm" | "rmdir" | "unlink") {
            return Err(policy_error(
                McpPolicyErrorCode::RmForbidden,
                "命令包含被禁止的删除操作",
                Some(RM_HINT),
                true,
            ));
        }
    }
    // find ... -delete 模式（按命令分隔符分段，避免跨段误判）
    let lower_cmd = lower(command);
    for segment in lower_cmd.split([';', '&', '|', '\n', '\r']) {
        let seg_tokens = tokenize(segment);
        if seg_tokens.iter().any(|t| basename(t) == "find")
            && seg_tokens.iter().any(|t| t == "-delete" || t == "--delete")
        {
            return Err(policy_error(
                McpPolicyErrorCode::RmForbidden,
                "命令包含被禁止的 find -delete 删除操作",
                Some(RM_HINT),
                true,
            ));
        }
    }
    Ok(())
}

fn starts_with_abs_root(arg: &str) -> bool {
    arg.starts_with('/') || arg.starts_with("\\")
}

fn contains_recursive_force(tokens: &[String]) -> bool {
    let has_recursive = tokens
        .iter()
        .any(|t| t == "-r" || t == "-R" || t == "-rf" || t == "-fr" || t == "--recursive");
    let has_force = tokens
        .iter()
        .any(|t| t == "-f" || t == "-rf" || t == "-fr" || t == "--force");
    has_recursive && has_force
}

/// 灾难性命令硬拦截：所有模式始终生效
pub fn check_catastrophic_commands(command: &str) -> Result<(), PolicyError> {
    let err = || {
        policy_error(
            McpPolicyErrorCode::CatastrophicCommandBlocked,
            "命令命中不可逆的灾难性操作黑名单",
            Some(CATASTROPHIC_HINT),
            true,
        )
    };
    let lower_cmd = lower(command);
    let tokens = tokenize(command);
    let lower_tokens: Vec<String> = tokens.iter().map(|t| lower(t)).collect();

    // rm -rf / 及 /<abs>：即使关闭 forbid_rm_commands 也拦截
    if lower_tokens.iter().any(|t| basename(t) == "rm")
        && contains_recursive_force(&lower_tokens)
        && tokens.iter().any(|t| starts_with_abs_root(t))
    {
        return Err(err());
    }

    // mkfs.<fs>
    if tokens
        .iter()
        .any(|t| lower(basename(t)).starts_with("mkfs."))
    {
        return Err(err());
    }

    // dd if=/dev/(zero|random|urandom) of=/dev/(sd|nvme|hd|vd|mmcblk)
    if lower_tokens.iter().any(|t| basename(t) == "dd") {
        let has_unsafe_if = lower_tokens.iter().any(|t| {
            matches!(
                t.as_str(),
                "if=/dev/zero" | "if=/dev/random" | "if=/dev/urandom"
            )
        });
        let has_disk_of = lower_tokens.iter().any(|t| {
            t.starts_with("of=/dev/sd")
                || t.starts_with("of=/dev/nvme")
                || t.starts_with("of=/dev/hd")
                || t.starts_with("of=/dev/vd")
                || t.starts_with("of=/dev/mmcblk")
        });
        if has_unsafe_if && has_disk_of {
            return Err(err());
        }
    }

    // Fork bomb: :(){ :|:& };:
    if lower_cmd.contains(":(){") && lower_cmd.contains(":|:&") {
        return Err(err());
    }

    // chmod -R (777|000) /
    if lower_tokens.iter().any(|t| basename(t) == "chmod")
        && lower_tokens
            .iter()
            .any(|t| t == "-r" || t == "-R" || t == "--recursive")
        && lower_tokens.iter().any(|t| t == "777" || t == "000")
        && tokens.iter().any(|t| starts_with_abs_root(t))
    {
        return Err(err());
    }

    // 直接重定向覆写裸磁盘设备：> /dev/sd* /dev/nvme*
    if let Some(pos) = lower_cmd.find(">>") {
        let tail = &lower_cmd[pos + 2..];
        if is_raw_disk_device(tail) {
            return Err(err());
        }
    }
    let mut search_from = 0;
    while let Some(rel) = lower_cmd[search_from..].find('>') {
        let pos = search_from + rel;
        let tail = &lower_cmd[pos + 1..];
        if is_raw_disk_device(tail) {
            return Err(err());
        }
        search_from = pos + 1;
    }

    Ok(())
}

fn is_raw_disk_device(tail: &str) -> bool {
    let trimmed = tail.trim_start();
    trimmed.starts_with("/dev/sd")
        || trimmed.starts_with("/dev/nvme")
        || trimmed.starts_with("/dev/hd")
        || trimmed.starts_with("/dev/vd")
        || trimmed.starts_with("/dev/mmcblk")
}

const STRICT_BASE_COMMANDS: &[&str] = &[
    "ls", "pwd", "cat", "head", "tail", "grep", "egrep", "fgrep", "wc", "cut", "sort", "uniq",
    "tr", "uname", "whoami", "id", "uptime", "ps", "free", "df", "du", "stat", "readlink",
    "realpath", "echo", "printf", "true", "false",
];

fn contains_balanced_metachar(command: &str) -> bool {
    let chars = [
        '\n', '\r', ';', '&', '`', '|', '<', '>', '(', ')',
    ];
    command.chars().any(|c| chars.contains(&c))
        || command.contains("$(")
        || command.contains("${")
}

/// 按安全级别校验命令
pub fn validate_command(command: &str, config: &McpSecurityConfig) -> Result<(), PolicyError> {
    let metachar_err = || {
        policy_error(
            McpPolicyErrorCode::ShellMetacharBlocked,
            "命令包含被禁止的 Shell 元字符或拼接",
            Some("请只提交单条命令，避免管道、重定向、命令替换或拼接"),
            false,
        )
    };
    let not_allowed_err = || {
        policy_error(
            McpPolicyErrorCode::CommandNotAllowed,
            "命令不在当前安全级别允许范围内",
            Some("请在「设置 → MCP 安全」中调整安全级别或 extraAllowedCommands"),
            false,
        )
    };

    if command.trim().is_empty() || command.contains('\0') {
        return Err(not_allowed_err());
    }
    check_rm_forbidden(command, config)?;
    check_catastrophic_commands(command)?;

    match config.security_level {
        McpSecurityLevel::Strict => {
            if contains_balanced_metachar(command) || command.contains('$') {
                return Err(metachar_err());
            }
            let tokens = tokenize(command);
            let head = tokens
                .first()
                .map(|t| lower(basename(t)))
                .unwrap_or_default();
            let allowed = STRICT_BASE_COMMANDS.contains(&head.as_str())
                || config
                    .extra_allowed_commands
                    .iter()
                    .any(|item| lower(basename(item.trim())) == head);
            if !allowed {
                return Err(not_allowed_err());
            }
        }
        McpSecurityLevel::Balanced => {
            if contains_balanced_metachar(command) {
                return Err(metachar_err());
            }
            let lower_cmd = lower(command);
            let danger = [
                "killall -9",
                "pkill -9",
                "shutdown now",
                "poweroff -f",
                "reboot -f",
                "init 0",
            ];
            if danger.iter().any(|d| lower_cmd.contains(d)) {
                return Err(policy_error(
                    McpPolicyErrorCode::CatastrophicCommandBlocked,
                    "命令命中高危运维操作黑名单",
                    Some(CATASTROPHIC_HINT),
                    true,
                ));
            }
        }
        McpSecurityLevel::Relaxed => {}
    }
    Ok(())
}

fn normalize_path(path: &str, windows: bool) -> Option<String> {
    let raw = path.trim();
    if raw.is_empty() || raw.contains('\0') || raw.contains('\r') || raw.contains('\n') {
        return None;
    }
    let unix_style = raw.replace('\\', "/");
    // 显式拒绝 .. 路径遍历片段
    if unix_style.split('/').any(|part| part == "..") {
        return None;
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in unix_style.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        parts.push(part);
    }
    let prefix = if unix_style.starts_with('/') {
        "/".to_string()
    } else if windows && unix_style.len() >= 2 && unix_style.as_bytes()[1] == b':' {
        format!("{}/", &unix_style[..2])
    } else {
        String::new()
    };
    Some(format!("{}{}", prefix, parts.join("/")))
}

fn path_eq(a: &str, b: &str, windows: bool) -> bool {
    if windows {
        lower(a) == lower(b)
    } else {
        a == b
    }
}

fn path_within(path: &str, base: &str, windows: bool) -> bool {
    if path_eq(path, base, windows) {
        return true;
    }
    let base_trim = base.trim_end_matches('/');
    let prefix = format!("{}/", base_trim);
    if windows {
        lower(path).starts_with(&lower(&prefix))
    } else {
        path.starts_with(&prefix)
    }
}

/// 校验远端路径（用于 sftp_list_dir 及后续 SFTP 类 MCP 工具）
pub fn validate_remote_path(
    path: &str,
    config: &McpSecurityConfig,
) -> Result<String, PolicyError> {
    let invalid = || {
        policy_error(
            McpPolicyErrorCode::InvalidRemotePath,
            "远端路径格式非法或包含路径遍历",
            Some("请提供不含 .. 与控制字符的绝对路径"),
            false,
        )
    };
    let windows = path.contains('\\')
        || (path.len() >= 2 && path.as_bytes()[1] == b':');
    let normalized = normalize_path(path, windows).ok_or_else(invalid)?;

    // 敏感路径保护（所有级别生效）
    let components: Vec<&str> = normalized.split('/').filter(|s| !s.is_empty()).collect();
    if components.iter().any(|c| lower(c) == ".ssh") {
        return Err(policy_error(
            McpPolicyErrorCode::SensitivePathBlocked,
            "禁止访问包含 .ssh 的敏感路径",
            Some(PATH_HINT),
            true,
        ));
    }
    for sensitive in &config.sensitive_paths {
        let norm_sensitive = normalize_path(sensitive, windows).unwrap_or_else(|| sensitive.clone());
        let sensitive_trim = norm_sensitive.trim_end_matches('/');
        // "/" 仅禁止作为目标本身；其他敏感目录按精确或子路径匹配
        if path_eq(&normalized, sensitive_trim, windows)
            || (!sensitive_trim.is_empty() && path_within(&normalized, sensitive_trim, windows))
        {
            return Err(policy_error(
                McpPolicyErrorCode::SensitivePathBlocked,
                "禁止访问敏感系统路径",
                Some(PATH_HINT),
                true,
            ));
        }
    }

    // remote_base_dir 边界校验（Strict / Balanced）
    if config.security_level != McpSecurityLevel::Relaxed {
        let base = normalize_path(&config.remote_base_dir, windows).ok_or_else(invalid)?;
        if !path_within(&normalized, &base, windows) {
            return Err(policy_error(
                McpPolicyErrorCode::PathOutOfBounds,
                "远端路径超出允许访问的根目录",
                Some(PATH_HINT),
                false,
            ));
        }
    }
    Ok(normalized)
}

/// 外部 MCP 服务器可执行文件白名单校验（由 command 层注入）
pub fn validate_server_binary(
    command: &str,
    config: &McpSecurityConfig,
) -> Result<(), PolicyError> {
    if config.allowed_server_binaries.is_empty() {
        return Ok(());
    }
    let trimmed = command.trim();
    let invalid = || {
        policy_error(
            McpPolicyErrorCode::BinaryNotAllowed,
            "外部 MCP 服务器可执行文件不在白名单内",
            Some(BINARY_HINT),
            true,
        )
    };
    if trimmed.is_empty()
        || trimmed.contains('\0')
        || trimmed.contains('\r')
        || trimmed.contains('\n')
        || trimmed.split(['/', '\\']).any(|p| p == "..")
    {
        return Err(invalid());
    }
    let cmd_base = lower(basename(trimmed));
    let cmd_norm = normalize_path(trimmed, cfg!(windows));
    let windows = cfg!(windows);
    let matched = config.allowed_server_binaries.iter().any(|entry| {
        let entry = entry.trim();
        if entry.is_empty() {
            return false;
        }
        if entry.contains('/') || entry.contains('\\') {
            let entry_norm = normalize_path(entry, windows);
            match (entry_norm, cmd_norm.as_deref()) {
                (Some(e), Some(c)) => path_eq(&e, c, windows),
                _ => false,
            }
        } else {
            path_eq(&lower(entry), &cmd_base, windows)
        }
    });
    if matched {
        Ok(())
    } else {
        Err(invalid())
    }
}

/// 按工具名分发的纯策略判定（供 mcp_call_tool 与 mcp_evaluate_policy 共用）
pub fn evaluate_policy(
    tool: &str,
    params: &serde_json::Value,
    config: &McpSecurityConfig,
) -> Result<(), PolicyError> {
    match tool {
        "ssh_exec" => {
            let command = params
                .get("command")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            validate_command(command, config)
        }
        "sftp_list_dir" => {
            let path = params.get("path").and_then(|v| v.as_str()).unwrap_or("");
            validate_remote_path(path, config).map(|_| ())
        }
        _ => Ok(()),
    }
}

/// 配置合法性校验（用于 config_set / mcp_update_security_config）
pub fn validate_security_config(config: &McpSecurityConfig) -> Result<(), PolicyError> {
    let invalid = || {
        policy_error(
            McpPolicyErrorCode::InvalidRemotePath,
            "MCP 安全配置包含非法条目",
            Some("请检查 remoteBaseDir、sensitivePaths、extraAllowedCommands 与 allowedServerBinaries 是否包含控制字符或空路径"),
            false,
        )
    };
    if config.remote_base_dir.trim().is_empty()
        || config.remote_base_dir.contains('\0')
        || config.remote_base_dir.contains('\r')
        || config.remote_base_dir.contains('\n')
    {
        return Err(invalid());
    }
    for list in [
        &config.sensitive_paths,
        &config.extra_allowed_commands,
        &config.allowed_server_binaries,
    ] {
        for item in list {
            if item.trim().is_empty()
                || item.contains('\0')
                || item.contains('\r')
                || item.contains('\n')
            {
                return Err(invalid());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::AppConfig;

    fn cfg() -> McpSecurityConfig {
        AppConfig::default().mcp_security
    }

    #[test]
    fn rm_forbidden_across_wrappers_and_levels() {
        let mut c = cfg();
        for level in [
            McpSecurityLevel::Strict,
            McpSecurityLevel::Balanced,
            McpSecurityLevel::Relaxed,
        ] {
            c.security_level = level;
            for cmd in [
                "rm -rf foo",
                "/bin/rm -rf foo",
                "sudo rm -rf /tmp/a",
                "xargs rm -f",
                "env rm foo",
                "bash -c \"rm -rf /tmp/a\"",
                "sh -c 'unlink x'",
                "find . -delete",
                "rmdir a",
            ] {
                let err = validate_command(cmd, &c).unwrap_err();
                assert_eq!(err.code, McpPolicyErrorCode::RmForbidden, "cmd={cmd}");
                assert!(err.hard_block);
                assert!(!err.message.contains("rm -rf"));
            }
        }
    }

    #[test]
    fn catastrophic_blocked_even_when_rm_allowed() {
        let mut c = cfg();
        c.forbid_rm_commands = false;
        c.security_level = McpSecurityLevel::Relaxed;
        for cmd in [
            "rm -rf /",
            "rm -rf /etc",
            "rm -rf /*",
            "rm -rf /tmp/cache",
            "mkfs.ext4 /dev/sda1",
            "dd if=/dev/zero of=/dev/sda bs=1M",
            ":(){ :|:& };:",
            "chmod -R 777 /",
            "echo x > /dev/sda",
        ] {
            let err = validate_command(cmd, &c).unwrap_err();
            assert_eq!(
                err.code,
                McpPolicyErrorCode::CatastrophicCommandBlocked,
                "cmd={cmd}"
            );
            assert!(err.hard_block);
        }
        assert!(validate_command("rm -rf cache", &c).is_ok());
    }

    #[test]
    fn strict_whitelist_and_metachars() {
        let mut c = cfg();
        c.security_level = McpSecurityLevel::Strict;
        assert!(validate_command("ls -la", &c).is_ok());
        for cmd in ["ls | head", "ls; id", "python -c 'print(1)'", "bash", "echo ok && whoami"] {
            assert!(validate_command(cmd, &c).is_err(), "cmd={cmd}");
        }
        c.extra_allowed_commands.push("docker".into());
        assert!(validate_command("docker ps", &c).is_ok());
    }

    #[test]
    fn balanced_injection_blocked() {
        let c = cfg();
        assert_eq!(c.security_level, McpSecurityLevel::Balanced);
        assert!(validate_command("docker ps", &c).is_ok());
        for cmd in ["echo ok && whoami", "echo ok\nwhoami", "$(id)", "`id`", "cat /etc/hosts | grep x"] {
            assert!(validate_command(cmd, &c).is_err(), "cmd={cmd}");
        }
    }

    #[test]
    fn remote_path_bounds_and_sensitive() {
        let c = cfg();
        assert_eq!(
            validate_remote_path("/home/deploy/app", &c).unwrap(),
            "/home/deploy/app"
        );
        for path in [
            "/home/user/../etc/passwd",
            "/.ssh/id_rsa",
            "/home/u/.ssh/authorized_keys",
            "/etc/shadow",
            "C:\\Windows\\System32",
            "/home/u\0evil",
            "/var/log/app",
        ] {
            assert!(validate_remote_path(path, &c).is_err(), "path={path}");
        }
        let mut relaxed = c.clone();
        relaxed.security_level = McpSecurityLevel::Relaxed;
        // Relaxed 跳过 remote_base_dir 边界，但敏感路径在所有级别仍拒绝
        assert_eq!(
            validate_remote_path("/tmp/app", &relaxed).unwrap(),
            "/tmp/app"
        );
        assert!(validate_remote_path("/var/log/app", &relaxed).is_err());
        assert!(validate_remote_path("/etc/shadow", &relaxed).is_err());
    }

    #[test]
    fn server_binary_whitelist() {
        let mut c = cfg();
        assert!(validate_server_binary("node", &c).is_ok());
        c.allowed_server_binaries = vec!["node".into(), "C:/tools/mcp.exe".into()];
        assert!(validate_server_binary("/usr/bin/node", &c).is_ok());
        assert!(validate_server_binary("C:/tools/mcp.exe", &c).is_ok());
        assert!(validate_server_binary("python", &c).is_err());
        assert!(validate_server_binary("C:/tools/../evil/mcp.exe", &c).is_err());
    }

    #[test]
    fn evaluate_policy_dispatches_by_tool() {
        let c = cfg();
        let ok = serde_json::json!({"sessionId": "s1", "command": "ls -la"});
        assert!(evaluate_policy("ssh_exec", &ok, &c).is_ok());
        let bad = serde_json::json!({"sessionId": "s1", "command": "rm -rf /tmp/a"});
        assert_eq!(
            evaluate_policy("ssh_exec", &bad, &c).unwrap_err().code,
            McpPolicyErrorCode::RmForbidden
        );
        let bad_path = serde_json::json!({"sessionId": "s1", "path": "/etc/shadow"});
        assert_eq!(
            evaluate_policy("sftp_list_dir", &bad_path, &c)
                .unwrap_err()
                .code,
            McpPolicyErrorCode::SensitivePathBlocked
        );
        assert!(evaluate_policy("ssh_list_sessions", &serde_json::json!({}), &c).is_ok());
    }
}
