//! sshlicco - 轻量级跨平台 SSH 桌面客户端
//!
//! 模块化架构：
//! - `ssh`     : 基于 russh 的 SSH 客户端
//! - `sftp`    : 文件传输
//! - `db`      : 数据库连接（MySQL/PostgreSQL/SQLite/Redis/MongoDB/InfluxDB/Oracle/Oscar）
//! - `docker`  : 容器管理
//! - `monitor` : 服务器监控
//! - `mcp`     : MCP 服务暴露
//! - `crypto`  : 加密模块
//! - `config`  : 配置管理
//! - `ssh_keys`: SSH 密钥管理
//! - `import`  : 从其他客户端导入连接
//! - `security`: 安全工具（敏感信息脱敏）

pub mod ssh;
pub mod sftp;
pub mod db;
pub mod docker;
pub mod monitor;
pub mod mcp;
pub mod crypto;
pub mod config;
pub mod ssh_keys;
pub mod connection;
pub mod error;
pub mod import;
pub mod security;
pub mod keychain;
pub mod error_event;
pub mod webview_health;

pub use error::{Error, Result};

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    log::info!("🚀 SSH ECHO v{} starting...", env!("CARGO_PKG_VERSION"));

    let context = tauri::generate_context!();
    // Native automation is opt-in and compiled out of release binaries.
    #[cfg(debug_assertions)]
    let context = {
      let mut context = context;
      if let Some(port) = std::env::var("SSH_ECHO_TEST_CDP_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .filter(|port| *port > 0)
    {
        for window in &mut context.config_mut().app.windows {
            if window.label == "main" {
                window.additional_browser_args = Some(format!(
                    "--remote-debugging-address=127.0.0.1 --remote-debugging-port={port}"
                ));
            }
        }
      }
      context
    };

    tauri::Builder::default()
        // 官方插件
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                        file_name: None,
                    }),
                ])
                .filter(|meta| {
                    let target = meta.target();
                    target.starts_with("ssh_echo") || target.starts_with("sshlicco")
                })
                .build(),
        )
        // 注册 Tauri 命令（前端可调用）
        .invoke_handler(tauri::generate_handler![
            ssh::ssh_connect,
            ssh::ssh_disconnect,
            ssh::ssh_reconnect,
            ssh::ssh_session_info,
            ssh::ssh_execute,
            ssh::ssh_start_shell,
            ssh::ssh_write_shell,
            ssh::ssh_resize_shell,
            ssh::ssh_list_sessions,
            ssh::ssh_import_config,
            ssh::ssh_autocomplete,
            ssh::ssh_record_command,
            ssh::ssh_search_history,
            ssh::ssh_audit_list,
            ssh::ssh_audit_clear,
            ssh::ssh_recording_start,
            ssh::ssh_recording_stop,
            ssh::ssh_recording_list,
            ssh::ssh_recording_get,
            ssh::ssh_recording_delete,
            ssh::ssh_recording_export_asciicast,
            ssh::ssh_recording_is_active,
            ssh::ssh_list_known_hosts,
            ssh::ssh_remove_known_host,
            ssh::ssh_sync_remote_commands,
            ssh::ssh_auto_import,
            ssh::ssh_import_dbeaver,
            ssh::ssh_import_datagrip,
            ssh::ssh_import_mobaxterm,
            ssh::ssh_import_winscp,
            ssh::ssh_list_port_forwards,
            ssh::ssh_add_local_forward,
            ssh::ssh_add_dynamic_forward,
            ssh::ssh_add_remote_forward,
            ssh::ssh_stop_port_forward,
            sftp::sftp_list_dir,
            sftp::sftp_read_file,
            sftp::sftp_write_file,
            sftp::sftp_stat,
            sftp::sftp_read_range,
            sftp::sftp_write_range,
            sftp::sftp_create_dir,
            sftp::sftp_remove_file,
            sftp::sftp_remove_dir,
            sftp::sftp_rename,
            sftp::sftp_set_permissions,
            db::db_connect,
            db::db_test_connection,
            db::db_disconnect,
            db::db_list_databases,
            db::db_list_tables,
            db::db_describe_table,
            db::er::db_get_er_schema,
            db::db_execute,
            db::db_cancel_query,
            db::db_list_connections,
            db::db_history_list,
            db::db_history_clear,
            db::db_history_add,
            docker::docker_list_containers,
            docker::docker_start_container,
            docker::docker_stop_container,
            docker::docker_restart_container,
            docker::docker_remove_container,
            docker::docker_container_logs,
            docker::docker_list_images,
            docker::docker_container_stats,
            docker::docker_remove_image,
            docker::docker_check_available,
            docker::docker_system_info,
            monitor::monitor_collect_metrics,
            mcp::mcp_list_tools,
            mcp::mcp_call_tool,
            mcp::mcp_server_status,
            mcp::mcp_start_server,
            mcp::mcp_stop_server,
            mcp::mcp_get_security_config,
            mcp::mcp_update_security_config,
            mcp::mcp_evaluate_policy,
            connection::connection_save,
            connection::connection_load,
            connection::connection_has_store,
            connection::connection_export,
            connection::connection_import,
            keychain::keychain_set_master_password,
            keychain::keychain_get_master_password,
            keychain::keychain_has_master_password,
            keychain::keychain_delete_master_password,
            ssh_keys::ssh_key_list,
            ssh_keys::ssh_key_import,
            ssh_keys::ssh_key_test,
            ssh_keys::ssh_key_delete,
            config::open_log_dir,
            config::config_get,
            config::config_set,
            config::config_reset,
            webview_health::webview_health_last_failure,
        ])
        // 应用初始化
        .setup(|app| {
            #[cfg(desktop)]
            app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            let app_handle = app.handle().clone();

            // 注册全局 AppHandle，用于后台任务发射错误事件
            error_event::set_app_handle(app_handle.clone());

            // 监听 WebView2 进程失败（CIG 拦截第三方 DLL 时给出友好提示）
            webview_health::install(&app_handle);

            // 初始化配置
            let config = config::AppConfig::load(&app_handle)?;
            app.manage(config::ConfigState::new(config)?);

            // 启动 MCP 服务（如果启用）
            #[cfg(feature = "mcp")]
            {
                mcp::start_mcp_server(app_handle.clone()).ok();
            }

            // 初始化各模块状态
            ssh::register_commands(&app_handle)?;
            sftp::register_commands(&app_handle)?;
            db::register_commands(&app_handle)?;
            docker::register_commands(&app_handle)?;
            monitor::register_commands(&app_handle)?;
            mcp::register_commands(&app_handle)?;
            ssh_keys::register_commands(&app_handle)?;
            crypto::register_commands(&app_handle)?;
            config::register_commands(&app_handle)?;
            connection::register_commands(&app_handle)?;
            keychain::register_commands(&app_handle)?;

            // 初始化数据库管理器 + SQL 历史
            app.manage(db::DbManager::new());
            app.manage(db::cancel::SharedRegistry::new(tokio::sync::Mutex::new(
                db::cancel::CancelRegistry::new(),
            )));
            app.manage(db::history::HistoryManager::new(50));

            // 初始化 MCP 模块（外部服务器生命周期管理器）
            app.manage(mcp::McpServerManager::new());

            log::info!("✅ SSH ECHO initialized successfully");
            Ok(())
        })
        .run(context)
        .expect("❌ Error while running SSH ECHO");
}
