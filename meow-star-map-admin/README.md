# 喵星图管理后台（meow-star-map-admin）

远程管理控制台：接收客户端上报数据（崩溃 / 错误 / 使用 / 插件健康），并提供账号与权限管理。

## 目录结构

- `server/` — API 服务：Fastify 5 + Drizzle ORM + MySQL 8（mysql2）+ CASL 7 RBAC
- `web/` — 管理控制台前端：Vue 3 + Vite + Element Plus + CASL

## 角色与权限

RBAC 数据落库、由角色聚合出 CASL 规则：

```
users ──< user_roles >── roles ──< role_permissions(action, subject)
```

| 角色       | 标识             | 权限                     | 说明               |
| ---------- | ---------------- | ------------------------ | ------------------ |
| `admin`    | `role-admin`     | `manage all`             | 内置，不可编辑/删除 |
| `operator` | `role-operator`  | `read Report`、`read Metrics` | 内置，不可编辑/删除 |
| 自定义角色 | 接口创建         | 从权限目录勾选           | 可编辑/删除         |

权限目录（可授予范围）：`Report`（查看/删除）、`Metrics`（查看数据看板）、`User`（查看/新建/修改/删除）、`Role`（查看/新建/修改/删除）。

管理保护：不能授予超出自身权限的权限点/角色（`CANNOT_GRANT`）、不能修改自己的角色或删除自己（`SELF_MODIFY`）、不能移除最后一个管理员（`LAST_ADMIN`）、使用中的角色不可删除（`ROLE_IN_USE`）。

CASL 规则由 `GET /api/me` 统一下发，前端用同一份规则构建能力（`createMongoAbility`），前后端权限口径一致。

## server 快速开始

> 依赖本地 MySQL 8 实例；连接串写在 `.env.dev`（不入仓），首次启动自动建库建表。

```bash
cd server
npm install
cp .env.example .env.dev   # 填入 DATABASE_URL
npm run seed:admin         # 创建默认管理员 admin / admin123（生产环境务必改密）
npm run dev                # http://127.0.0.1:8787
```

### 环境变量

| 变量                        | 默认值                                        | 说明                                    |
| --------------------------- | --------------------------------------------- | --------------------------------------- |
| `HOST`                      | `127.0.0.1`                                   | 监听地址                                |
| `PORT`                      | `8787`                                        | 监听端口                                |
| `DATABASE_URL`              | `mysql://root@127.0.0.1:3306/meow_star_map_admin` | MySQL 8 连接串（库不存在时自动创建）    |
| `TEST_DATABASE_URL`         | 派生自 `DATABASE_URL`                         | 测试库（默认 `<库名>_test_<worker>` 自动建） |
| `SESSION_TTL_HOURS`         | `24`                                          | 会话有效期                              |
| `LOGIN_RATE_WINDOW_SECONDS` | `300`                                         | 登录限速窗口                            |
| `LOGIN_RATE_MAX_FAILURES`   | `5`                                           | 窗口内最大失败次数                      |
| `ADMIN_USERNAME`            | `admin`                                       | seed 管理员用户名                       |
| `ADMIN_PASSWORD`            | `admin123`                                    | seed 管理员密码                         |

环境文件默认为 `.env.dev`，可用 `ENV_FILE` 指定其他文件；已存在的进程环境变量优先。

### API 一览

- `GET  /api/health` — 健康检查
- `POST /api/login` / `POST /api/logout` — 会话登录 / 登出（httpOnly cookie）
- `GET  /api/me` — 当前用户与 CASL 规则
- `POST /api/v1/reports` — 客户端上报（无需登录）
- `GET  /api/admin/reports` — 分页查询上报（需 `read Report`）
- `POST /api/v1/telemetry/events` — 埋点上报：日活 / 安装 / 卸载 / 安装异常（不鉴权，入队后 202；队列满 429）
- `GET  /api/admin/metrics/overview` — 首页看板数据（`?days=` 默认 7，或 `?from=&to=` 自定义区间；含今日实时块与三个比率；需 `read Metrics`）
- `GET  /api/admin/users` / `POST /api/admin/users` / `DELETE /api/admin/users/:id` — 用户管理（需对应 `User` 权限）
- `PUT  /api/admin/users/:id/roles` — 分配用户角色
- `GET  /api/admin/roles` / `POST /api/admin/roles` / `PUT /api/admin/roles/:id` / `DELETE /api/admin/roles/:id` — 角色管理（需对应 `Role` 权限）
- `GET  /api/admin/permissions` — 权限目录（角色编辑器用）

错误响应统一为 `{ error: { code, message, details? } }`。

### 上报契约导出

`npm run export:schema` 产出 `schemas/report.schema.json`（zod → JSON Schema，语言无关），客户端与第三方按此契约对接。

## 埋点与数据看板

`telemetry_events` 存**日维度计数事件**（与 `reports` 的逐条明细分开）：

| 事件 | 上报方 | 计数口径 | 幂等键 |
| --- | --- | --- | --- |
| `client_dau` | 客户端 | 同设备同日只计一次 | 留空 |
| `installer_install` | 安装器 | 每次安装/覆盖升级各计一次 | 每次动作唯一 |
| `installer_uninstall` | 安装器 | 每次卸载各计一次 | 每次动作唯一 |
| `installer_install_failed` | 安装器 | 每次安装异常各计一次 | 每次动作唯一 |

- **日归属**：服务端按 UTC+8 切日（`day` 列），与上报方所在时区无关；看板一律按 `day` 聚合。
- **上报入口**：不鉴权；校验后进入有界队列（容量 2000、批量 50、单条 body ≤ 8KB），入队即返回 202，队列满回 429、超大包回 413；`onClose` 前会排空。客户端与安装器对响应只做本地日志，不向用户提示。落库使用 `INSERT IGNORE`，由唯一键静默去重。
- **异常事件载荷**：`installer_install_failed` 的 `payload` 含 `stage` / `message` / `installDir` / `lastLog`（文本各按字符截断 200，用于定位失败目录与阶段）。
- **幂等**：唯一键 `(day, event, device_id, dedupe_key)`，网络重试不会重复计数；卸载与安装是不同事件，独立计数、不互相抵消。
- **看板接口**：`GET /api/admin/metrics/overview` 一次返回「DAU 趋势 + 今日实时块 + 区间汇总 + 三个比率」。区间参数化：`?days=7`（默认，上限 180）或 `?from=YYYY-MM-DD&to=YYYY-MM-DD`；聚合逻辑按区间复用同一组查询（`src/metrics/aggregate.ts`），加新维度只传区间，不新增接口。首页每 10 秒轮询（页面不可见时暂停）。
- **首页实现**：展示层全部用 Element Plus（`el-card` / `el-statistic` / `el-row`·`el-col` / `el-divider` / `el-text` / `el-button`），颜色一律引用 `--el-*` 主题变量，不写死十六进制；Element Plus 没有图表组件，DAU 趋势图是**无依赖手写 SVG**（同样只引用主题变量），不额外引入图表库。
- **比率口径**：最新版更新率 = 使用最新版本的去重设备 ÷ 区间去重设备；卸载率 = 卸载数 ÷ 安装数；安装失败率 = 安装异常数 ÷（安装数 + 安装异常数）。

## web 快速开始

```bash
cd web
npm install
npm run dev   # http://localhost:5173，/api 代理到 127.0.0.1:8787
```

先启动 server 再启动 web，使用 seed 的管理员账号登录。

登录后落在**首页（数据看板）**；左侧菜单为「首页」+「系统管理」（用户管理、角色权限）两项，其中系统管理保持原来的二级分组。

## 部署（服务器）

前端与后端都运行在服务器上，不产出 exe：

- **server**：`npm run build` 产出 `dist/`，以 `npm start` 启动，环境变量提供 `HOST` / `PORT` / `DATABASE_URL` 等；进程常驻交给服务器上的进程管理器（systemd / pm2 / 容器）托管。
- **web**：`npm run build` 产出静态文件，由 Nginx / Caddy 托管，并把 `/api` 反向代理到 server。
- **MySQL 8** 独立部署；连接串与初始管理员口令只走环境变量，不入仓。

## 命令

- `server/`：`dev` `build` `start` `test` `test:watch` `typecheck` `lint` `seed:admin` `export:schema`
- `web/`：`dev` `build` `preview` `test` `typecheck` `lint`

逐条说明（含 Vite 端口/代理）见 [`docs/DEVELOPMENT.md`](../docs/DEVELOPMENT.md) 的「脚本与 Vite 命令」。

## 测试

- server：单元/集成测试（密码、会话、限速、RBAC、上报契约、埋点上报与看板聚合、路由）；需本地 MySQL 8，测试库按 worker 自动派生（`<库名>_test_<worker>`）并自动建表
- web：RBAC 导航过滤测试；数据看板页依赖 `Metrics` 权限才出现在导航
