//! WebView2 进程失败健康监测（Windows）
//!
//! 监听 `ICoreWebView2::add_ProcessFailed`，识别 Windows 代码完整性保护（CIG）
//! 拦截第三方 DLL 导致的 `COREWEBVIEW2_PROCESS_FAILED_REASON_INTEGRITY_FAILURE`，
//! 并通过 `ICoreWebView2ProcessFailedEventArgs3::FailureSourceModulePath` 获取被阻止加载的
//! DLL 路径。由于该场景往往伴随渲染进程启动失败（白屏），提示采取三层兜底：
//! 1. 原生消息对话框（即使 WebView 白屏也可见）
//! 2. 系统通知
//! 3. Tauri 事件 + 内存缓存（前端就绪后展示持久告警条）

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

/// 前端监听的进程失败事件名
pub const WEBVIEW_PROCESS_FAILED_EVENT: &str = "ssh://webview-process-failed";

/// WebView2 SDK 1.0.3965+ / Runtime 150+ 新增的精细失败原因；
/// `webview2-com-sys` 0.38 尚未导出该常量，这里按官方枚举值定义。
/// 见 Microsoft Learn: COREWEBVIEW2_PROCESS_FAILED_REASON_INTEGRITY_FAILURE = 9
const REASON_INTEGRITY_FAILURE: i32 = 9;
/// STATUS_INVALID_IMAGE_HASH (0xC0000428)：CIG 拒绝加载 DLL 时的进程退出码
const STATUS_INVALID_IMAGE_HASH: i32 = -1073740760;

static LAST_FAILURE: OnceLock<Mutex<Option<WebviewProcessFailure>>> = OnceLock::new();
static NATIVE_PROMPT_SHOWN: AtomicBool = AtomicBool::new(false);

/// 面向前端的结构化进程失败事件
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebviewProcessFailure {
    pub id: String,
    pub reason: String,
    pub reason_code: i32,
    pub kind: String,
    pub message: String,
    pub hint: String,
    pub failure_source_module_path: Option<String>,
    pub process_description: Option<String>,
    pub exit_code: Option<i32>,
    pub is_integrity_failure: bool,
    pub timestamp: u64,
}

/// 返回进程启动时缓存的最近一次失败（用于前端晚于事件注册时补拉）
#[tauri::command]
pub fn webview_health_last_failure() -> Option<WebviewProcessFailure> {
    LAST_FAILURE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

/// 判断是否属于 Windows 代码完整性（CIG）拦截。
///
/// Runtime 150 之前 CIG 失败可能仍报 `UNEXPECTED(0)`，因此同时参考
/// `FailureSourceModulePath` 与 `STATUS_INVALID_IMAGE_HASH` 退出码。
pub fn is_code_integrity_failure(
    reason_code: i32,
    exit_code: Option<i32>,
    module_path: Option<&str>,
) -> bool {
    reason_code == REASON_INTEGRITY_FAILURE
        || module_path.is_some_and(|p| !p.trim().is_empty())
        || exit_code == Some(STATUS_INVALID_IMAGE_HASH)
}

pub fn reason_label(code: i32) -> &'static str {
    match code {
        0 => "unexpected",
        1 => "unresponsive",
        2 => "terminated",
        3 => "crashed",
        4 => "launchFailed",
        5 => "outOfMemory",
        7 => "normalExit",
        8 => "abnormalExit",
        9 => "integrityFailure",
        _ => "unknown",
    }
}

pub fn kind_label(code: i32) -> &'static str {
    match code {
        0 => "browserProcessExited",
        1 => "renderProcessExited",
        2 => "renderProcessUnresponsive",
        3 => "frameRenderProcessExited",
        4 => "utilityProcessExited",
        5 => "sandboxHelperProcessExited",
        6 => "gpuProcessExited",
        7 => "ppapiPluginProcessExited",
        8 => "ppapiBrokerProcessExited",
        9 => "unknownProcessExited",
        _ => "unknown",
    }
}

/// 生成面向用户的友好说明与可执行建议
pub fn build_notice(
    integrity_failure: bool,
    module_path: Option<&str>,
) -> (String, String) {
    if integrity_failure {
        let mut message =
            "WebView2 渲染进程被 Windows 代码完整性保护（CIG）拦截，界面可能无法正常加载。"
                .to_string();
        if let Some(path) = module_path.filter(|p| !p.trim().is_empty()) {
            message.push_str(&format!(" 被拦截模块：{path}"));
        }
        let hint = "请在安全软件或沙箱注入规则中排除 msedgewebview2.exe（建议同时排除 msedge.exe、chrome.exe），然后重启 SSH ECHO。请勿将 --no-sandbox 作为长期方案。"
            .to_string();
        (message, hint)
    } else {
        (
            "WebView2 进程异常退出，界面可能暂时不可用。".to_string(),
            "请重启 SSH ECHO；若反复出现，可通过「设置 → 打开日志目录」查看诊断日志。"
                .to_string(),
        )
    }
}

fn build_failure(
    reason_code: i32,
    kind_code: i32,
    exit_code: Option<i32>,
    module_path: Option<String>,
    process_description: Option<String>,
) -> WebviewProcessFailure {
    let is_integrity_failure = is_code_integrity_failure(
        reason_code,
        exit_code,
        module_path.as_deref(),
    );
    let (message, hint) = build_notice(is_integrity_failure, module_path.as_deref());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    WebviewProcessFailure {
        id: format!("{:x}-{:04x}", now.as_millis(), rand::random::<u16>()),
        reason: reason_label(reason_code).to_string(),
        reason_code,
        kind: kind_label(kind_code).to_string(),
        message,
        hint,
        failure_source_module_path: module_path,
        process_description,
        exit_code,
        is_integrity_failure,
        timestamp: now.as_millis() as u64,
    }
}

/// 缓存、记录日志、广播事件并尽力给出原生提示
pub fn record_failure(app: &AppHandle, failure: WebviewProcessFailure) {
    log::error!(
        "WebView2 process failed: reason={} ({}) kind={} exitCode={:?} module={:?} desc={:?} message={}",
        failure.reason,
        failure.reason_code,
        failure.kind,
        failure.exit_code,
        failure.failure_source_module_path,
        failure.process_description,
        failure.message
    );

    if let Ok(mut slot) = LAST_FAILURE
        .get_or_init(|| Mutex::new(None))
        .lock()
    {
        *slot = Some(failure.clone());
    }

    if let Err(err) = app.emit(WEBVIEW_PROCESS_FAILED_EVENT, &failure) {
        log::warn!("Failed to emit WebView2 process failure event: {}", err);
    }

    // 系统通知在白屏时仍可触达用户
    #[cfg(desktop)]
    {
        use tauri_plugin_notification::NotificationExt;
        let body = match &failure.failure_source_module_path {
            Some(path) => format!("{}\n被拦截模块：{}", failure.message, path),
            None => failure.message.clone(),
        };
        if let Err(err) = app
            .notification()
            .builder()
            .title("SSH ECHO - WebView2 进程异常")
            .body(body)
            .show()
        {
            log::warn!("Failed to show WebView2 failure notification: {}", err);
        }
    }

    // CIG 拦截通常导致整页白屏，前端提示无法呈现，因此额外弹一次原生对话框
    if failure.is_integrity_failure
        && !NATIVE_PROMPT_SHOWN.swap(true, Ordering::SeqCst)
    {
        #[cfg(desktop)]
        {
            use tauri_plugin_dialog::DialogExt;
            let mut body = failure.message.clone();
            body.push_str("\n\n");
            body.push_str(&failure.hint);
            app.dialog()
                .message(body)
                .title("SSH ECHO - WebView2 被安全策略拦截")
                .show(|_| {});
        }
    }
}

#[cfg(windows)]
pub fn install(app: &AppHandle) {
    use tauri::Manager;
    use webview2_com::{
        take_pwstr, ProcessFailedEventHandler,
        Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_REASON,
            ICoreWebView2ProcessFailedEventArgs, ICoreWebView2ProcessFailedEventArgs2,
            ICoreWebView2ProcessFailedEventArgs3,
        },
    };
    use windows::core::{Interface, PWSTR};

    let Some(webview) = app.get_webview_window("main") else {
        log::warn!("WebView2 health monitor: main webview not found");
        return;
    };

    let app_handle = app.clone();
    if let Err(err) = webview.with_webview(move |platform| {
        let hook = (|| -> windows::core::Result<()> {
            let controller = platform.controller();
            let core = unsafe { controller.CoreWebView2() }?;
            let handler = ProcessFailedEventHandler::create(Box::new(
                move |_sender, args: Option<ICoreWebView2ProcessFailedEventArgs>| {
                    if let Some(args) = args {
                        let kind_code = unsafe {
                            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                            args.ProcessFailedKind(&mut kind)
                                .map(|_| kind.0)
                                .unwrap_or(-1)
                        };
                        let args2 = args.cast::<ICoreWebView2ProcessFailedEventArgs2>().ok();
                        let args3 = args.cast::<ICoreWebView2ProcessFailedEventArgs3>().ok();

                        let reason_code = args2
                            .as_ref()
                            .and_then(|a| unsafe {
                                let mut reason = COREWEBVIEW2_PROCESS_FAILED_REASON::default();
                                a.Reason(&mut reason).ok().map(|_| reason.0)
                            })
                            .unwrap_or(0);
                        let exit_code = args2.as_ref().and_then(|a| unsafe {
                            let mut code = 0i32;
                            a.ExitCode(&mut code).ok().map(|_| code)
                        });
                        let process_description = args2.as_ref().and_then(|a| unsafe {
                            let mut raw = PWSTR::null();
                            a.ProcessDescription(&mut raw).ok().and_then(|_| {
                                if raw.is_null() {
                                    None
                                } else {
                                    let text = take_pwstr(raw);
                                    (!text.is_empty()).then_some(text)
                                }
                            })
                        });
                        let module_path = args3.as_ref().and_then(|a| unsafe {
                            let mut raw = PWSTR::null();
                            a.FailureSourceModulePath(&mut raw).ok().and_then(|_| {
                                if raw.is_null() {
                                    None
                                } else {
                                    let text = take_pwstr(raw);
                                    (!text.is_empty()).then_some(text)
                                }
                            })
                        });

                        let failure = build_failure(
                            reason_code,
                            kind_code,
                            exit_code,
                            module_path,
                            process_description,
                        );
                        record_failure(&app_handle, failure);
                    }
                    Ok(())
                },
            ));
            let mut token = 0i64;
            unsafe { core.add_ProcessFailed(&handler, &mut token)?; }
            log::info!("WebView2 ProcessFailed handler registered (token={token})");
            Ok(())
        })();
        if let Err(err) = hook {
            log::warn!("Failed to attach WebView2 ProcessFailed handler: {}", err);
        }
    }) {
        log::warn!("WebView2 health monitor dispatch failed: {}", err);
    }
}

#[cfg(not(windows))]
pub fn install(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_integrity_failure_by_reason_module_or_exit_code() {
        assert!(is_code_integrity_failure(9, None, None));
        assert!(is_code_integrity_failure(0, None, Some("C:\\tool\\tsbx.dll")));
        assert!(is_code_integrity_failure(0, Some(STATUS_INVALID_IMAGE_HASH), None));
        assert!(!is_code_integrity_failure(3, Some(1), None));
        assert!(!is_code_integrity_failure(0, Some(1), Some("   ")));
    }

    #[test]
    fn builds_actionable_integrity_notice() {
        let (message, hint) = build_notice(true, Some("C:\\tool\\tsbx.dll"));
        assert!(message.contains("CIG") && message.contains("tsbx.dll"));
        assert!(hint.contains("msedgewebview2.exe") && hint.contains("--no-sandbox"));
    }

    #[test]
    fn builds_generic_notice_for_other_failures() {
        let (message, hint) = build_notice(false, None);
        assert!(message.contains("异常退出"));
        assert!(hint.contains("重启"));
    }

    #[test]
    fn labels_match_webview2_enum() {
        assert_eq!(reason_label(9), "integrityFailure");
        assert_eq!(reason_label(0), "unexpected");
        assert_eq!(kind_label(1), "renderProcessExited");
        assert_eq!(reason_label(999), "unknown");
    }

    #[test]
    fn failure_event_is_camel_case() {
        let failure = build_failure(9, 1, Some(STATUS_INVALID_IMAGE_HASH), Some("a.dll".into()), None);
        let value = serde_json::to_value(&failure).unwrap();
        assert!(value.get("isIntegrityFailure").unwrap().as_bool().unwrap());
        assert_eq!(value["failureSourceModulePath"], "a.dll");
        assert!(value.get("reasonCode").is_some());
    }
}
