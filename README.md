# 翠管家 · 公司内部管理系统

面向公司内部业务协同的中文全栈管理系统，使用 **TypeScript + Express + PostgreSQL**（后端）与 **React + Vite**（前端，npm workspaces：`backend`、`frontend`），前端采用统一的「墨翠」主题规范（[UI_THEME_20261117.md](docs/UI_THEME_20261117.md)），同时适配 PC 桌面端与微信 390px 移动端。

---

## 岗位工作台与核心能力

系统按后端会话严格鉴权，共支持 **8 个在用岗位**（历史 `assistant` 角色已停用）：

| 岗位 | 核心能力概览 |
| --- | --- |
| **BOSS（只读全局）** | 经营总览（开单营业额、客户收款、可见成本、毛利估/实际毛利、成本结构条、7 日趋势、渠道利润表）、直播间经营明细、收款与到账、投流数据、拍剪数据、工资汇总 |
| **客服（日常填报）** | 工作台首页（当月业绩与提成预估）、客户档案与客资跟进（零粉确认与当日撤回、预设无效原因与主管复核流转）、成交开单（直播间/私推、多件商品、10% 代购费、多币种收款与凭证上传、付款进度更新）、多笔订单跨月合并发货（运费归属主单并联动库房）、加工费关联与客户多付转预存余额抵扣、订单赠品核销、垫付报销（业务/福利品/直播间/办公四分类与未绑定福利品转绑新订单）、只读无效粉库、可配置的加粉/开单微信日报生成 |
| **客服主管** | 三模块工作台首页（本组加粉与咨询成本、本组业绩、本组客资存量）、本组客资情况（支持按全部存量 / 自然周 / 自然月筛选，单客服下钻支持按周/按月分类、客户称呼搜索与状态筛选）、本组业绩与跑单登记、客服考核、本组报销初审与主管自报销、无效粉复核、接待账号管理（WhatsApp / Messenger 及一次性设备登记码）、填报历史管理 |
| **财务** | 财务首页、客户收款与第三方结汇核对（含客服付款凭证审核队列、分次收款与多币种参考折算，公司扣费与汇差不改变客户欠款）、库房结账单审核与供应商付款台账、员工垫付报销终审与分次打款、日常运营费用、广告充值与工资核算（底薪标准维护与月度工资单锁定） |
| **库房** | 库房工作台、成品配货待核算队列、原石出库/售后/加工/证书/配件/包装/运费对外结账单登记与退回重提、按供应商结账、快递与物料凭证留底、只读订单核对 |
| **运营** | 运营工作台首页、投放日报填报、广告户管理（平台、阈值、状态与账户余额末次快照去重）、广告消耗与咨询成本分析 |
| **拍剪** | 拍剪日报填报（按拍剪师、人设、日期记录拍摄/剪辑/交付与囤量末次快照，支持基线自动推算囤量、同日防重提交与历史修改审计） |
| **后台管理员** | 员工与接待账号管理、小组与主管负责范围配置、业务模块启停管理与系统参数维护（不接触业务台账数据） |

> 核心业务口径以代码及专题文档为准：开单营业额按「料价 + 代购费」统计（私推仅计料价）；跑单回冲原日；客服多付金额实时转入客户预存余额；赠品按主管报销入库、客服按单送出核销进订单毛利；多笔订单合并发货按实际发货日计入当月主单运费，避免重复扣账。

---

## 仓库目录结构

- `backend/`：Express API 服务、鉴权与审计、业务核算逻辑、图片上传处理与 PostgreSQL 迁移（`backend/migrations/001`–`036`）。
- `frontend/`：React + Vite 单页应用（PC 桌面端与移动端共用，内置独立演练 Demo 模式组件）。
- `demo/`：独立只读演示站数据源与本地回归脚本测试（不连接正式库，所有业务数据均为虚构）。
- `deploy/`：生产 Nginx 反向代理参考模板（HTTPS 与敏感路径拦截）。
- `scripts/`：开发联调启动（`dev.mjs`）、数据库备份/恢复校验（`backup.sh` / `verify-backup-restore.sh`）、隔离数据库测试（`test-backend-db.sh`）、独立演示打包（`package-role-demo.cjs`）。
- `docs/`：业务口径、主题规范、生产部署与健康检查文档。

---

## 本地开发与生产部署

### 环境要求

- Node.js：需满足 `package.json` `engines`（`^22.12.0 || ^24.0.0 || ^26.0.0`）
- PostgreSQL 16+

### 初始化与本地开发

1. 安装依赖并准备环境变量：
   ```bash
   npm ci
   cp .env.example .env
   ```
   填写独立数据库连接、`SESSION_SECRET` 等必要配置（`.env.example` 仅含占位值）。
2. 执行预检与数据库迁移：
   ```bash
   npm run preflight -- --env-file .env
   npm run migrate
   ```
   空库请按 [LOCAL_DEPLOY.md](docs/LOCAL_DEPLOY.md) 初始化 BOSS 与后台管理员账号。
3. 启动前后端开发服务（Windows PowerShell 请使用 `npm.cmd`）：
   ```bash
   npm run dev:backend   # 默认 http://127.0.0.1:13080
   npm run dev:frontend  # 默认 http://127.0.0.1:15173
   ```

### 生产构建与运行

- 构建全栈产物并启动服务：
  ```bash
  npm run build
  SERVE_STATIC=true npm run start -w backend
  ```
- 容器编排可参考 `docker-compose.yml`；HTTPS、安全 Cookie、低权限账号、备份与回滚操作清单见 [PRODUCTION_DEPLOY_RUNBOOK.md](docs/PRODUCTION_DEPLOY_RUNBOOK.md)。
- **数据库迁移说明**：当前迁移文件为 `001`–`036`（共 37 个 SQL 文件，含 `028` 两个并列迁移）。升级数据库前**必须先执行备份并校验**（`scripts/backup.sh`），迁移文件只增不改。

---

## 独立演示站构建（Demo 模式）

独立演示模式在 Vite `demo` 模式下打包纯前端静态资源：

```bash
npm run build -w frontend -- --mode demo --outDir dist-demo
node scripts/package-role-demo.cjs --boss-p0
```

- 构建产物输出到被 `.gitignore` 忽略的 `artifacts/role-demo-site/`。
- 公开演示仅使用虚构业务数据并拒绝写透后台；已授权名册仅在本地按需通过参数打包，不进入 Git 仓库。
- 推送代码到 GitHub **不会**自动部署独立演示站或生产服务器；两端的发布均需单独确认执行。

---

## 测试与验证

| 验证项 | 命令 |
| --- | --- |
| 前端单元测试 | `npm test -w frontend` |
| 演示脚本测试 | `node --test demo/*.test.cjs` |
| 后端非数据库测试 | `npm test -w backend` |
| 后端数据库集成测试 | `PGUSER=<user> bash scripts/test-backend-db.sh` |
| 全栈构建检查 | `npm run build` |

---

## 维护文档导航

| 主题 | 文档 |
| --- | --- |
| 生产部署、备份与回滚 | [PRODUCTION_DEPLOY_RUNBOOK.md](docs/PRODUCTION_DEPLOY_RUNBOOK.md)、[LOCAL_DEPLOY.md](docs/LOCAL_DEPLOY.md) |
| 正式接入核对与上线前体检 | [PRODUCTION_PORT_AUDIT_20261117.md](docs/PRODUCTION_PORT_AUDIT_20261117.md)、[PRELAUNCH_HEALTHCHECK_20261117.md](docs/PRELAUNCH_HEALTHCHECK_20261117.md) |
| 界面主题与样式约定 | [UI_THEME_20261117.md](docs/UI_THEME_20261117.md) |
| 营业额、收款与成本口径 | [LIVE_TURNOVER_REQUIREMENTS.md](docs/LIVE_TURNOVER_REQUIREMENTS.md)、[PRODUCTION_CASHFLOW.md](docs/PRODUCTION_CASHFLOW.md) |
| 接待账号与线索转化考核 | [SERVICE_ACCOUNTS.md](docs/SERVICE_ACCOUNTS.md)、[FAN_LEAD_CONVERSION.md](docs/FAN_LEAD_CONVERSION.md) |
| BOSS 总览与运营分析 | [BOSS_BUSINESS_HOME.md](docs/BOSS_BUSINESS_HOME.md)、[BOSS_BUSINESS_NAVIGATION.md](docs/BOSS_BUSINESS_NAVIGATION.md)、[BOSS_OVERVIEW_P0_CONTRACT.md](docs/BOSS_OVERVIEW_P0_CONTRACT.md)、[OPS_ANALYSIS_DEMO.md](docs/OPS_ANALYSIS_DEMO.md) |
| 资料对照与历史同步记录 | [CONFIRMED_BUSINESS_DIRECTORY.md](docs/CONFIRMED_BUSINESS_DIRECTORY.md)、[PERSONA_PAGE_DIRECTORY.md](docs/PERSONA_PAGE_DIRECTORY.md)、[GITHUB_SYNC_20261117_WAREHOUSE.md](docs/GITHUB_SYNC_20261117_WAREHOUSE.md)、[GITHUB_SYNC_20261116.md](docs/GITHUB_SYNC_20261116.md) |

---

## 安全与仓库边界

- **严禁提交敏感数据**：系统无默认生产密码；凭据、`.env`、业务数据库导出、客户凭证图片、备份文件、`artifacts/` 与 `dist-demo/` 均不得提交至 Git。
- **隔离测试库约束**：后端集成测试会清空并重建测试数据库，严禁将 `TEST_DATABASE_URL` 或 `DATABASE_URL` 指向正式业务库或演示库（脚本默认仅操作本机 `127.0.0.1:16542` 临时实例）。
- **历史脚本停用**：历史上触发过安全软件告警的 `Start-Cms.ps1` 与 `scripts/windows/` 不恢复、不执行。
