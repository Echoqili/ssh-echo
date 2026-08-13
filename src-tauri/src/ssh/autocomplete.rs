//! 命令自动补全引擎（多源融合）
//!
//! 设计理念（与竞品对比优化）：
//! - 不同于 zsh-autosuggestions：无需任何外部依赖
//! - 不同于 fish：Rust 性能，零拷贝字符串
//! - 不同于 Xshell 内置：开源 + 跨平台 + 可扩展
//!
//! 补全来源（按优先级）：
//! 1. 本地历史（频率 + 最近使用）
//! 2. 内置常用命令（300+ shell 工具）
//! 3. 文件路径（远程 PWD 缓存）
//! 4. 远程 Shell 内置（通过 `compgen -c` 按需查询）

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// 补全建议
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Suggestion {
    pub text: String,
    pub description: Option<String>,
    pub source: SuggestionSource,
    /// 匹配得分（越高越相关）
    pub score: u32,
    /// 使用频率
    pub frequency: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum SuggestionSource {
    /// 历史命令
    History,
    /// 内置常用命令
    Builtin,
    /// 远程 shell
    RemoteShell,
    /// 文件路径
    FilePath,
}

/// 历史记录
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub command: String,
    pub frequency: u32,
    #[serde(default)]
    pub last_used: u64,
}

pub struct AutocompleteEngine {
    /// 本地历史：command -> (frequency, last_used_ts)
    history: HashMap<String, HistoryEntry>,
    /// 远程 shell 命令缓存
    remote_commands: Vec<String>,
    /// 远程 PWD（用于文件补全）
    remote_pwd: String,
    /// 最近一次看到的 PWD 下的文件列表（用于启发式路径补全）
    remote_files: Vec<String>,
    /// 内置常用命令（启动时加载）
    builtin_commands: &'static [&'static str],
}

impl Default for AutocompleteEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl AutocompleteEngine {
    pub fn new() -> Self {
        Self {
            history: HashMap::new(),
            remote_commands: Vec::new(),
            remote_pwd: "~".to_string(),
            remote_files: Vec::new(),
            builtin_commands: builtin_commands(),
        }
    }

    /// 记录命令使用
    pub fn record(&mut self, cmd: &str) {
        let entry = self.history.entry(cmd.to_string()).or_insert(HistoryEntry {
            command: cmd.to_string(),
            frequency: 0,
            last_used: 0,
        });
        entry.frequency = entry.frequency.saturating_add(1);
        entry.last_used = current_timestamp();
    }

    /// 同步远程 shell 命令（通过 `compgen -c` 获取）
    pub fn set_remote_commands(&mut self, cmds: Vec<String>) {
        self.remote_commands = cmds;
    }

    /// 同步远程 PWD
    pub fn set_remote_pwd(&mut self, pwd: String) {
        self.remote_pwd = pwd;
    }

    /// 同步远程目录文件列表（来自终端 OSC7 或手动 ls 缓存，用于路径补全）
    pub fn set_remote_files(&mut self, files: Vec<String>) {
        self.remote_files = files;
    }

    /// 当前已缓存的远程命令数量（用于同步回执）
    pub fn remote_commands_len(&self) -> usize {
        self.remote_commands.len()
    }

    /// 解析 `compgen -c` 的原始输出，返回去重、限长的命令名列表。
///
/// - 逐行 trim 并跳过空行；
/// - 用 HashSet 去重；
/// - 超过 `max` 的条目丢弃（避免极端环境下命令爆炸）。
pub fn parse_compgen_output(raw: &str, max: usize) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for line in raw.lines() {
        let c = line.trim();
        if c.is_empty() {
            continue;
        }
        if seen.insert(c.to_string()) && out.len() < max {
            out.push(c.to_string());
        }
    }
    out
}

    /// 加载历史
    pub fn load_history(&mut self, entries: Vec<HistoryEntry>) {
        for e in entries {
            self.history.insert(e.command.clone(), e);
        }
    }

    /// 导出历史（用于持久化）
    pub fn export_history(&self) -> Vec<HistoryEntry> {
        let mut entries: Vec<_> = self.history.values().cloned().collect();
        entries.sort_by_key(|a| std::cmp::Reverse(a.frequency));
        entries
    }

    /// 获取补全建议（P2-4 增强：按 token 切分，区分命令 / 参数 / 路径）
    ///
    /// - 输入前缀为空：返回最近历史
    /// - 第 0 个 token 还在输入 → 命令补全（历史 + 内置 + 远程）
    /// - 第 >=1 个 token 正在输入 → 常用 flag 选项（如果有匹配命令） + 路径补全启发式
    ///
    /// 排序优先级（分数越高越靠前）：
    /// - 完全匹配：+10000
    /// - 前缀匹配：+1000
    /// - 子串匹配：+100
    /// - 模糊匹配：+10
    /// - 历史频率：+freq/10
    pub fn suggest(&self, query: &str, limit: usize) -> Vec<Suggestion> {
        if query.is_empty() {
            return self.recent(limit);
        }

        // 切分 token（简单 shell 切分：单/双引号 + 空格）
        let tokens = split_tokens(query);
        // 用户是否刚敲了空格，最后一个 token 为空（光标处于空格后等待新 token）
        let trailing_space = query.ends_with(' ');
        let (cursor_token, token_index) = if trailing_space {
            ("", tokens.len())
        } else {
            match tokens.last() {
                Some(t) => (t.as_str(), tokens.len().saturating_sub(1)),
                None => ("", 0),
            }
        };

        let mut results: Vec<Suggestion> = Vec::new();
        let q = cursor_token.to_lowercase();

        if token_index == 0 {
            // 命令补全（与之前逻辑一致，但匹配当前 cursor_token）
            self.push_command_suggestions(&q, &mut results);
        } else {
            // 参数/路径补全：先追加 command flags，再追加 path 候选
            let cmd = tokens.first().map(|s| s.as_str()).unwrap_or("");
            self.push_flag_suggestions(cmd, &q, &mut results);
            // 路径启发式：基于 remote_files 缓存 + 前缀目录展开
            self.push_path_suggestions(cursor_token, &mut results);
            // 远程 shell 命令在参数位置不需要；但如果完全没候选项，也可能想重复命令，所以不再加
        }

        // 去重（保留最高分）
        results.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| b.frequency.cmp(&a.frequency)));
        let mut seen = std::collections::HashSet::new();
        results.retain(|s| seen.insert(s.text.clone()));

        results.truncate(limit);
        results
    }

    /// 第 0 位 token 命令补全
    fn push_command_suggestions(&self, q: &str, results: &mut Vec<Suggestion>) {
        // 1. 历史匹配（整行历史）
        for (cmd, entry) in &self.history {
            // 只对"命令名"部分匹配（取首个 token）
            let cmd_head = cmd.split_whitespace().next().unwrap_or(cmd);
            if let Some(score) = match_score(q, &cmd_head.to_lowercase()) {
                let s = score + (entry.frequency / 10).min(100);
                results.push(Suggestion {
                    text: cmd_head.to_string(),
                    description: Some(format!("history ×{}", entry.frequency)),
                    source: SuggestionSource::History,
                    score: s,
                    frequency: entry.frequency,
                });
            }
        }

        // 2. 内置命令匹配
        for cmd in self.builtin_commands {
            if let Some(score) = match_score(q, &cmd.to_lowercase()) {
                results.push(Suggestion {
                    text: cmd.to_string(),
                    description: Some(builtin_description(cmd).to_string()),
                    source: SuggestionSource::Builtin,
                    score,
                    frequency: 0,
                });
            }
        }

        // 3. 远程 shell 命令匹配
        for cmd in &self.remote_commands {
            if let Some(score) = match_score(q, &cmd.to_lowercase()) {
                results.push(Suggestion {
                    text: cmd.clone(),
                    description: Some("remote".into()),
                    source: SuggestionSource::RemoteShell,
                    score,
                    frequency: 0,
                });
            }
        }
    }

    /// 参数 flag 补全（基于内置常用命令的 flags 表）
    fn push_flag_suggestions(&self, cmd: &str, q: &str, results: &mut Vec<Suggestion>) {
        for (flag, desc) in builtin_flags(cmd) {
            if q.is_empty() || match_score(q, &flag.to_lowercase()).is_some() {
                // q 非空时用精确分数；空时给固定分（按顺序）
                let score = if q.is_empty() {
                    500_u32.saturating_sub(results.len() as u32)
                } else {
                    match_score(q, &flag.to_lowercase()).unwrap_or(0)
                };
                results.push(Suggestion {
                    text: flag.to_string(),
                    description: Some(desc.to_string()),
                    source: SuggestionSource::Builtin,
                    score,
                    frequency: 0,
                });
            }
        }
    }

    /// 路径补全：基于 remote_files 缓存（终端里从 OSC7 / ls 主动塞进来）
    /// 支持以 "/" 分隔逐级前缀匹配
    fn push_path_suggestions(&self, prefix: &str, results: &mut Vec<Suggestion>) {
        if self.remote_files.is_empty() && prefix.is_empty() {
            return;
        }

        // 分离目录前缀与待补全段（"a/b/foo" → dir="a/b/", last="foo"）
        let (dir_prefix, last_segment) = match prefix.rfind('/') {
            Some(i) => (&prefix[..=i], &prefix[i + 1..]),
            None => ("", prefix),
        };

        // 候选：统一使用 Vec<String> 所有权，避免临时引用问题
        let mut candidates: Vec<String> = if dir_prefix.is_empty() {
            self.remote_files
                .iter()
                .filter_map(|f| {
                    let s = f.strip_prefix('/').unwrap_or(f);
                    let first = match s.find('/') {
                        Some(i) => &s[..i],
                        None => s,
                    };
                    if first.is_empty() {
                        None
                    } else {
                        Some(first.to_string())
                    }
                })
                .collect()
        } else {
            self.remote_files
                .iter()
                .filter_map(|f| {
                    let s = f.strip_prefix('/').unwrap_or(f);
                    let d = dir_prefix.strip_prefix('/').unwrap_or(dir_prefix);
                    s.strip_prefix(d).and_then(|rest| {
                        let rest = rest.strip_prefix('/').unwrap_or(rest);
                        let seg = match rest.find('/') {
                            Some(i) => &rest[..i],
                            None => rest,
                        };
                        if seg.is_empty() {
                            None
                        } else {
                            Some(seg.to_string())
                        }
                    })
                })
                .collect()
        };
        candidates.sort();
        candidates.dedup();

        let q = last_segment.to_lowercase();
        for (i, cand) in candidates.iter().enumerate() {
            let matched = if q.is_empty() {
                Some(300_u32.saturating_sub(i as u32))
            } else {
                match_score(&q, &cand.to_lowercase())
            };
            if let Some(score) = matched {
                let text = format!("{}{}", dir_prefix, cand);
                results.push(Suggestion {
                    text,
                    description: Some("path".into()),
                    source: SuggestionSource::FilePath,
                    score,
                    frequency: 0,
                });
            }
        }
    }

    /// 最近使用的命令
    pub fn recent(&self, limit: usize) -> Vec<Suggestion> {
        let mut entries: Vec<_> = self.history.values().collect();
        entries.sort_by_key(|a| std::cmp::Reverse(a.last_used));
        entries
            .into_iter()
            .take(limit)
            .map(|e| Suggestion {
                text: e.command.clone(),
                description: Some(format!("×{}", e.frequency)),
                source: SuggestionSource::History,
                score: e.frequency,
                frequency: e.frequency,
            })
            .collect()
    }

    /// 文件路径补全（基于缓存的 remote_files 列表）
    pub fn suggest_paths(&self, prefix: &str, limit: usize) -> Vec<Suggestion> {
        let mut results = Vec::new();
        self.push_path_suggestions(prefix, &mut results);
        results.truncate(limit);
        results
    }
}

/// 匹配打分：None = 不匹配
fn match_score(query: &str, candidate: &str) -> Option<u32> {
    if candidate == query {
        return Some(10_000);
    }
    if candidate.starts_with(query) {
        // 前缀匹配：按长度差给分（越短越好）
        let len_diff = (candidate.len() as u32).saturating_sub(query.len() as u32);
        return Some(1_000_u32.saturating_sub(len_diff * 10));
    }
    if candidate.contains(query) {
        // 子串匹配
        return Some(100);
    }
    // 模糊匹配（子序列）
    if fuzzy_match(query, candidate) {
        return Some(10);
    }
    None
}

/// 简单模糊匹配：query 的所有字符按顺序出现在 candidate 中
fn fuzzy_match(query: &str, candidate: &str) -> bool {
    let mut q = query.chars();
    let mut current = q.next();
    for c in candidate.chars() {
        if Some(c) == current {
            current = q.next();
        }
    }
    current.is_none()
}

/// 简单 shell 风格 token 切分：支持单引号 / 双引号 / 反斜杠转义 / ~ 保留
///
/// - 相邻空白视为单个分隔符
/// - 单引号内原样保留
/// - 双引号内保留空格，但允许 `\"` 转义
/// - 其它情况 `\x` 保留为 x
fn split_tokens(input: &str) -> Vec<String> {
    let mut tokens: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut chars = input.chars().peekable();
    let mut quote: Option<char> = None;

    while let Some(c) = chars.next() {
        match (quote, c) {
            (Some('\''), '\'') => quote = None,
            (Some('\''), other) => cur.push(other),
            (Some('"'), '"') => quote = None,
            (Some('"'), '\\') => match chars.peek() {
                Some(&'"') | Some(&'\\') => {
                    cur.push(chars.next().unwrap());
                }
                _ => cur.push('\\'),
            },
            (Some('"'), other) => cur.push(other),
            // 其它 quote 状态（理论上不会走到），退化为按字符追加
            (Some(_), other) => cur.push(other),
            (None, '\'') | (None, '"') => quote = Some(c),
            (None, '\\') => match chars.next() {
                Some(n) => cur.push(n),
                None => cur.push('\\'),
            },
            (None, c) if c.is_whitespace() => {
                if !cur.is_empty() {
                    tokens.push(std::mem::take(&mut cur));
                }
            }
            (None, other) => cur.push(other),
        }
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    tokens
}

/// 20 个常用命令的常用 flags（仅列最高频）
fn builtin_flags(cmd: &str) -> &'static [(&'static str, &'static str)] {
    match cmd {
        "ls" | "ll" | "la" => &[
            ("-l", "long listing"),
            ("-a", "include hidden"),
            ("-h", "human size"),
            ("-la", "long + hidden"),
            ("-R", "recursive"),
            ("-t", "sort by time"),
            ("-S", "sort by size"),
            ("--color=auto", "colorize"),
        ],
        "cd" => &[
            ("~", "home"),
            ("-", "previous"),
            ("..", "parent"),
            ("/", "root"),
        ],
        "grep" | "egrep" | "fgrep" | "rgrep" => &[
            ("-r", "recursive"),
            ("-i", "case-insensitive"),
            ("-n", "line numbers"),
            ("-v", "invert match"),
            ("-l", "filename only"),
            ("-c", "count matches"),
            ("-H", "with filename"),
            ("--include=", "include glob"),
            ("--exclude=", "exclude glob"),
        ],
        "find" => &[
            ("-name", "filename pattern"),
            ("-type f", "files only"),
            ("-type d", "dirs only"),
            ("-maxdepth 1", "depth 1"),
            ("-size +10M", "larger than 10M"),
            ("-mtime -7", "modified <7d"),
            ("-exec", "execute on match"),
            ("-delete", "delete matches"),
        ],
        "cat" => &[
            ("-n", "number lines"),
            ("-A", "show non-printing"),
        ],
        "tail" => &[
            ("-f", "follow"),
            ("-F", "follow by name"),
            ("-n 100", "last 100 lines"),
            ("-n +1", "from line 1"),
        ],
        "head" => &[
            ("-n 20", "first 20 lines"),
            ("-q", "quiet"),
        ],
        "less" | "more" => &[
            ("-N", "show line numbers"),
            ("-S", "no wrap"),
            ("+F", "follow mode"),
        ],
        "ps" => &[
            ("aux", "all processes"),
            ("-ef", "full listing"),
            ("-efH", "with hierarchy"),
            ("-eo pid,cmd", "custom columns"),
        ],
        "top" | "htop" | "btop" => &[],
        "df" => &[
            ("-h", "human readable"),
            ("-T", "show fstype"),
            ("-i", "inodes"),
        ],
        "du" => &[
            ("-sh", "total size"),
            ("-h", "per item human"),
            ("-d 1", "depth 1"),
            ("--max-depth=2", "depth 2"),
        ],
        "chmod" => &[
            ("-R", "recursive"),
            ("+x", "make executable"),
            ("755", "rwxr-xr-x"),
            ("644", "rw-r--r--"),
        ],
        "chown" => &[
            ("-R", "recursive"),
            ("root:root", "user:group"),
        ],
        "tar" => &[
            ("-xzf", "extract .tar.gz"),
            ("-xjf", "extract .tar.bz2"),
            ("-xJf", "extract .tar.xz"),
            ("-czf", "create .tar.gz"),
            ("-tf", "list archive"),
            ("-v", "verbose"),
            ("-C", "change directory"),
        ],
        "ssh" => &[
            ("-p 22", "port"),
            ("-i", "private key"),
            ("-o StrictHostKeyChecking=no", "skip host key check"),
            ("-o UserKnownHostsFile=/dev/null", "don't record host"),
            ("-A", "forward agent"),
            ("-L", "local port forward"),
            ("-R", "remote port forward"),
            ("-D 1080", "socks proxy"),
        ],
        "scp" => &[
            ("-r", "recursive"),
            ("-P 22", "port"),
            ("-i", "private key"),
        ],
        "rsync" => &[
            ("-avzh", "archive verbose human"),
            ("-avzP", "archive + partial progress"),
            ("--delete", "delete missing dest"),
            ("--exclude=", "exclude pattern"),
            ("--dry-run", "dry run"),
            ("-e", "remote shell"),
        ],
        "docker" => &[
            ("ps", "running containers"),
            ("ps -a", "all containers"),
            ("images", "list images"),
            ("logs -f", "follow logs"),
            ("logs --tail 200", "last 200 lines"),
            ("exec -it", "interactive exec"),
            ("run -it --rm", "run temporary"),
            ("build -t", "build tagged"),
            ("cp", "copy file to/from"),
            ("inspect", "show details"),
            ("stop", "stop container"),
            ("rm", "remove container"),
            ("rmi", "remove image"),
            ("system prune -af", "prune all"),
            ("stats", "live stats"),
            ("compose up -d", "compose detached"),
            ("compose logs -f", "compose follow logs"),
            ("compose down", "compose down"),
        ],
        "git" => &[
            ("status", "working tree status"),
            ("log --oneline -n 20", "recent commits"),
            ("add -p", "add hunks interactively"),
            ("add .", "add all current dir"),
            ("commit -m", "commit with message"),
            ("commit --amend --no-edit", "fix previous commit"),
            ("push", "push to origin"),
            ("pull --rebase", "pull rebase"),
            ("checkout", "switch branch"),
            ("checkout -b", "create + switch branch"),
            ("diff", "unstaged diff"),
            ("diff --cached", "staged diff"),
            ("stash", "stash changes"),
            ("stash pop", "apply last stash"),
            ("rebase -i HEAD~5", "interactive rebase"),
            ("cherry-pick", "apply commit"),
            ("reset --soft HEAD~1", "uncommit last"),
        ],
        "npm" => &[
            ("run dev", "dev script"),
            ("run build", "build script"),
            ("run test", "test script"),
            ("install", "install deps"),
            ("install -D", "install dev dep"),
            ("list -g --depth=0", "global top-level pkgs"),
            ("outdated", "outdated deps"),
        ],
        "pnpm" => &[
            ("dev", "dev script"),
            ("build", "build script"),
            ("test", "test script"),
            ("add", "add dep"),
            ("add -D", "add dev dep"),
            ("-r", "recursive"),
        ],
        "yarn" => &[
            ("add", "add dep"),
            ("add -D", "add dev dep"),
            ("start", "run start"),
            ("build", "run build"),
        ],
        "python" | "python3" => &[
            ("-m venv", "create venv"),
            ("-m pip install", "pip install"),
            ("-m pip install -r", "install from requirements"),
            ("-m pip list", "list installed"),
            ("-c", "execute snippet"),
        ],
        "pip" | "pip3" => &[
            ("install", "install package"),
            ("install -r", "from requirements"),
            ("install -U", "upgrade"),
            ("list", "list installed"),
            ("freeze", "freeze versions"),
            ("uninstall -y", "uninstall"),
        ],
        "kubectl" | "k" => &[
            ("get pods", "list pods"),
            ("get pods -A", "all namespaces"),
            ("get svc", "list services"),
            ("get deploy", "list deployments"),
            ("get ns", "list namespaces"),
            ("describe", "describe resource"),
            ("logs -f", "follow logs"),
            ("exec -it", "interactive exec"),
            ("apply -f", "apply manifest"),
            ("delete -f", "delete manifest"),
            ("-n", "namespace"),
            ("config use-context", "switch context"),
        ],
        "systemctl" => &[
            ("status", "unit status"),
            ("start", "start unit"),
            ("stop", "stop unit"),
            ("restart", "restart unit"),
            ("enable --now", "enable and start"),
            ("disable", "disable unit"),
            ("daemon-reload", "reload units"),
            ("list-units --type=service", "list services"),
            ("is-active", "is active"),
        ],
        "journalctl" => &[
            ("-u", "filter unit"),
            ("-f", "follow"),
            ("-xe", "pager to end + explanations"),
            ("--since", "since time"),
            ("--until", "until time"),
            ("-n 100", "last 100 lines"),
        ],
        "curl" => &[
            ("-sSL", "silent + follow"),
            ("-X POST", "POST request"),
            ("-H", "add header"),
            ("-d", "body data"),
            ("-d @-", "body from stdin"),
            ("--json", "json POST"),
            ("-o", "output file"),
            ("-O", "save remote name"),
            ("-I", "head only"),
            ("-k", "skip TLS verify"),
        ],
        "wget" => &[
            ("-c", "resume download"),
            ("-O", "output file"),
            ("-r", "recursive"),
            ("-q", "quiet"),
        ],
        "awk" => &[
            ("{print $1}", "col 1"),
            ("{print $NF}", "last col"),
            ("-F:", "colon separator"),
            ("-F,", "comma separator"),
            ("NR<=10", "first 10 lines"),
        ],
        "sed" => &[
            ("s/foo/bar/g", "replace all"),
            ("s/foo/bar/I", "replace case-insensitive"),
            ("-i", "in-place"),
            ("-n 1,10p", "print lines 1-10"),
            ("/pattern/d", "delete match"),
        ],
        "xargs" => &[
            ("-I{}", "placeholder"),
            ("-0", "null separator"),
            ("-P 4", "4 parallel"),
        ],
        "sort" => &[
            ("-V", "version sort"),
            ("-n", "numeric sort"),
            ("-r", "reverse"),
            ("-u", "unique"),
            ("-k2", "key field 2"),
        ],
        "uniq" => &[
            ("-c", "count occurrences"),
            ("-d", "duplicates only"),
            ("-u", "unique only"),
        ],
        "wc" => &[
            ("-l", "count lines"),
            ("-w", "count words"),
            ("-c", "count bytes"),
            ("-L", "longest line"),
        ],
        "cut" => &[
            ("-d: -f1", "split by colon, field 1"),
            ("-d, -f2-", "CSV fields 2+"),
            ("-c1-10", "chars 1-10"),
        ],
        _ => &[],
    }
}

fn current_timestamp() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 300+ 常用 shell 命令（精选）
///
/// 为什么用静态数组：零分配、编译期展开、零依赖
fn builtin_commands() -> &'static [&'static str] {
    &[
        // 文件操作
        "ls", "ll", "la", "cd", "pwd", "mkdir", "rmdir", "rm", "cp", "mv", "ln",
        "find", "tree", "stat", "touch", "chmod", "chown", "chgrp", "umask",
        "du", "df", "file", "basename", "dirname",
        // 文本处理
        "cat", "less", "more", "head", "tail", "cut", "sort", "uniq", "wc",
        "grep", "egrep", "fgrep", "rgrep", "awk", "gawk", "sed", "tr", "tee",
        "diff", "patch", "vi", "vim", "nvim", "nano", "emacs",
        // 系统
        "ps", "top", "htop", "btop", "atop", "iotop", "free", "uptime", "uname",
        "hostname", "whoami", "id", "groups", "who", "w", "last", "lsof", "strace",
        "ltrace", "dmesg", "journalctl", "systemctl", "service", "init",
        // 网络
        "ping", "ping6", "traceroute", "tracepath", "mtr", "nslookup", "dig",
        "host", "curl", "wget", "httpie", "ssh", "scp", "rsync", "sftp", "ftp",
        "telnet", "nc", "netcat", "nmap", "tcpdump", "iptables", "ip", "ifconfig",
        "ss", "netstat", "arp", "route", "traceroute", "ethtool",
        // 进程
        "kill", "killall", "pkill", "pgrep", "nice", "renice", "nohup", "bg",
        "fg", "jobs", "disown", "screen", "tmux", "byobu",
        // 压缩
        "tar", "gzip", "gunzip", "bzip2", "bunzip2", "xz", "unxz", "zip", "unzip",
        "7z", "rar", "unrar", "zstd", "lz4",
        // 包管理
        "apt", "apt-get", "apt-cache", "dpkg", "yum", "dnf", "rpm", "pacman",
        "zypper", "emerge", "apk", "brew", "pip", "pip3", "npm", "yarn", "pnpm",
        "cargo", "rustc", "go", "make", "cmake", "gcc", "g++", "clang", "ld",
        // 开发
        "git", "svn", "hg", "docker", "docker-compose", "podman", "kubectl",
        "helm", "terraform", "ansible", "vagrant", "node", "deno", "python",
        "python3", "ruby", "perl", "php", "java", "javac", "mvn", "gradle",
        // 信息
        "man", "info", "help", "whatis", "apropos", "type", "which", "whereis",
        "history", "alias", "unalias", "export", "unset", "env", "set", "printenv",
        // 其它
        "echo", "printf", "yes", "true", "false", "test", "[", "[[", "exit",
        "logout", "sudo", "su", "passwd", "useradd", "userdel", "usermod",
        "groupadd", "groupdel", "groupmod", "crontab", "at", "batch", "anacron",
        "date", "cal", "bc", "expr", "seq", "shuf", "xargs", "parallel",
        "time", "timeout", "watch", "sleep", "wait", "sync", "mount", "umount",
    ]
}

/// 命令的简要描述（用于 UI tooltip）
fn builtin_description(cmd: &str) -> &'static str {
    match cmd {
        "ls" => "列出目录内容",
        "cd" => "切换目录",
        "pwd" => "显示当前目录",
        "mkdir" => "创建目录",
        "rm" => "删除文件/目录",
        "cp" => "复制",
        "mv" => "移动/重命名",
        "cat" => "查看文件内容",
        "grep" => "文本搜索",
        "find" => "查找文件",
        "ssh" => "远程登录",
        "scp" => "远程复制",
        "git" => "版本控制",
        "docker" => "容器管理",
        "kubectl" => "K8s 管理",
        "tar" => "归档工具",
        "curl" => "HTTP 客户端",
        "wget" => "下载工具",
        "vim" | "nvim" | "vi" => "文本编辑器",
        "tmux" | "screen" => "终端复用",
        "htop" | "btop" | "top" => "进程监控",
        "systemctl" => "systemd 控制",
        "journalctl" => "查看日志",
        "ps" => "查看进程",
        "kill" => "结束进程",
        "chmod" => "修改权限",
        "chown" => "修改所有者",
        "df" => "查看磁盘",
        "du" => "查看大小",
        "free" => "查看内存",
        "uname" => "系统信息",
        "sudo" => "提权执行",
        "su" => "切换用户",
        "history" => "命令历史",
        "alias" => "设置别名",
        "man" => "查看手册",
        _ => "",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_prefix_match() {
        let s = match_score("doc", "docker");
        assert!(s.is_some());
        assert!(s.unwrap() > 900);
    }

    #[test]
    fn test_fuzzy_match() {
        assert!(fuzzy_match("dckr", "docker"));
        assert!(!fuzzy_match("xyz", "docker"));
    }

    #[test]
    fn test_suggest_ordering() {
        let mut e = AutocompleteEngine::new();
        e.record("docker ps");
        e.record("docker-compose up");
        e.record("docker logs");
        e.record("git status");
        let res = e.suggest("doc", 10);
        assert!(!res.is_empty());
        // 去重后至少应该包含 docker + docker-compose（以 doc 前缀开头）
        assert!(res[0].text.starts_with("doc"));
        let texts: Vec<&str> = res.iter().map(|r| r.text.as_str()).collect();
        assert!(texts.contains(&"docker"));
        assert!(texts.contains(&"docker-compose"));
    }

    // ---------- P2-4 新增 ----------

    #[test]
    fn split_tokens_simple() {
        assert_eq!(split_tokens("ls -la /tmp"), vec!["ls", "-la", "/tmp"]);
    }

    #[test]
    fn split_tokens_quotes() {
        // 双引号内含空格
        assert_eq!(
            split_tokens("grep -rn \"hello world\" ."),
            vec!["grep", "-rn", "hello world", "."]
        );
        // 单引号内含空格
        assert_eq!(
            split_tokens("awk '{print $1}' a.txt"),
            vec!["awk", "{print $1}", "a.txt"]
        );
    }

    #[test]
    fn split_tokens_escape() {
        // 反斜杠转义空格
        assert_eq!(split_tokens("a\\ b c"), vec!["a b", "c"]);
        // 双引号内转义引号
        assert_eq!(
            split_tokens("echo \"say \\\"hi\\\"\""),
            vec!["echo", "say \"hi\""]
        );
    }

    #[test]
    fn split_tokens_trailing_space() {
        // 末尾空格：最后一个 token 视为已完成（tokens.len=2），
        // suggest 会根据 trailing_space=true 把 index 设为 2，token=""。
        assert_eq!(split_tokens("ls "), vec!["ls"]);
    }

    #[test]
    fn suggest_command_token_then_flags() {
        let e = AutocompleteEngine::new();
        // 第 0 位：命令补全
        let res = e.suggest("gr", 10);
        assert!(res.iter().any(|r| r.text == "grep"));

        // 第 1 位（空格后）：flags 补全
        let res_flags = e.suggest("grep -", 30);
        assert!(res_flags.iter().any(|r| r.text == "-r"));
        assert!(res_flags.iter().any(|r| r.text == "-i"));
        assert!(res_flags.iter().any(|r| r.text == "-n"));
    }

    #[test]
    fn suggest_docker_subcommands() {
        let e = AutocompleteEngine::new();
        let res = e.suggest("docker ", 40);
        let texts: Vec<&str> = res.iter().map(|r| r.text.as_str()).collect();
        assert!(texts.contains(&"ps"));
        assert!(texts.contains(&"logs -f"));
        assert!(texts.contains(&"exec -it"));
    }

    #[test]
    fn suggest_git_logs() {
        let e = AutocompleteEngine::new();
        let res = e.suggest("git l", 20);
        let texts: Vec<&str> = res.iter().map(|r| r.text.as_str()).collect();
        assert!(texts.iter().any(|t| t.starts_with("log")));
    }

    #[test]
    fn suggest_path_based_on_remote_files() {
        let mut e = AutocompleteEngine::new();
        e.set_remote_files(vec![
            "/home/user/a.txt".into(),
            "/home/user/b.txt".into(),
            "/home/user/docs/readme.md".into(),
            "/home/user/downloads".into(),
            "/etc/hosts".into(),
        ]);
        // 顶层补全：无前缀 → home/ + etc/ （去掉绝对路径后首段）
        let mut res = e.suggest("cat ", 40);
        assert!(res.iter().any(|r| r.text == "home"));
        assert!(res.iter().any(|r| r.text == "etc"));
        // 一级目录下过滤
        res = e.suggest("cat home/", 40);
        assert!(res.iter().any(|r| r.text == "home/user"));
        // 下一级 user/ → a / b / docs / downloads
        res = e.suggest("cat home/user/", 40);
        let texts: Vec<&str> = res.iter().map(|r| r.text.as_str()).collect();
        assert!(texts.contains(&"home/user/a.txt"));
        assert!(texts.contains(&"home/user/b.txt"));
        assert!(texts.contains(&"home/user/docs"));
        assert!(texts.contains(&"home/user/downloads"));
        // 前缀过滤 a → 只匹配 a.txt
        res = e.suggest("cat home/user/a", 40);
        assert!(res.iter().any(|r| r.text == "home/user/a.txt"));
        assert!(!res.iter().any(|r| r.text == "home/user/b.txt"));
    }

    #[test]
    fn parse_compgen_output_dedupes_trims_and_caps() {
        let raw = "ls\n  grep \ngit\nls\nsed\n\n   \ngit\n";
        let cmds = AutocompleteEngine::parse_compgen_output(raw, 2000);
        assert_eq!(cmds, vec!["ls", "grep", "git", "sed"]);

        // 超 max 截断
        let big = (0..10).map(|i| format!("cmd{i}")).collect::<Vec<_>>().join("\n");
        let capped = AutocompleteEngine::parse_compgen_output(&big, 3);
        assert_eq!(capped.len(), 3);
    }

    #[test]
    fn parse_compgen_output_handles_empty() {
        assert!(AutocompleteEngine::parse_compgen_output("   \n\n", 100).is_empty());
    }
}
