# 参赛提交清单 — Arc Microgrants: Built with Arc Studio

活动页：https://dorahacks.io/hackathon/arc-microgrants-2/detail（2026-10-31 通过浏览器读取）

## 关键规则（原文要点）

- **2026-11-01 22:32 CST 再次读取活动页：截止为 11-01 22:59（UTC−6）。本轮提交条件未满足，见 `submission-package.md`。** 以下为早先记录：2026-10-31 读取页面时显示 `2026/11/01 22:59 (UTC-5)`（= 11-02 03:59 UTC）；外部评审 11-01 读取时显示 `EVENT TIMELINE (UTC-6)`、`Deadline 2026/11/01 22:59`（= 11-02 04:59 UTC）。11-01 正好是美国夏令时结束日，页面可能按浏览者时区显示。**稳妥起见以 2026-11-02 03:59 UTC（芝加哥时间 11-01 21:59 CST）为准**，提交前再看一次页面。随到随审，早交早出结果。
- 奖励：8 × $500 USDC（池子 $4,000），USDC on Arc 发放。
- “Start in Arc Studio and finish with something live on Arc mainnet that moves real USDC.”
- 必须交付：
  1. 在 **Arc Studio 中编写并测试**、并部署到 **Arc mainnet** 的合约；
  2. 在 **Arc Studio 中构建**、调用这些合约、可公开访问的应用；
  3. 至少一笔通过合约和应用转移 USDC 的 **Arc mainnet 交易**。
- 不合格：**在 Arc Studio 之外构建的项目**、仅测试网、设计稿、幻灯片、已被 Circle/Arc 资助的项目。
- 评分：真实 USDC 主网流转并附合约地址/交易哈希（30%）；Arc Studio 在合约、测试、应用中的使用程度（25%）；可用产品（25%）；后续潜力（20%）。

## 逐项状态

| # | 要求 | 当前状态 | 证据 / 下一步 |
|---|---|---|---|
| 1 | Arc Studio 项目 URL（`https://studio.arc.io/app/…`） | ❌ 待完成 | 需要你登录 Arc Studio 创建项目，见 `arc-studio-workflow.md` |
| 2 | 合约在 Arc Studio 中编写并测试 | ❌ 待完成 | 本地已有合约与 54 个 Foundry 测试；必须在 Studio 内重新生成/迭代并运行测试，留下 Studio 记录 |
| 3 | 合约部署到 Arc mainnet | ❌ 待完成 | `deployments/arc-mainnet.json` 为 pending；地址：待完成 |
| 4 | Arc Studio 中构建的应用，公开链接 | ❌ 待完成 | 本地 Vite 应用已完成；需在 Studio 中构建/导入并发布预览或部署；链接：待完成 |
| 5 | 至少一笔主网 USDC 交易（合约 + 应用） | ❌ 待完成 | 交易哈希：待完成；explorer.arc.io 链接：待完成 |
| 6 | 公开代码仓库 | ❌ 待完成 | 已本地提交到 `main`，**未推送**（无 remote）；已含 GitHub Actions CI |
| 7 | 视频演示（Studio 构建过程 + 主网交易） | ❌ 待完成 | 脚本见 `demo-script.md`；视频链接：待完成 |
| 8 | 项目简介 + 如何使用 Arc Studio | 🟡 草稿 | 见下方草稿；需在完成 Studio 工作后如实补充 |
| 9 | 公开 builder 主页（GitHub / X / Farcaster） | ❌ 由你提供 | — |
| 10 | 能在 Arc 收 USDC 的钱包 | ❌ 由你提供 | — |

## 合规风险（重要）

- 本仓库代码是在 Claude Code 中本地编写的。**简单把它导入 Arc Studio 不等于"在 Arc Studio 中构建"**，评审会通过 Studio 项目 URL 核验。建议：在 Studio 中以本仓库作为规格/上下文（`--file` 只读引用或 `clone`），**让 Studio 完成合约生成、测试运行、部署到测试网和前端构建的实际工作**，并在视频中展示这一过程。
- **先向主办方确认**：已有代码在 Studio 中继续实质开发是否被接受。目前能读到的规则只写了"在 Arc Studio 之外构建的项目不合格"，没有说明这种情况。若不接受，应在 Studio 内从头实际构建一个完整核心流程（例如只做 Escrow：创建 → 注资 → 交付 → 批准），把本仓库仅作参考，并在简介中如实说明本地草稿的来源。
- 主网部署与真实交易需要你的钱包与 USDC，我不能代为执行。

## 公开部署（推荐：一个 Node 进程同时提供前端和 /api）

**纯静态前端跑不通完整托管流程**：提交/重新提交交付必须先把交付说明存到服务（链上只存它的哈希，指向取不回的内容没有意义），服务不可达时界面会阻止提交。没有服务时的边界：

| 功能 | 无服务时 |
|---|---|
| 创建项目、注资、批准、超时释放、收回、取消 | 可用（名称/说明无法保存，显示链上 ID） |
| 提交 / 重新提交交付 | **被阻止** |
| 请求修改 | 可用，但原因正文无法保存（只上链哈希） |
| 双方结算（EOA 或已部署的合约钱包） | 可用（复制粘贴签名 JSON） |
| 分账、定时付款 | 可用（标题/备注可能丢失） |
| SIWE、工作空间、成员、预算、模板 | 不可用 |

所以参赛版应部署完整服务。服务现在可以直接托管构建好的前端（同域，无 CORS、Cookie 是第一方）：

```bash
npm ci && bash scripts/setup-contracts.sh && npm run build
# 先核对部署记录与链上一致（只读）
npm run deploy:verify -- arc-mainnet
# 在 .env 或环境变量中设置（服务启动时自动读取 ./.env）：
#   FLOWLEDGER_STATIC_DIR=dist          FLOWLEDGER_HOST=127.0.0.1（同机反代）或 0.0.0.0（容器）
#   FLOWLEDGER_DB=/持久化磁盘/flowledger.sqlite
#   FLOWLEDGER_SIWE_DOMAINS=你的域名     FLOWLEDGER_INDEXERS=arc-mainnet
#   FLOWLEDGER_TRUST_PROXY=1  FLOWLEDGER_SECURE_COOKIES=1（在 HTTPS 反代后面时）
#   FLOWLEDGER_ADMIN_ADDRESSES=运维钱包（只有它们能重置线上索引器）
npm run server
```

前面放一个负责 HTTPS 的反向代理（Caddy / Nginx / 平台自带）。注意：
- 部署记录 `deployments/*.json` 在构建时打包进前端；**改了记录必须重新 `npm run build` 并重启服务**。
- Web 端的 `VITE_*` 变量也是构建时生效（`VITE_DEFAULT_MODE=live`、`VITE_LIVE_NETWORK=arc-mainnet`）。
- **必须通过 HTTPS（或 localhost）访问**：交易防重发依赖浏览器的 Web Locks API，它只在安全上下文可用；用 `http://` 加 IP 或域名打开时，前端会拒绝发送交易。
- 只运行一个服务进程（一个索引器）；多个进程共享同一个 SQLite 没有做锁协议。
- 已在本机验证：同一进程返回首页、SPA 路由回退、`/api/health`、静态资源，未知 `/api/*` 返回 JSON 404。**尚未在任何公网环境、HTTPS 反代或真实域名下验证。**

## 简介草稿（完成后据实修改）

> FlowLedger is a USDC payment desk for small teams on Arc: milestone escrow with review windows and signed mutual settlement, one-click revenue splits in basis points, and pre-funded scheduled payouts — all without admin keys. A workspace layer (SIWE login, roles, address book, budgets) and an event indexer turn contract activity into dashboards and CSV exports. **[待补充：Arc Studio 中具体完成了哪些步骤]**
