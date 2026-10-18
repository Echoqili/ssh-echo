# 隔离文件系统空间耗尽验收

本项先完成可独立执行的磁盘满恢复协议验收。使用本机 Docker Linux 容器中的独立 8 MiB `/dev/shm`，由真实 OpenSSH/SFTP 服务返回空间耗尽错误，再由应用的真实 Rust/Tauri 命令检查失败后的连接和恢复写入。它不代表原测试机物理磁盘的性能或释放空间验收。

计划：

1. 创建仅绑定 loopback 的临时容器，随机密码与主机密钥；从 Docker 控制通道读取公钥，写入本次临时信任文件。
2. 先提供错误主机密钥，确认 Rust 拒绝连接；再使用正确密钥运行验收。
3. 校验 UUID 夹具标记、tmpfs 类型及容量上限；只在 UUID 沙箱写入，真实填满该文件系统。
4. 确认写入返回错误、未把部分文件报为完成、空间确为 0；同一连接和另一个会话仍可执行命令。
5. 删除本次部分文件释放空间，再上传 1 MiB 并逐字节比较；清理沙箱和两条会话。
6. 保存退出码、检查标记和容器清理结果，更新维护状态。只清理带本次 UUID 标签的容器。

构建真实测试入口：`cargo test --manifest-path src-tauri/Cargo.toml --test ssh_live --offline --locked --no-run`。

构建夹具：`docker build --tag ssh-echo-ssh-fixture:local scripts/fixtures/ssh-acceptance`。

运行：`node scripts/test-volume-recovery.mjs`。需要本机 Docker Linux daemon、Node 和已构建的 debug `ssh_live` 程序；可用 `SSH_TEST_BINARY` 指定程序，也支持 `CARGO_BUILD_TARGET` 选择本机 target 目录。密码只通过子进程环境和 chpasswd 的标准输入传递，不保存到报告。

`SSH_ECHO_TEST_KNOWN_HOSTS` 仅在 debug 构建中选择隔离信任文件，仍验证主机密钥，读取失败会报错；release 不包含此覆盖入口。未使用 NoVerify，也不修改用户默认信任库。

## 2026-10-18 结果

本项完成，最终脚本退出 **0**，真实空间耗尽和恢复流程通过。原测试机物理磁盘、磁盘性能、更大磁盘文件验收仍待完成。

首轮暴露实际缺陷：整文件上传遇到空间不足后，仍有流水写入应答未收完，直接丢弃文件/子系统可能导致 SSH 连接一起结束，随后的命令出现 `Channel send error`。容器未崩溃，也没有 OOM。失败记录保存在本机 `.dbg/volume-recovery-42e4529b-9661-42a9-be3a-5e38007c13c1/`，未将失败轮记为通过。

修复 `src-tauri/src/sftp/mod.rs`：保留最初写入错误，按显式配置的最多 8 个在途写入排空应答，再等待文件 CLOSE；整文件和分块写入共用此路径。关闭失败同样不能报成功，空文件也关闭已创建的句柄。补充 3 项回归测试。

复测通过内容：

- 错误固定主机密钥被 Rust 明确拒绝；正确公钥由 Docker 控制通道提供。
- 独立 8 MiB tmpfs 上整文件和分块写入均真实失败，`df` 可用空间为 **0**。
- 分块成功确认偏移 **8,126,464** 字节，错误后的实际部分文件为 **8,384,512** 字节；错误块可能已部分落盘，因此不把它计为整块成功。
- 部分文件内容前缀保持正确，同一 SSH 连接和另一个会话仍能执行命令。
- 只删除本次部分文件释放空间，重新上传/下载 **1 MiB**，逐字节一致。本项验证释放空间后的重新传输，不声称自动续传错误块。
- UUID 沙箱、会话注册信息和带本次标签的容器成功清理。

最终成功记录：本机 `.dbg/volume-recovery-43a299ec-0118-471d-8a0d-c483b2392360/`，`summary.json` 中 `passed`、`cleanupComplete` 均为 true；镜像 ID 为 `sha256:e1f77fb27ba7b94dec82ba8d6555f40ebef27ea8875620aa5372fce423353d1d`。原始日志留在本机，不包含临时密码。

Rust **81 项单元测试通过、1 项钥匙串测试按默认配置忽略**，基础集成 **4/4**，ESLint 通过。Linux 手动 CI 已加入同一实测门禁，平台 runner 的实际执行结果仍需另行审核。

修复提交 `23603a0` 已推送至 main，已触发包含 Linux 实测门禁的 [CI 39096321885](https://github.com/Echoqili/ssh-echo/actions/runs/39096321885)，目前排队，未计为跨平台通过。

## 修复候选与现有安装

本节为仅包含空间耗尽修复时的历史构建。后续加入设置指南的最新候选与安装校验和见[指南交付记录](superpowers/plans/2026-10-18-settings-user-guide.md#windows-candidate-and-native-acceptance)。

本轮重新构建 1.1.6 未签名 Windows NSIS 候选，版本号未用于正式发布。TypeScript/Vite 构建通过，Rust release 构建与 NSIS 打包通过，exe 低于 128 MiB 门禁。本表取代前轮报告中的同名本机构件校验和，前轮数值保留为历史证据。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `src-tauri/target/x86_64-pc-windows-msvc/release/ssh-echo.exe` | 13,214,208 | `F4A82379041F04DC3E1438A5979B836B353FF9B2A037A213E68A63B91A556A57` |
| `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/SSH ECHO_1.1.6_x64-setup.exe` | 5,029,589 | `7E878F906AE5073C2BDB68F85AC8111C79164C033F6A938A1CDE305CBBAF9CAA` |
| `E:\download\SSH ECHO\ssh-echo.exe` | 13,214,208 | `278E2265BC4E8A0BDF1642654EFE155D5E9B35AEA2D9A90427088D2FD984BB54` |

沿用用户已批准的现有安装升级授权，安装器退出 0，注册版本/目录正确；安装文件通过 `check-installed-binary.mjs` 全量字节检查，仅有已知 NSIS 三字节包类型标记差异。启动安装后的程序，8 秒后主窗口标题为 SSH ECHO、句柄非零、产品版本 1.1.6，随后仅结束本次启动的进程树并清理该临时 WebView2 目录。该次主进程样本工作集 78,671,872 字节、619 个句柄，不作为跨构建性能比较。

更新前的 1.1.6 文件及安装元数据已备份、核对哈希，保留在本机 `.dbg/installed-1.1.6-before-enospc-1ee77c34-2d81-43b1-b5f5-acc822e7236a/`；此前 1.1.5 备份也保留。隔离 Windows 干净安装/卸载、独立多机拓扑、三平台实际 runner 结果及签名发布继续待验收。
