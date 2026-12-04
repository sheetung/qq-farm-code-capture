# QQ农场抓 Code（DSH 插件）

一个 DeepSeek Harness（DSH）插件：在 Windows 上从**电脑版 QQ** 抓取一次新的 **QQ农场登录 Code**。它会临时生成并信任一个本地证书、启动本地中间人代理、把 Windows 系统代理指过去，从游戏网关 `gate-obt.nqf.qq.com` 的握手 URL 里读出 `?code=...`，随后自动恢复原系统代理并移除临时证书。**证书在首次抓取时自动生成，无需手动准备。**

提供两种用法：

- **侧边栏页面**：左侧栏「QQ农场抓Code」→ 打开抓取页面 → 点「开始抓取」→ 显示 Code 并一键复制；
- **对话工具**：对智能体说“帮我抓 QQ 农场 Code”，调用模型工具 `qq_farm_capture_code`。

## 功能

- 通过本地 MITM 从 `wss://gate-obt.nqf.qq.com/prod/ws?...&code=...` 提取 `code`、`version` 与整条网关 URL；
- **首次使用自动生成证书**（PowerShell `New-SelfSignedCertificate`，存于 `%USERPROFILE%\.qq-farm-code-capture\certs`）；
- 抓取时自动把证书装入当前用户受信任根，结束后移除；
- 自动挑选空闲本地端口（默认从 18000 开始），不占用常用抓包工具的端口；
- 仅解密 `*.nqf.qq.com`，其余流量透明转发，不影响正常上网；
- 同时提供 DSH 侧边栏 UI 与模型工具。

## 环境要求

- Windows 10/11；
- DeepSeek Harness（Web/Desktop 均可，需支持插件）；
- 电脑版 QQ（QQ农场小程序运行在 PC QQ 内）；
- 首次抓取会调用 PowerShell 的 `New-SelfSignedCertificate`（Windows 自带）。

## 安装

在 DSH 中安装本目录：**Plugins → Add plugin → 选择本地目录**（或用插件管理器安装本目录）。启用后：

- 左侧栏出现「QQ农场抓Code」入口；
- 智能体获得 `qq_farm_capture_code` 工具。

无需任何证书准备步骤，第一次点「开始抓取」会自动生成。

## 使用

1. 关闭 Reqable / Charles 等其它抓包工具；
2. 在电脑版 QQ 里把 **QQ农场** 彻底关掉再重新打开（最稳是退出 QQ 重新登录）；
3. 左侧栏点「QQ农场抓Code」→「开始抓取」，等待抓到后复制 Code；
4. 把 Code 粘到 qq-farm-bot 一类工具的「手动填码（QQ小程序）」。

> Code 几分钟内失效且通常一次性，抓到请尽快使用。

## 工作原理

1. 首次抓取时自动生成一套本机证书（根 CA + `*.nqf.qq.com` 站点证书），保存在 `%USERPROFILE%\.qq-farm-code-capture\certs`；
2. 若根 CA 未在受信任根，则临时加入当前用户「受信任的根证书颁发机构」；
3. 记录当前系统代理（`ProxyEnable` / `ProxyServer` / `ProxyOverride`），改为指向本地代理端口；
4. 本地代理对 `*.nqf.qq.com` 做 TLS 中间人，读取 QQ农场小游戏的网关握手请求 URL，从中提取 `code`；
5. 抓取完成（或超时）后：停止代理、恢复系统代理、移除本次安装的临时根证书。

## 安全说明

- 仓库**不包含任何私钥或证书**；证书在每台机器首次抓取时自动生成，仅存于本机用户目录。
- 抓取期间会把本机生成的根证书临时加入「当前用户受信任根」，结束后自动移除；如异常中断残留，请在证书管理器中删除名为 `QQFarmCodeCapture Root CA` 的证书。
- 想彻底清除本机证书：删除目录 `%USERPROFILE%\.qq-farm-code-capture`，并从「受信任的根证书颁发机构」删除 `QQFarmCodeCapture Root CA`。
- Code 等同于登录凭据，请勿外传；抓包仅应在自己的设备与受信任网络上进行。

## 已知限制

- 仅支持在 Windows 上抓取**电脑版 QQ** 的 QQ农场；Android/iOS 端未适配。
- 依赖 Windows 自带的 `certutil`、`reg`、`powershell`。
- 若 18000 起连续 100 个端口都被占用则抓取失败，可通过工具参数 `port` 指定其它起始端口。
- 本项目与腾讯、QQ农场官方无关，仅供学习研究，使用风险自负。

## 目录结构

```
qq-farm-code-capture/
├─ index.js          # Host 插件：注册模型工具 + /api 抓取接口
├─ client.js         # 客户端 UI：左侧栏入口 + 抓取页面
├─ lib/capture.js    # 抓包/证书/代理核心逻辑（首次抓取自动生成证书）
├─ cordis.patch.yml
├─ locale/{en,zh}.json
├─ docs/DETAIL.md
└─ icon.svg
```

## License

MIT
