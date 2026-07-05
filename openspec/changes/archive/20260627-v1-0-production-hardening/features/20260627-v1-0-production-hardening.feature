Feature: v1.0 生产就绪硬化

  Background:
    Given 用户已安装 ssh-echo v1.0
    And 应用已启动并显示首页

  Scenario: AC-1 导出并导入加密连接配置
    Given 用户在连接管理页已保存至少 1 条 SSH 连接
    When 用户点击“导出”并输入主密码确认
    Then 系统生成加密 JSON 文件到用户选择的路径
    When 用户在新的应用实例点击“导入”并选择该 JSON 文件
    And 用户输入正确主密码
    Then 连接列表与导出前一致，包含标签和顺序

  Scenario: AC-2 使用系统钥匙串记住主密码
    Given 用户首次打开连接库并输入主密码
    When 用户勾选“使用系统钥匙串记住主密码”并确认
    And 用户完全退出应用后重新启动
    Then 应用自动解锁连接库并显示已保存连接

  Scenario: AC-3 停止远程转发后释放服务器端口
    Given 用户已连接 SSH 会话并创建远程转发规则
    And 远程服务器上存在对应监听端口
    When 用户在端口转发页点击“停止”
    Then 远程服务器上对应监听端口消失
    And 前端规则列表显示该规则已停止

  Scenario: AC-4 后端错误以 toast 提示用户
    Given 用户位于终端页面
    When 后端执行 Tauri 命令失败（例如向已断开会话写入）
    Then 页面顶部出现错误 toast，显示人类可读的错误信息

  Scenario: AC-5 CI 构建 Windows 安装包
    Given 开发者在 main 分支推送 v1.0.0 tag
    When GitHub Actions release workflow 执行完成
    Then artifacts 中包含 Windows `.msi` 或 `.exe` 安装包
    And 安装包可在干净 Windows VM 中安装并启动
