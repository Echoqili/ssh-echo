# 测试与优化记录（2026-10-14）

代码基线：`37bccc5`。以下结果来自本轮执行，不复用之前的测试结果。

## 真实协议验证

本机测试使用真实 TCP 连接、russh SSH 握手、临时 Ed25519 密钥与认证。
协议测试服务器仅实现所需的握手行为；它不代替远端文件系统测试。

| 检查 | 修复前 | 修复后 |
| --- | --- | --- |
| 请求 SFTP 子系统后初始化协议 | 2 秒期限内无法完成握手 | 握手成功 |
| 连接期限 1 秒，建立后空闲 1.3 秒 | SSH 会话被关闭 | 会话保持连接 |

修复：SFTP 初始化先请求 `sftp` 子系统；打开通道后释放共享 SSH 客户端锁。
连接建立期限继续由 `connect_once` 控制，不再作为已建立连接的空闲期限。

## 回归结果

- `pnpm test:unit`：109 个测试通过。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib --test integration --offline`：70 个单元测试、4 个集成测试通过，1 个系统钥匙串测试按既有配置跳过。
- `cargo test --manifest-path src-tauri/Cargo.toml --test ssh_live --no-run --offline`：扩展后的远端测试脚本构建通过。
- `git diff --check`：通过。

## 远端真实验证

测试机启动前连接超时。用户启动原测试机后，`192.168.58.130:22` 恢复可用，
随后执行真实 Tauri/Rust SSH 测试，退出码为 0，全部检查通过：

- Rust 后端密码认证与远程 `whoami` 命令。
- 同一服务器两个会话具有独立 ID。
- 通过真实 SFTP 列出 `/etc`、读取 `/etc/os-release` 并验证内容，合计 48 ms。
- PTY 启动、尺寸调整、输入与 Tauri 输出事件。
- 空闲 12 秒（超过 10 秒连接建立期限）后仍能执行命令。
- 重连保留会话 ID，命令与重新启动的 PTY 均正常。
- 断开事件、元数据清理，以及关闭一个会话后另一个仍正常执行命令。

该测试直接调用无窗口 Tauri 应用的实际命令处理器，未模拟远端 SSH/SFTP。
48 ms 为本次目录列表与小文件读取的单次耗时，不是吞吐量或稳定性能基准。
未自动操作桌面界面，也未进行上传、下载大文件或写入文件的测试。

`ssh_live` 已增加 `/etc` 列表、`/etc/os-release` 读取与 12 秒空闲会话检查。
重跑时设置 `SSH_TEST_HOST`、`SSH_TEST_USER`、`SSH_TEST_PASSWORD`
（可选 `SSH_TEST_PORT`），运行：

```text
cargo test --manifest-path src-tauri/Cargo.toml --test ssh_live --offline
```

远端新增检查只读取文件，没有创建、覆盖或删除远端文件。
