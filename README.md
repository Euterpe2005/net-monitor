# net-monitor：三层网络监控面板

网络管理课期末答辩项目。系统定时对一组主机和服务做三层检测（ICMP / TCP / HTTP），在网页上实时显示状态，出故障时告警，并判断故障出在哪一层。

## 小组成员与分工

| 成员 | 角色 | 负责 |
|---|---|---|
| Eric | 组长 · 前端 | 项目骨架、OpenAPI 草案、前端、合并代码、初版 PPT |
| hzj | 后端 | 接口、数据库、三层检测引擎 |
| pyc | 网络原理 | 原理整理、故障定位表（材料放 `docs/`） |
| jjw | 测试负责人 · Mac | Mac 测试、汇总所有问题 |
| sjy | 演示 · PPT · Windows 测试 | 完善 PPT、演示脚本、Windows 测试、备用录屏 |

## 技术栈

- 后端：Node.js / Express
- 数据库：SQLite（已实现，持久化用户、监控目标和检测历史）
- 前端：HTML / CSS / JavaScript（无框架）
- 认证：注册 / 登录，JWT 令牌
- 实时推送：WebSocket（检测完成后推送结果）
- 接口文档：OpenAPI 3（`openapi.yaml`），用 Swagger UI 在 `/docs` 展示

## 项目结构

```
net-monitor/
├── README.md            项目说明（本文件）
├── openapi.yaml         接口文档（正式版本）
├── package.json         npm 依赖与启动脚本
├── .env                 本地环境配置（不要提交密钥）
├── server/              后端代码（认证、数据库、目标管理、检测与推送）
│   ├── index.js         Express 服务入口
│   ├── auth.js          注册、登录、JWT 认证
│   ├── db.js            SQLite 数据库
│   ├── targets.js       监控目标与检测历史 API
│   ├── checker.js       ICMP / TCP / HTTP 检测及诊断
│   └── test-settings.js 本地开发故障模拟开关
├── public/              前端页面
└── docs/                演讲材料、原理整理
    └── api-docs.html    接口文档离线预览
```

## 环境准备（第一次使用必读）

1. 安装 Node.js（LTS 版本）：https://nodejs.org

   检查：`node -v`

2. 安装 Git：https://git-scm.com

   检查：`git --version`

3. 设置 Git 身份（要提交代码的人必须设置，名字和邮箱与 GitHub 账号一致）：

   ```
   git config --global user.name "你的名字"
   git config --global user.email "你的GitHub注册邮箱"
   ```

4. 下载项目（项目文件夹路径不要有中文和空格，也不要放在 OneDrive 同步的文件夹里）：

   ```
   git clone https://github.com/Euterpe2005/net-monitor.git
   ```

   如果报错 `Failed to connect to github.com port 443`，是网络连不上 GitHub，请检查网络或代理后重试。

## 如何运行

**只看前端（不需要后端）：** 直接双击 `public/index.html`，或在 VS Code 里用 Live Server 打开。页面会自动进入"模拟模式"，数据由浏览器模拟，演示账号 `eric` / `secret123`。

**完整运行（连接真实后端）：**

1. 在项目根目录安装依赖：

   ```powershell
   npm install
   ```

2. 在项目根目录配置 `.env`。至少确保项目需要的 JWT 密钥已配置；如需使用网页上的 ICMP 故障模拟开关，再设置：

   ```dotenv
   NODE_ENV=development
   SIMULATE_ICMP_FAILURE=false
   ```

   `JWT_SECRET` 请使用本地生成的随机密钥，不要复制他人的密钥，也不要把 `.env` 提交到 Git。实际必需变量以 `server/` 源码为准。

3. 启动服务器：

   ```powershell
   npm.cmd start
   ```

   在 Windows PowerShell 中使用 `npm.cmd` 可避免部分环境下 `npm.ps1` 执行策略问题；其他终端也可使用 `npm start`。

4. 浏览器打开 `http://localhost:3000`，注册或登录后使用监控面板。接口文档入口为 `http://localhost:3000/docs`。

5. 保持运行服务器的终端开启。若提示 `EADDRINUSE ... 3000`，说明 3000 端口已被占用；优先回到旧终端按 `Ctrl + C` 停止旧服务，不要重复启动。

**说明：** 真实检测依赖服务器所在系统的网络环境和 Ping 命令；目前已在 Windows 本地环境验证。Mac 测试由测试负责人继续进行。

## 协作规则

- 只有 Eric 和 hzj 提交代码；其他成员的材料发给 Eric 放进 `docs/`
- 每次提交都要更新本 README：对应模块的说明 + 更新日志
- `openapi.yaml` 确定后，任何接口改动需 Eric 和 hzj 都同意
- `openapi.yaml` 改动后，需要重新生成 `docs/api-docs.html`

## 模块说明

每个模块按以下格式填写，由负责人维护：

```
### 模块名（负责人：xxx）
- 功能：这个模块做什么
- 文件：涉及哪些文件
- 依赖：需要安装什么（npm 包、系统要求）
- 运行/测试：具体命令 + 预期结果
- 更新记录：日期 — 改了什么
```

### 接口文档 OpenAPI（负责人：Eric、hzj）

- 功能：定义前后端之间的基础接口（初版共 9 个），是前后端开发的共同依据；新增测试设置接口需同步更新文档
- 文件：`openapi.yaml`（正式版本）、`docs/api-docs.html`（离线预览）
- 依赖：无
- 运行/测试：双击 `docs/api-docs.html` 用浏览器打开（需联网）；或把 `openapi.yaml` 内容粘贴到 https://editor.swagger.io
- 说明：
  - 除注册和登录外，所有接口都需要登录（请求头带 `Authorization: Bearer <令牌>`）
  - 所有用户共用同一套监控目标
  - WebSocket 实时推送不在此文档中，格式另行说明
- 更新记录：
  - 2026-10-19 — v0.1 草案，待 hzj 确认
  - 2026-10-20 — 后端已对接基础接口；新增本地测试接口 `GET/PUT /api/test-settings/icmp`，**待与 Eric 确认并更新 `openapi.yaml` 及离线预览**

### 后端接口与数据库（负责人：hzj）

- 功能：基于 Express 提供注册、登录、JWT 鉴权、监控目标增删改查、单目标立即检测、检测历史查询；使用 SQLite 保存用户、目标和每次检测结果。
- 文件：
  - `server/index.js` — 服务启动、路由注册、静态资源及实时推送集成
  - `server/auth.js` — 注册、登录和 `requireAuth` JWT 验证
  - `server/db.js` — SQLite 初始化和数据访问
  - `server/targets.js` — 监控目标、检测历史、手动检测 API
  - `server/test-settings.js` — 本地开发环境 ICMP 模拟设置 API
- 主要接口（均以 `/api` 为前缀）：

  | 方法 | 路径 | 用途 |
  |---|---|---|
  | GET | `/targets` | 获取监控目标及最近一次检测结果 |
  | POST | `/targets` | 新建监控目标 |
  | GET | `/targets/{id}` | 获取目标详情 |
  | PUT | `/targets/{id}` | 更新目标 |
  | DELETE | `/targets/{id}` | 删除目标 |
  | GET | `/targets/{id}/checks?limit=20` | 查询检测历史（最新记录在前） |
  | POST | `/targets/{id}/check` | 手动触发一次检测 |
  | GET | `/test-settings/icmp` | 获取 ICMP 模拟开关状态（开发环境） |
  | PUT | `/test-settings/icmp` | 修改 ICMP 模拟开关状态（开发环境） |

  注册与登录接口按 `openapi.yaml` 和 `server/auth.js` 实际定义使用；上述测试设置接口是后续增加的开发辅助接口，尚需同步到 OpenAPI。
- 依赖：Node.js、项目 `package.json` 中的 npm 依赖、SQLite；登录接口以外的业务接口需要 JWT。
- 运行/测试：执行 `npm.cmd start`；在 `http://localhost:3000` 注册、登录、添加目标、修改目标、查询历史，浏览器 Network 可看到对应接口返回成功状态。检测记录可在刷新后继续查看。
- 更新记录：
  - 2026-10-20 — 完成真实后端、SQLite、JWT 与前端基础接口对接。
  - 2026-10-20 — 增加本地开发用 ICMP 故障模拟设置接口；要求已登录、开发环境及本机访问。

### 检测引擎（负责人：hzj）

- 功能：依次执行 ICMP（网络层可达性）、TCP（指定端口连接）、HTTP（应用层响应）检测；记录各层状态、延迟和错误信息，并据此判断故障层级。
- 文件：`server/checker.js`；定时调度和 WebSocket 集成由后端服务相关模块负责；`server/test-settings.js` 提供动态模拟状态。
- 诊断规则与演示：

  | 测试场景 | ICMP | TCP | HTTP | 诊断 |
  |---|---|---|---|---|
  | 正常服务 | 可达 | 已连接 | 200 OK | 正常 |
  | TCP 故障测试（关闭的端口，如 59999） | 可达 | 连接被拒绝 | 跳过或未配置 | 传输层故障 |
  | HTTP 故障测试（返回 404 的 URL） | 可达 | 已连接 | 404 | 应用层故障 |
  | ICMP 故障测试（开发开关开启） | 模拟超时 | 跳过 | 跳过 | 网络层故障 |

- 自动检测：约每 30 秒对目标执行检测；也可以通过“立即全部检测”或目标详情手动触发。结果保存到 SQLite，并通过 WebSocket 推送给在线页面。
- 故障模拟：监控面板“模拟 ICMP 故障”开关通过 `GET/PUT /api/test-settings/icmp` 读取和修改服务器内存中的状态；只对名称为 `ICMP故障测试` 的演示目标生效，不修改其他目标的真实检测。服务器重启后开关默认关闭。
- 安全限制：模拟接口需要 JWT、`NODE_ENV=development` 和本机访问；仅用于开发/答辩演示，不应用于生产环境。当前检测范围也有本地测试安全限制，不能据此声称支持任意互联网主机。
- 运行/测试：启动服务，创建本地测试目标；先确认正常 ICMP/TCP/HTTP 结果，再分别验证 TCP 连接拒绝、HTTP 404 和 ICMP 模拟超时，检查告警、诊断层级、历史记录与实时更新。
- 更新记录：
  - 2026-10-20 — 完成三层真实检测、故障分类、定时检测与 WebSocket 实时更新。
  - 2026-10-20 — 完成 ICMP 模拟开关的前后端联动及开发环境限制。

### 前端面板（负责人：Eric）

- 功能：登录 / 注册、监控面板（目标卡片、告警条、汇总数字）、目标详情（分层诊断、延迟趋势图、检测历史）、添加 / 编辑 / 删除目标、立即检测、实时更新
- 文件：
  - `public/index.html` — 页面入口
  - `public/css/style.css` — 样式（玻璃质感，配色和字体变量都在文件开头）
  - `public/js/api.js` — 调用后端接口的统一入口；负责 JWT 令牌、错误处理及新增的 ICMP 测试设置接口
  - `public/js/app.js` — 页面逻辑：渲染、路由（`#/` 监控面板，`#/targets/5` 详情）、事件处理及 ICMP 模拟开关状态同步
  - `public/js/mock.js` — 模拟后端，按 `openapi.yaml` 实现了全部 9 个接口，后端完成前用来单独测试前端
- 依赖：无（纯 HTML / CSS / JavaScript，没有框架，不需要 npm install）
- 运行/测试：
  - 只有页面由后端提供时（端口 3000，`http://localhost:3000`）才连接真后端
  - 其他打开方式都自动进入模拟模式：双击 `public/index.html`、用 VS Code Live Server 打开（端口 5500）等
  - 网址加 `?mock` 可在 3000 端口也强制使用模拟模式；后端端口如果改了，修改 `api.js` 开头的 `BACKEND_PORT`
  - 模拟模式里的故障演示：`localhost` 的 8082 端口 = 传输层故障；主机 `192.0.2.1` = 网络层故障
- 安全：所有用户输入在显示前都经过转义（`esc()`），防止 XSS
- 更新记录：
  - 2026-10-20 — 第一版完成，模拟模式下全部功能可用，待接入后端
  - 2026-10-20 — 与真实后端联调完成；在“立即全部检测”旁增加开发用 ICMP 故障模拟开关（hzj 联调修改 `api.js`、`app.js`）

### 前后端约定（hzj 写后端时请看）

前后端按以下约定对接（基础功能已联调）：

1. **静态页面**：后端把 `public/` 文件夹作为静态文件提供，访问 `http://localhost:3000/` 就打开 `public/index.html`
2. **接口路径**：所有接口都在 `/api` 下（和 `openapi.yaml` 的 `servers` 一致），例如 `GET /api/targets`
3. **接口文档**：`/docs` 显示 Swagger UI，读取仓库里的 `openapi.yaml`（顶栏"接口文档"链接到这里）
4. **错误格式**：出错时返回 `{"error": "错误说明"}`，前端会直接把 `error` 显示给用户，所以请写成中文
5. **添加 / 修改目标后立即检测一次**：`POST /targets` 和 `PUT /targets/{id}` 返回的 `latest` 最好已经有结果，否则卡片会显示"等待检测"
6. **检测历史顺序**：`GET /targets/{id}/checks` 返回最新的在前
7. **检测间隔**：每 30 秒自动检测一次所有目标（前端页面文字写的是 30 秒）

#### WebSocket 推送格式

- 地址：`ws://localhost:3000/ws?token=<JWT 令牌>`（浏览器的 WebSocket 不能自定义请求头，所以令牌放在网址参数里；令牌无效时直接关闭连接）
- 服务器 → 浏览器，JSON 格式：

| 消息 | 什么时候发 |
|---|---|
| `{"type": "check", "targetId": 1, "check": {...}}` | 每完成一次检测（定时或手动），`check` 的格式和 `openapi.yaml` 里的 `CheckResult` 完全一样 |
| `{"type": "targets-changed"}` | 有人添加、修改或删除了目标，其他人的页面会重新加载列表 |

- 前端断线后会自动重连，断线期间每 30 秒调用一次接口刷新，所以 WebSocket 暂时没做好也不影响使用

## 更新日志

| 日期 | 成员 | 内容 |
|---|---|---|
| 2026-10-19 | Eric | 建立仓库、`.gitignore`、`.gitattributes`、README 骨架 |
| 2026-10-19 | Eric | 新增 OpenAPI 草案 v0.1 和离线预览页 `docs/api-docs.html` |
| 2026-10-20 | Eric | 前端第一版（`public/`），含模拟后端；README 补充前后端约定和 WebSocket 推送格式 |
| 2026-10-20 | hzj | 完成 Express 后端、SQLite、JWT、监控目标及检测历史接口、三层检测、30 秒自动检测和 WebSocket 联调 |
| 2026-10-20 | hzj | 完成 ICMP 故障模拟开关（前端控件、API、后端状态管理及检测引擎联动），修复开发环境配置问题 |
| 2026-10-20 | hzj / Eric 待确认 | 新增测试设置接口尚需同步 `openapi.yaml` 和 `docs/api-docs.html` |
