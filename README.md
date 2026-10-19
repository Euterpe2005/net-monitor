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

（待后端完成后补充：安装依赖、启动命令、访问地址）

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

（待填写）

## 更新日志

| 日期 | 成员 | 内容 |
|---|---|---|
| 2026-10-19 | Eric | 建立仓库、`.gitignore`、`.gitattributes`、README 骨架 |
| 2026-10-19 | Eric | 新增 OpenAPI 草案 v0.1 和离线预览页 `docs/api-docs.html` |