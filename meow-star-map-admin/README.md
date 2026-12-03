# 喵星图管理后台（meow-star-map-admin）

远程管理控制台：接收客户端上报数据（崩溃 / 错误 / 使用 / 插件健康），并提供账号与权限管理。

## 目录结构

- `server/` — API 服务：Fastify 5 + Drizzle ORM + better-sqlite3 + CASL 7 RBAC
- `web/` — 管理控制台前端：React 19 + Vite + Tailwind + CASL

## 角色与权限

| 角色       | 权限                                       |
| ---------- | ------------------------------------------ |
| `admin`    | 管理全部资源                               |
| `operator` | 只读查看上报数据                           |

CASL 规则由 `GET /api/me` 统一下发，前端用同一份规则构建能力（`createMongoAbility`），前后端权限口径一致。

## server 快速开始

```bash
cd server
npm install
cp .env.example .env   # 可选，不建则使用默认值
npm run seed:admin     # 创建默认管理员 admin / admin123（生产环境务必改密）
npm run dev            # http://127.0.0.1:8787
```

### 环境变量

| 变量                        | 默认值              | 说明                   |
| --------------------------- | ------------------- | ---------------------- |
| `HOST`                      | `127.0.0.1`         | 监听地址               |
| `PORT`                      | `8787`              | 监听端口               |
| `DB_PATH`                   | `./data/admin.db`   | SQLite 文件路径（WAL） |
| `SESSION_TTL_HOURS`         | `24`                | 会话有效期             |
| `LOGIN_RATE_WINDOW_SECONDS` | `300`               | 登录限速窗口           |
| `LOGIN_RATE_MAX_FAILURES`   | `5`                 | 窗口内最大失败次数     |
| `ADMIN_USERNAME`            | `admin`             | seed 管理员用户名      |
| `ADMIN_PASSWORD`            | `admin123`          | seed 管理员密码        |

### API 一览

- `GET  /api/health` — 健康检查
- `POST /api/auth/login` / `POST /api/auth/logout` — 会话登录 / 登出（httpOnly cookie）
- `GET  /api/me` — 当前用户与 CASL 规则
- `POST /api/v1/reports` — 客户端上报（无需登录）
- `GET  /api/admin/reports` — 分页查询上报（需 `read Report`）
- `GET  /api/admin/users` — 用户列表（仅 admin）

错误响应统一为 `{ error: { code, message, details? } }`。

### 上报契约导出

`npm run export:schema` 产出 `schemas/report.schema.json`（zod → JSON Schema，语言无关），客户端与第三方按此契约对接。

## web 快速开始

```bash
cd web
npm install
npm run dev   # http://localhost:5173，/api 代理到 127.0.0.1:8787
```

先启动 server 再启动 web，使用 seed 的管理员账号登录。

## 命令

- `server/`：`dev` `build` `start` `test` `typecheck` `lint` `seed:admin` `export:schema`
- `web/`：`dev` `build` `preview` `test` `typecheck` `lint`

## 测试

- server：43 个单元/集成测试（密码、会话、限速、RBAC、契约校验、路由）
- web：RBAC 规则映射测试
