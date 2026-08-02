export function tauriMockScript() {
  return `
    window.__TAURI_INTERNALS__ = window.__TAURI_INTERNALS__ || {};
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = window.__TAURI_EVENT_PLUGIN_INTERNALS__ || {};
    localStorage.setItem("i18nextLng", "zh-CN");
    window.__TAURI_INTERNALS__.metadata = {
      currentWindow: { label: "main" },
      currentWebview: { windowLabel: "main", label: "main" }
    };
    const callbacks = new Map();
    const listeners = new Map();
    window.__TAURI_INTERNALS__.transformCallback = (cb, once = false) => {
      const id = window.crypto.getRandomValues(new Uint32Array(1))[0];
      callbacks.set(id, (data) => {
        if (once) callbacks.delete(id);
        return cb && cb(data);
      });
      return id;
    };
    window.__TAURI_INTERNALS__.unregisterCallback = (id) => callbacks.delete(id);
    window.__TAURI_INTERNALS__.runCallback = (id, data) => {
      const cb = callbacks.get(id);
      if (cb) cb(data);
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener = (event, id) => {
      const arr = listeners.get(event);
      if (arr) {
        const idx = arr.indexOf(id);
        if (idx !== -1) arr.splice(idx, 1);
      }
    };
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "plugin:event|listen") {
        if (!listeners.has(args.event)) listeners.set(args.event, []);
        listeners.get(args.event).push(args.handler);
        return args.handler;
      }
      if (cmd === "plugin:event|emit") {
        const arr = listeners.get(args.event) || [];
        for (const id of arr) window.__TAURI_INTERNALS__.runCallback(id, args.payload);
        return null;
      }
      if (cmd === "plugin:event|unlisten") {
        window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener(args.event, args.id);
        return null;
      }
      switch (cmd) {
        case "connection_has_store": return false;
        case "ssh_list_sessions": return [];
        case "ssh_list_port_forwards": return [];
        case "ssh_audit_list": return [];
        case "db_list_connections": return [];
        case "db_history_list": return [];
        case "db_test_connection":
          return 42;
        case "db_connect":
          return "mock-conn-" + Date.now();
        case "db_disconnect":
          return null;
        case "db_list_databases":
          return ["mock_db"];
        case "db_list_tables":
          return [];
        case "db_describe_table":
          return [];
        case "db_execute":
          return { columns: [], rows: [], affectedRows: 0, executionTimeMs: 1, isQuery: true, lastInsertId: null, warning: null };
        case "db_cancel_query":
          return null;
        case "db_history_clear":
          return null;
        case "db_history_add":
          return 1;
        case "ssh_recording_list": return [];
        case "ssh_key_list": return [];
        case "ssh_key_test": return {
          keyType: "ssh-ed25519",
          fingerprint: "SHA256: mockfingerprintfor testing purposes only",
          publicKey: "ssh-ed25519 AAAA mock test key",
          hasPassphrase: false,
          bits: 256,
          comment: null
        };
        case "ssh_key_import": return {
          id: "mock-key-" + Date.now(),
          name: (args && args.name) || "Mock Key",
          keyType: "ssh-ed25519",
          fingerprint: "SHA256: mockfingerprintfor testing purposes only",
          path: (args && args.path) || "/mock/path",
          publicKey: "ssh-ed25519 AAAA mock test key",
          hasPassphrase: false,
          bits: 256,
          comment: null,
          addedAt: Math.floor(Date.now() / 1000)
        };
        case "ssh_key_delete": return true;
        case "config_get": return {
          theme: "auto",
          language: "zh-CN",
          terminal: { fontFamily: "monospace", fontSize: 14, cursorBlink: true, scrollback: 10000 },
          ssh: { defaultTimeout: 30, keepaliveInterval: 15, strictHostKeyChecking: true },
          security: { autoLockMinutes: 30, requireMasterPassword: false }
        };
        case "keychain_has_master_password": return false;
        case "keychain_get_master_password": return null;
        default:
          console.warn("[TAURI MOCK] unhandled command:", cmd, args);
          return null;
      }
    };
  `;
}
