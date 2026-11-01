# 合约状态机与资金流

## FlowEscrow

### 项目状态
```
            createProject (payer)
                   │
                   ▼
   ┌────────── Draft ──────────┐
   │ cancelUnfunded (payer)    │ fund (payer, >0)
   ▼                           ▼
Cancelled ◄──(all milestones   Active ──settle (both, EIP-712)──► Settled
             reclaimed)─────── │
                               │ no Pending/Submitted milestones left
                               ▼
                 Completed (≥1 released) / Cancelled (none released)
```

### 里程碑状态
```
          submitDelivery (payee; covered by escrow)
 Pending ─────────────────────────────────────────► Submitted
   ▲  │                                              │   │
   │  │ reclaimOverdue (payer;                        │   │ approveMilestone (payer, any time)
   │  │ never submitted; now ≥ due+7d)                │   │ releaseAfterReview (payee; now ≥ submittedAt+review)
   │  ▼                                              │   ▼
   │ Cancelled ◄── settle (any unpaid milestone) ────┤ Released
   └────── rejectDelivery (payer; within review) ────┘
```

### 预先定义的规则
| 问题 | 规则 |
|---|---|
| 能否部分注资 | 能。`escrow + amount ≤ 未支付里程碑总额`（取消的里程碑会降低上限） |
| 注资后能否改收款人/金额 | 不能（创建后即不可变；没有修改函数）。需重新创建或协商结算 |
| 谁可以批准 | 仅 payer |
| 未交付 | 过 `dueDate + 7 天` 后 payer 可 `reclaimOverdue`，退回"剩余里程碑不需要的托管额" |
| 拒绝验收 | payer 在审核期内 `rejectDelivery` → 回到 Pending，`everSubmitted` 保持 true，payer 不能再单方面收回；payee 可重新提交 |
| 审核超时 | payer 在审核期内不作为 → payee 可 `releaseAfterReview` |
| 协商退款/部分结算 | `settle`：一方签名 + 另一方执行；`payeeAmount + payerAmount == 当前托管额`；nonce + deadline；任何注资、交付、请求修改、释放、收回都会递增 nonce，使已签 offer 永久失效；`bumpSettlementNonce` 手动撤销 |
| 允许取消的状态 | 项目：仅 Draft（未注资）。里程碑：仅未交付且逾期（reclaim）或通过结算 |
| 防重复释放 | 释放前要求 `Submitted`，释放后变为 `Released`（终态） |
| 防超额退款 | 退款 = `max(0, 托管额 − 未支付里程碑总额)`；不变量：托管额 ≤ 未支付总额、≥ 已提交总额 |
| 争议 | **无仲裁**。交付后的分歧只能双方签名结算，否则资金锁定在合约中 |

### 资金流
`payer --fund--> FlowEscrow --approve/timeout--> payee`；`FlowEscrow --reclaim/settle--> payer`；`FlowEscrow --settle--> payee`。资金只会流向该项目的 payer 或 payee。

## FlowSplitter
无状态、无托管：`split()` 在一笔交易内 `transferFrom(caller → recipient_i, share_i)`；`share_i = floor(amount·bps_i/10000)`，余数加给 recipient_0。任何校验失败整笔回滚。

## FlowSchedule
```
schedule (payer, funds pulled) ──► Scheduled ──release (anyone; now ≥ releaseAt)──► Paid
                                       │
                                       └──cancel (payer; now < releaseAt)──► Cancelled (refund)
```
- 边界：`now == releaseAt` 时可 release、不可 cancel；取消与领取竞争时，以交易被打包时的区块时间为准，二者互斥（状态检查保证只发生一次）。
- "Claimable" 是派生显示状态（`Scheduled && now ≥ releaseAt`），不是存储状态。
- 不自动执行：必须有人发送 `release` 交易。

## 对应代码
`contracts/src/*.sol`；前端镜像 `src/shared/domain.ts`（`ESCROW_TRANSITIONS`、`SCHEDULE_TRANSITIONS`、`milestoneView`、`isCovered`）。
