# 参赛提交清单 — Arc Microgrants: Built with Arc Studio

活动页：https://dorahacks.io/hackathon/arc-microgrants-2/detail（2026-10-31 通过浏览器读取）

## 关键规则（原文要点）

- **截止：2026/11/01 22:59（UTC-5）** = 2026-11-02 03:59 UTC。随到随审，早交早出结果。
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
| 2 | 合约在 Arc Studio 中编写并测试 | ❌ 待完成 | 本地已有合约与 52 个 Foundry 测试；必须在 Studio 内重新生成/迭代并运行测试，留下 Studio 记录 |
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

## 公开部署还缺什么
"Vite 构建通过"只证明前端能打包。公开可用至少需要：
- **只读/无工作空间方案（最省事）**：只部署静态前端，`VITE_DEFAULT_MODE=live`、`VITE_LIVE_NETWORK=arc-mainnet`，历史由浏览器直接读 RPC（`direct-rpc`）。合约操作全部可用；SIWE、工作空间、元数据内容不可用（界面会提示服务离线）。
- **完整方案**：另外部署 `server/`（Node ≥ 22.5，需要持久化磁盘存放 SQLite，索引器随服务常驻运行）；设置 `FLOWLEDGER_SIWE_DOMAINS` 为正式域名、`FLOWLEDGER_DB` 指向持久化磁盘、HTTPS；前后端同域（反向代理 `/api`）以避开 CORS 和第三方 Cookie 问题——服务端目前未开启 CORS。
- 上述两种都还没有做过，也没有在任何公网环境验证过。

## 简介草稿（完成后据实修改）

> FlowLedger is a USDC payment desk for small teams on Arc: milestone escrow with review windows and signed mutual settlement, one-click revenue splits in basis points, and pre-funded scheduled payouts — all without admin keys. A workspace layer (SIWE login, roles, address book, budgets) and an event indexer turn contract activity into dashboards and CSV exports. **[待补充：Arc Studio 中具体完成了哪些步骤]**
