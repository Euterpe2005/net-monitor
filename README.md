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

- 后端：Node.js
- 数据库：SQLite（待确认）
- 前端：HTML / CSS / JavaScript（无框架）
- 认证：注册 / 登录，JWT 令牌
- 实时推送：WebSocket
- 接口文档：OpenAPI 3（`openapi.yaml`），用 Swagger UI 在 `/docs` 展示

## 项目结构

```
net-monitor/
├── README.md            项目说明（本文件）
├── openapi.yaml         接口文档（正式版本）
├── server/              后端代码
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

**完整运行：** （待后端完成后补充：安装依赖、启动命令、访问地址）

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

- 功能：定义前后端之间的所有接口（共 9 个），是前后端开发的共同依据
- 文件：`openapi.yaml`（正式版本）、`docs/api-docs.html`（离线预览）
- 依赖：无
- 运行/测试：双击 `docs/api-docs.html` 用浏览器打开（需联网）；或把 `openapi.yaml` 内容粘贴到 https://editor.swagger.io
- 说明：
  - 除注册和登录外，所有接口都需要登录（请求头带 `Authorization: Bearer <令牌>`）
  - 所有用户共用同一套监控目标
  - WebSocket 实时推送不在此文档中，格式另行说明
- 更新记录：
  - 2026-10-19 — v0.1 草案，待 hzj 确认

### 后端接口与数据库（负责人：hzj）

（待填写）

### 检测引擎（负责人：hzj）

（待填写）

### 前端面板（负责人：Eric）

- 功能：登录 / 注册、监控面板（目标卡片、告警条、汇总数字）、目标详情（分层诊断、延迟趋势图、检测历史）、添加 / 编辑 / 删除目标、立即检测、实时更新
- 文件：
  - `public/index.html` — 页面入口
  - `public/css/style.css` — 样式（玻璃质感，配色和字体变量都在文件开头）
  - `public/js/api.js` — 调用后端接口的唯一入口，每个函数对应 `openapi.yaml` 里的一个接口；负责 JWT 令牌和错误处理
  - `public/js/app.js` — 页面逻辑：渲染、路由（`#/` 监控面板，`#/targets/5` 详情）、事件处理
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

### 前后端约定（hzj 写后端时请看）

前端已经按下面的约定写好，后端照着实现就能直接对接：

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
