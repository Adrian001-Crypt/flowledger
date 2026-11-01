# 架构

```
┌───────────── Browser (Vite + React) ──────────────┐        ┌──────── Node service (Hono) ────────┐
│ pages/ components/                                 │  /api  │ auth.ts   SIWE nonce/verify/session │
│ lib/app.tsx  mode, deployment, dataset, session    │◄──────►│ app.ts    workspaces, roles, blobs  │
│ lib/chainData.ts  contract reads + events          │        │ indexer.ts log indexer → SQLite     │
│ lib/tx.ts  simulate → sign → receipt               │        │ db.ts     node:sqlite (WAL)         │
│ shared/  domain, amounts, metrics, events, chains  │◄─same─►│ imports src/shared/*                │
└───────────────┬────────────────────────────────────┘        └───────────────┬─────────────────────┘
                │ wagmi/viem (wallet signs)                                    │ viem (read-only)
                ▼                                                              ▼
        ┌──────────────── EVM: anvil (Local) / Arc (Live) ────────────────────────────┐
        │ USDC ERC-20 (MockUSDC locally; 0x3600…0000 on Arc)                           │
        │ FlowEscrow ─ holds escrow per project     FlowSplitter ─ non-custodial       │
        │ FlowSchedule ─ holds pre-funded payments  (no admin, no proxy, independent)  │
        └──────────────────────────────────────────────────────────────────────────────┘
```

## 1. 技术选择
- **Vite + React**（非 Next.js）：Arc Studio 沙箱就是 Vite + Foundry 应用，目录约定一致便于导入；纯客户端也便于静态托管。
- **wagmi v3 + viem**：官方 EVM 工具链；`injected()` 连接器 + Local 模式 mock 连接器。
- **Foundry + OpenZeppelin 5.6**：测试含 fuzz 与 invariant。
- **Hono + node:sqlite**：零原生依赖；SQLite 适合单实例草稿，生产可换 PostgreSQL。
- Tailwind v4 + Radix primitives（Dialog / Dropdown / Tooltip）+ Recharts。

## 2. 数据权威性
| 数据 | 权威来源 | 读取方式 |
|---|---|---|
| 项目/里程碑/定时付款状态与金额 | 合约存储 | 每次刷新直接 `readContract`（不依赖索引器） |
| 时间线、分账历史、资金流 | 已确认事件 | 索引器 `/api/events`；服务离线时浏览器直接 `getLogs`（明确标注） |
| Treasury 现金流 | USDC ERC-20 `Transfer` 日志（仅跟踪地址） | 同上 |
| 项目名、里程碑标题、交付说明、备注 | 服务端内容寻址 blob | 链上存 keccak256(规范 JSON)，客户端重新计算哈希校验 |
| 成员/角色/地址簿/预算/模板 | 服务端 SQLite | SIWE 会话 + 角色校验 |
| "现在"时间 | 最新区块时间戳 | 保证本地时间旅行后状态一致 |

## 3. 合约关系
三个合约互相独立，均在构造函数固定 USDC 地址（不可更换，避免错误代币）。前端把它们串成一个流程：Escrow 释放 → 收款方钱包 → Splitter 分账 / Schedule 预存。分账不会从托管中直接扣款。

## 4. 索引器
- 起点：部署区块；游标 + 游标区块哈希存于 `sync_state`；每批日志与游标在同一事务写入（可断点续传）。
- 去重：主键 `(chain_id, tx_hash, log_index)` + `INSERT OR IGNORE`。
- 重组/链重置：游标区块哈希变化 → 清空该链并从部署区块重同步（Arc 确定性终局，这是保护性措施；anvil 重启会触发）。
- 部署变化（合约地址/部署区块）→ 自动重置。
- 新增跟踪地址 → 回填其历史 ERC-20 转账。
- `/api/indexer/status` 返回 cursor/head/lag；前端落后 >20 块显示提示；Settings 可手动重同步（Live 需 Owner）。
- 错误被记录到 `last_error`，下一轮重试。

## 5. 指标口径（`src/shared/metrics.ts`，Demo 与链上共用同一代码）
- **范围（scope）**：Demo = 工作空间全部成员/金库地址；Local/Live = 当前钱包 + 工作空间地址。
- **In escrow (you pay)**：payer ∈ scope 的项目 `funded − released − refunded`。
- **In escrow (owed to you)**：payee ∈ scope（且 payer ∉ scope）的项目托管额；每个项目只计一次。
- **Claimable now**：审核期已过的里程碑（payee ∈ scope）+ 已到期定时付款（payee ∈ scope）。
- **Received / Paid**：只统计到达对方的价值（里程碑释放、结算给收款方、分账付款、定时付款释放）；双方都在 scope 内为内部转移，不计。托管/定时付款的**存入是托管，不是付款**。
- **Refunded**：收回、结算退款、取消定时付款退回 scope 付款方。
- **Wallet cash flow**：按月统计跟踪地址的 ERC-20 转入/转出（含存入合约），内部转账排除。
- **预算使用**：项目预算 = 关联该项目的分账 + 未取消定时付款（来自 scope）；类别预算 = 转给非工作空间、非合约地址的转账。

## 6. 交易流程（`lib/tx.ts` + `components/ActionDialog.tsx`）
摘要（打开时快照）→ 校验网络/部署/钱包 → 对每步：可选前置检查（如额度足够则跳过 approve）→ `simulateContract`（签名前暴露 revert 原因）→ 钱包签名 → 等待回执且 `status === success` → 刷新。用户拒绝 → "rejected" 可重试；失败 → 从失败步骤重试；ref 锁防止重复提交；签名中禁止关闭对话框。Arc 上强制 `maxFeePerGas ≥ 20 gwei`。

## 7. 模式与配置
`deployments/*.json` 是唯一地址来源（Vite `import.meta.glob` + 服务端读取），ABI 由 `scripts/export-abis.ts` 从 Foundry 产物生成，前端/服务/脚本共用。`pending` 的部署记录不会被使用。
