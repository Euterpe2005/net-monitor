# net-monitor：三层网络监控面板

网络管理课期末答辩项目。系统定时对一组主机和服务做三层检测（ICMP / TCP / HTTP），在网页上实时显示状态，出故障时告警，并判断故障出在哪一层。

## 小组成员与分工

| 成员 | 角色 | 负责 |
|---|---|---|
| 钱靖文 | 组长 · 前端 | 项目骨架、OpenAPI 草案、前端、合并代码、初版 PPT |
| 黄周璟 | 后端 | 接口、数据库、三层检测引擎 |
| 潘宇辰 | 网络原理 | 原理整理、故障定位表（材料放 `docs/`） |
| 金佳雯 | 测试负责人 · Mac | Mac 测试、汇总所有问题 |
| 孙靖宇 | 演示 · PPT · Windows 测试 | 完善 PPT、演示脚本、Windows 测试、备用录屏 |

## 技术栈

- 后端：Node.js / Express
- 数据库：SQLite（已实现，持久化用户、监控目标和检测历史）
- 前端：HTML / CSS / JavaScript（无框架）；立体三层图用 Canvas 绘制，动画用 GSAP；白天 / 黑夜两套主题
- 认证：注册 / 登录，JWT 令牌
- 实时推送：WebSocket（检测完成后推送结果）
- 接口文档：OpenAPI 3（`openapi.yaml`），用 Swagger UI 在 `/docs` 展示

## 项目结构

```
net-monitor/
├── README.md            项目说明（本文件）
├── openapi.yaml         接口文档（正式版本）
├── package.json         npm 依赖与启动脚本
├── .env.example         .env 的模板（复制成 .env 后填入自己的密钥）
├── server/              后端代码（认证、数据库、目标管理、检测与推送）
│   ├── index.js         Express 服务入口
│   ├── auth.js          注册、登录、JWT 认证
│   ├── db.js            SQLite 数据库
│   ├── targets.js       监控目标与检测历史 API
│   ├── checker.js       ICMP / TCP / HTTP 检测及诊断
│   ├── scheduler.js     每 30 秒自动检测
│   ├── ws.js            WebSocket 实时推送
│   └── demo-services.js 本机测试服务（制造真实故障，答辩演示用）
├── public/              前端页面（不需要 npm install）
│   ├── index.html       页面入口
│   ├── css/style.css    样式（白天 / 黑夜主题变量都在开头）
│   ├── js/api.js        调用后端接口的唯一入口
│   ├── js/app.js        页面逻辑：登录、总览、详情、弹窗、路由
│   ├── js/scene.js      立体三层图（Canvas）
│   ├── js/mock.js       模拟后端（不连后端时使用）
│   └── vendor/          GSAP 和字体，全部本地加载，断网也能用
└── docs/                演讲材料、原理整理
    ├── api-docs.html    接口文档离线预览
    └── screenshots/     界面截图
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

2. 配置 `.env`：把 `.env.example` 复制一份，改名为 `.env`，然后生成一个随机密钥填进去：

   ```powershell
   Copy-Item .env.example .env
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   把第二条命令输出的那串字符粘贴到 `.env` 里 `JWT_SECRET=` 的后面。只需要这一项。每个人用自己生成的密钥，`.env` 不会提交到 Git。

3. 启动服务器：

   ```powershell
   npm.cmd start
   ```

   在 Windows PowerShell 中使用 `npm.cmd` 可避免部分环境下 `npm.ps1` 执行策略问题；其他终端也可使用 `npm start`。

4. 浏览器打开 `http://localhost:3000`，注册或登录后使用监控面板。接口文档入口为 `http://localhost:3000/docs`。

5. 保持运行服务器的终端开启。若提示 `EADDRINUSE ... 3000`，说明 3000 端口已被占用；优先回到旧终端按 `Ctrl + C` 停止旧服务，不要重复启动。

6. （演示用，可选）另开一个终端，启动本机测试服务，用来制造真实故障：

   ```powershell
   npm.cmd run demo
   ```

   终端里会列出可以添加的演示目标，见下方"检测引擎"一节的演示表。

**环境要求：** Node.js 22.13 或更高版本（数据库使用 Node 内置的 SQLite）。ping 已适配 Windows 和 macOS / Linux，Mac 由测试负责人验证。

## 协作规则

- 只有钱靖文和黄周璟提交代码；其他成员的材料发给钱靖文放进 `docs/`
- 每次提交都要更新本 README：对应模块的说明 + 更新日志
- `openapi.yaml` 确定后，任何接口改动需钱靖文和黄周璟都同意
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

### 接口文档 OpenAPI（负责人：钱靖文、黄周璟）

- 功能：定义前后端之间的所有接口（共 9 个），是前后端开发的共同依据
- 文件：`openapi.yaml`（正式版本）、`docs/api-docs.html`（离线预览）
- 依赖：无
- 运行/测试：双击 `docs/api-docs.html` 用浏览器打开（需联网）；或把 `openapi.yaml` 内容粘贴到 https://editor.swagger.io
- 说明：
  - 除注册和登录外，所有接口都需要登录（请求头带 `Authorization: Bearer <令牌>`）
  - 所有用户共用同一套监控目标
  - WebSocket 实时推送不在此文档中，格式另行说明
- 更新记录：
  - 2026-10-19 — v0.1 草案，待黄周璟确认
  - 2026-10-20 — 后端已按此文档实现全部接口；后端运行时可在 `http://localhost:3000/docs` 查看

### 后端接口与数据库（负责人：黄周璟）

- 功能：基于 Express 提供注册、登录、JWT 鉴权、监控目标增删改查、单目标立即检测、检测历史查询；使用 SQLite 保存用户、目标和每次检测结果。
- 文件：
  - `server/index.js` — 服务启动、路由注册、静态资源及实时推送集成
  - `server/auth.js` — 注册、登录和 `requireAuth` JWT 验证
  - `server/db.js` — SQLite 初始化和数据访问
  - `server/targets.js` — 监控目标、检测历史、手动检测 API
  - `server/scheduler.js` — 每 30 秒并发检测所有目标
  - `server/ws.js` — WebSocket 推送（令牌验证、同源检查）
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

  另有注册 `POST /register`、登录 `POST /login`；接口文档页面 `/docs`。
- 依赖：Node.js、项目 `package.json` 中的 npm 依赖、SQLite；登录接口以外的业务接口需要 JWT。
- 运行/测试：执行 `npm.cmd start`；在 `http://localhost:3000` 注册、登录、添加目标、修改目标、查询历史，浏览器 Network 可看到对应接口返回成功状态。检测记录可在刷新后继续查看。
- 更新记录：
  - 2026-10-20 — 完成真实后端、SQLite、JWT 与前端基础接口对接。
  - 2026-10-20 — （钱靖文审查修改）移除 ICMP 模拟接口；添加 / 修改目标后立即检测；新增 `/docs` 接口文档页、`/api` 下的 JSON 404；目标列表改为按添加顺序；主机名格式校验

### 检测引擎（负责人：黄周璟）

- 功能：依次执行 ICMP（网络层可达性）、TCP（指定端口连接）、HTTP（应用层响应）检测；记录各层状态、延迟和错误信息，并据此判断故障层级。
- 文件：`server/checker.js`（检测）、`server/scheduler.js`（定时）、`server/demo-services.js`（本机测试服务）
- 诊断规则与演示：

  所有故障都是**真实检测**出来的，没有模拟开关。先运行 `npm.cmd run demo` 启动本机测试服务，再添加：

  | 演示目标 | 主机 | 端口 | HTTP 地址 | ICMP | TCP | HTTP | 诊断 |
  |---|---|---|---|---|---|---|---|
  | 正常 | 127.0.0.1 | 8081 | http://localhost:8081 | 可达 | 已连接 | 200 | 正常 |
  | 端口没有服务 | 127.0.0.1 | 8082 | http://localhost:8082 | 可达 | 连接被拒绝 | 跳过 | 传输层故障 |
  | 程序出错 | 127.0.0.1 | 8083 | http://localhost:8083 | 可达 | 已连接 | 500 | 应用层故障 |
  | 主机不可达 | 192.0.2.1 | 80 | （不填） | 超时 | 跳过 | 跳过 | 网络层故障 |

  `192.0.2.1` 是 RFC 5737 规定的文档专用测试地址，不会分配给任何真实设备，所以一定 ping 不通。
  公网示例：`https://www.baidu.com/不存在的页面` 会返回 404，产生应用层故障。

  现场演示：在运行 `npm run demo` 的终端按 Ctrl + C，8081 会在 30 秒内变成传输层故障并告警；重新运行即恢复。关掉 Wi-Fi 时，公网目标变成网络层故障，而本机目标仍然正常。

- 实现要点：
  - ICMP 调用系统 ping，参数按系统区分（Windows `-n 1 -w 3000`，macOS `-c 1 -W 3000`，Linux `-c 1 -W 3`）；延迟从 ping 输出的 `time=` 读取；以输出中是否有 `TTL=` 判断是否真的收到回复（Windows 收到"目标主机无法访问"时退出码也可能是成功）；先做 DNS 解析，域名错误记为 `ENOTFOUND`
  - TCP 用 Node 的 `net` 模块直接连接端口；HTTP 用 `fetch`，2xx / 3xx 正常，4xx / 5xx 为应用层故障；每层超时 3 秒
- 自动检测：每 30 秒同时检测所有目标；添加或修改目标后立即检测一次；也可以用"立即全部检测"或详情页"立即检测"手动触发。结果保存到 SQLite，并通过 WebSocket 推送给在线页面。
- 安全：主机名只允许字母、数字、点、短横线、冒号，且不能以 `-` 开头（主机名会作为参数传给 ping，防止被当成命令选项）
- 运行/测试：启动后端和测试服务，按上表添加四个演示目标，确认四种诊断结果、告警、历史记录与实时更新都正确。
- 更新记录：
  - 2026-10-20 — 完成三层真实检测、故障分类、定时检测与 WebSocket 实时更新。
  - 2026-10-20 — （钱靖文审查修改）去掉"只允许检测本机地址"的限制；ping 适配 macOS / Linux，改为从输出读取延迟并用 `TTL=` 判断回复；移除 ICMP 模拟开关，改用 `demo-services.js` 制造真实故障；定时检测改为并发

### 前端面板（负责人：钱靖文）

![总览（白天）](docs/screenshots/overview-light.png)

- 功能：
  - **登录 / 注册**
  - **总览**：立体三层图（自下而上：ICMP 网络层 → TCP 传输层 → HTTP 应用层）。每次检测是一个光点从底层往上穿，正常的穿过全部三层，故障的在失败那层撞出该层颜色的波纹；左侧是正常 / 断开数量、按层统计、故障卡片和"最近变化"
  - **目标详情**：分层诊断、单目标立体图、延迟趋势图（故障时段按故障层上色，检测中断会标出来，悬停看数值）、检测历史
  - 添加 / 编辑 / 删除目标、立即检测、WebSocket 实时更新、白天 / 黑夜主题切换、侧边栏收起
- 每一层一种故障颜色，全站统一：网络层红、传输层橙、应用层品红（`style.css` 里的 `--l-icmp`、`--l-tcp`、`--l-http`）
- 文件：
  - `public/index.html` — 页面入口
  - `public/css/style.css` — 样式；白天 / 黑夜两套主题变量都在文件开头，立体图用的颜色也在这里
  - `public/js/api.js` — 调用后端接口的唯一入口，每个函数对应 `openapi.yaml` 里的一个接口；负责 JWT 令牌和错误处理
  - `public/js/app.js` — 页面逻辑：渲染、路由（`#/login` 登录、`#/` 总览、`#/targets/5` 详情、`#/docs` 接口文档）、弹窗、事件处理
  - `public/js/scene.js` — 立体三层图，三种模式：总览全部目标、详情单个目标、登录页装饰
  - `public/js/mock.js` — 模拟后端，按 `openapi.yaml` 实现了全部 9 个接口，后端完成前用来单独测试前端
  - `public/vendor/` — GSAP 动画库和字体（Inter Tight、Noto Sans SC 常用字子集），都在本地，答辩现场断网也不影响；来源和许可证见 `public/vendor/README.md`
- 依赖：无（纯 HTML / CSS / JavaScript，没有框架，不需要 npm install）
- 运行/测试：
  - 只有页面由后端提供时（端口 3000，`http://localhost:3000`）才连接真后端
  - 其他打开方式都自动进入模拟模式：双击 `public/index.html`、用 VS Code Live Server 打开（端口 5500）等
  - 网址加 `?mock` 可在 3000 端口也强制使用模拟模式；后端端口如果改了，修改 `api.js` 开头的 `BACKEND_PORT`
  - 模拟模式里的故障演示：`localhost` 的 8082 端口 = 传输层故障；8083 端口 = 应用层故障；主机 `192.0.2.1` = 网络层故障
- 安全：所有用户输入在显示前都经过转义（`esc()`），防止 XSS
- 更新记录：
  - 2026-10-20 — 第一版完成，模拟模式下全部功能可用，待接入后端
  - 2026-10-20 — 与真实后端联调完成（黄周璟）
  - 2026-10-20 — 移除 ICMP 模拟开关；更多错误代码翻译成中文；主机名格式校验；模拟模式新增 8083 应用层故障，与本机测试服务一致
  - 2026-10-22 — 第二版：立体三层图、每层一种故障颜色、白天 / 黑夜主题、侧边栏、新的详情页（趋势图标出检测中断、悬停看数值）、接口文档页；GSAP 和字体改为本地加载；已与真实后端和 WebSocket 联调

### 前后端约定（黄周璟写后端时请看）

前后端按以下约定对接（基础功能已联调）：

1. **静态页面**：后端把 `public/` 文件夹作为静态文件提供，访问 `http://localhost:3000/` 就打开 `public/index.html`
2. **接口路径**：所有接口都在 `/api` 下（和 `openapi.yaml` 的 `servers` 一致），例如 `GET /api/targets`
3. **接口文档**：`/docs` 显示 Swagger UI，读取仓库里的 `openapi.yaml`（侧边栏"接口文档"页里的按钮链接到这里）
4. **错误格式**：出错时返回 `{"error": "错误说明"}`，前端会直接把 `error` 显示给用户，所以请写成中文
5. **添加 / 修改目标后立即检测一次**：接口先返回，检测在后台进行，几秒内通过 WebSocket 推送结果；在此之前卡片显示"等待检测"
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
| 2026-10-19 | 钱靖文 | 建立仓库、`.gitignore`、`.gitattributes`、README 骨架 |
| 2026-10-19 | 钱靖文 | 新增 OpenAPI 草案 v0.1 和离线预览页 `docs/api-docs.html` |
| 2026-10-20 | 钱靖文 | 前端第一版（`public/`），含模拟后端；README 补充前后端约定和 WebSocket 推送格式 |
| 2026-10-20 | 黄周璟 | 完成 Express 后端、SQLite、JWT、监控目标及检测历史接口、三层检测、30 秒自动检测和 WebSocket 联调 |
| 2026-10-20 | 黄周璟 | 完成 ICMP 故障模拟开关（前端控件、API、后端状态管理及检测引擎联动），修复开发环境配置问题 |
| 2026-10-20 | 钱靖文 | 审查黄周璟的分支并修改：支持公网目标、ping 跨平台、移除 ICMP 模拟开关、新增本机测试服务和 `/docs` 页面、`.env.example` |
| 2026-10-22 | 钱靖文 | 前端第二版（分支 `feat/frontend-v2`）：立体三层可视化、白天 / 黑夜主题、新详情页；GSAP 和字体本地化；README 更新 |
| 2026-10-22 | 钱靖文 | 修复实时推送时页面整块刷新（分支 `fix/no-flicker`）：连续推送合并成一次刷新，内容没变的部分不再重建 |
| 2026-10-22 | 钱靖文 | README 和代码注释里的成员拼音缩写改为中文全名 |
