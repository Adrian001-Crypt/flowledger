# 提交材料包（当前事实）

更新：2026-11-01 22:55 CST。**本轮（Arc Microgrants: Built with Arc Studio）不具备提交条件**：活动页显示截止时间为 11-01 22:59（UTC−6），而下面的必需项都没有完成。不要用占位链接提交。

## 链接与证据

| 项目 | 状态 |
|---|---|
| Arc Studio 项目 URL | 不存在（没有使用 Studio，见 `studio-provenance.md`） |
| 公开应用 | 尚未发布 |
| 公开代码仓库 | 尚未发布（本地 `main`，没有 remote） |
| Arc 主网合约地址 | 不存在（`deployments/arc-mainnet.json` 为 pending） |
| 主网业务交易哈希 | 不存在 |
| 演示视频 | 未录制（脚本见 `demo-script.md`） |
| Builder 主页 / 收款钱包 | 由用户提供 |
| 公开交易证据 | `artifacts/release-candidate/transactions.json`（目前为空：没有任何 Arc 网络交易） |

## 简介草稿（方括号部分必须用真实证据替换，否则不能提交）

> FlowLedger helps small studios turn approved work into verifiable USDC payouts. A client funds milestones, a studio submits delivery, and approved funds can be split among teammates. Each payment can be traced through the app and on-chain events. [Describe the actual Arc Studio work — none so far.] [Insert verified app, contract and transaction links — none so far.] The current release is an unaudited prototype with explicit transaction-recovery and data-coverage limits.

## 为什么是 Arc（只写能证明的）

- Arc 用 USDC 支付 gas：业务付款和手续费来自同一笔 USDC 余额。应用在签名前把"本步转出金额 + 最坏情况 gas"合在一起核对（`src/lib/tx.ts`），这一点只在单元测试中验证过，还没有在 Arc 网络上实测。
- 不引用无法证明的性能数字。

## 下一步（需要用户决定或操作）

1. 确认本轮是否已截止、主办方是否有后续轮次，以及已有本地代码在 Studio 内继续开发是否被接受。
2. 如果继续：推送公开仓库 → 在 Arc Studio 中完成真实工作 → 先部署 Arc 测试网 → 由用户确认后部署主网并做一笔小额业务交易 → 公开部署（`submission-checklist.md`）→ 录视频 → 用真实链接替换本文件中的每一项。
