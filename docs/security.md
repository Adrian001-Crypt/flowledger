# 安全说明（未审计草稿）

> FlowLedger 未经审计。使用了 OpenZeppelin 并不代表安全。主网只用小额。

## 1. 合约权限矩阵
| 合约 | 函数 | 调用者 | 资金去向 |
|---|---|---|---|
| FlowEscrow | createProject | 任何人（成为 payer） | — |
| | fund | 该项目 payer | payer → 合约 |
| | cancelUnfunded | payer（Draft） | — |
| | submitDelivery | payee | — |
| | approveMilestone | payer | 合约 → payee |
| | rejectDelivery | payer（审核期内） | — |
| | releaseAfterReview | payee（审核期满） | 合约 → payee |
| | reclaimOverdue | payer（从未交付且逾期 7 天） | 合约 → payer（仅多余部分） |
| | settle | payer 或 payee + 对方签名 | 合约 → payee / payer |
| | bumpSettlementNonce | payer 或 payee | — |
| FlowSplitter | split | 任何人（花自己的钱） | 调用者 → 各收款人 |
| FlowSchedule | schedule | 任何人（成为 payer） | payer → 合约 |
| | release | 任何人（到期后） | 合约 → payee |
| | cancel | payer（到期前） | 合约 → payer |

**没有 owner、管理员、暂停、升级代理或救援函数。** 没有任何账户可以提取别人的托管本金。

## 2. 资金归属与锁定
- 托管资金属于"项目"，只能按上表流向 payer 或 payee。
- **可能锁定的情况**：交付后双方分歧且不签署结算；payee 丢失私钥（已交付的里程碑 payer 也无法收回）；USDC 黑名单导致转账 revert（Arc 运行时强制黑名单）。
- 定时付款：到期后只能付给 payee；若 payee 地址被拉黑，资金无法转出（无救援，已知风险）。

### 2.1 审核超时释放规则（业务风险，需要用户知情）
交付后若 payer 在审核期内既不批准也不"Request changes"，payee 可调用 `releaseAfterReview` 自行释放该里程碑。交付内容只是链下链接的哈希，合约**无法判断交付质量**，所以这条规则的风险是：payee 提交无效内容后等审核期结束取款。约束如下（均有测试，`test_DisputeBlocksTimeoutAndSettlementExits`）：
- payer 在审核期内调用 `rejectDelivery` 即可阻止超时释放（里程碑回到 Pending，超时释放 revert）。
- payee 每次重新提交都会把 `submittedAt` 重置为当前区块时间，审核期**重新完整计时**。
- 审核期在 `createProject` 时固定（1–30 天），之后不可修改；创建页、注资对话框和项目详情页都会显示审核期及"不响应则 payee 可释放"的规则。
- 被拒绝过的里程碑 payer 不能单方收回；双方唯一的退出路径是 EIP-712 协商结算 `settle`（金额之和 = 当前托管额，任一方提交对方签名）。

残余风险：payer 在审核期内没有上线（例如最短 1 天），payee 可取款——这是设计上的取舍，payer 应选择足够长的审核期；反过来 payer 也可以无限次拒绝，此时资金只能靠协商结算退出（无仲裁）。

## 3. 威胁与对策
| 威胁 | 对策 |
|---|---|
| 重入 | `nonReentrant` + Checks-Effects-Interactions（状态先改、事件、最后转账） |
| 非标准 ERC-20 | `SafeERC20`；注资/定时付款校验余额差值 = 金额（拒绝手续费代币） |
| 错误代币 | 构造函数固定代币地址，不可更改 |
| 重复释放/领取 | 状态机终态检查 |
| 超额注资/退款 | 托管上限 = 未支付总额；退款只退多余部分；invariant 测试覆盖 |
| 非法状态转换 | 每个函数检查项目与里程碑状态 |
| 到期边界 | `>=`/`<` 明确且有测试；Arc 时间戳非严格递增已说明 |
| 取消与领取竞争 | 互斥条件 `now < releaseAt` vs `now ≥ releaseAt` |
| 签名重放 / 旧签名复活 | EIP-712 域（名称、版本、chainId、合约地址）+ 每项目 nonce + deadline。注资、提交交付、请求修改、释放、收回、结算、手动撤销**都会递增 nonce**，所以 offer 只对签名时的项目状态有效；托管额之后恢复到相同数值也不能让旧 offer 复活（`test_OldOfferDoesNotReviveWhenEscrowReturnsToSameAmount`）。撤销交易确认前，对方仍可能抢先执行旧 offer |
| 签名与执行金额不一致 | 签名覆盖 payeeAmount、payerAmount；金额之和必须等于实时托管额 |
| 自签 | 只接受**对方**签名；调用者身份由 msg.sender 保证 |
| 智能合约钱包 | `SignatureChecker` 支持 ERC-1271（未在 Arc 实测） |
| 循环 gas | 里程碑 ≤ 20、收款人 ≤ 25 |
| 零地址/无效金额 | 全部拒绝 |
| 舍入 | 分账余数确定性地给第一位收款人；守恒有 fuzz 测试 |

## 4. 应用层
- SIWE：服务端 nonce 一次性（验证前先作废，防竞态）、10 分钟过期、必须带 expirationTime、域名白名单 + Host 匹配、支持的链才能验证；会话 token 仅存 sha256，httpOnly + SameSite=Lax cookie，24 小时。
- CSRF：所有变更接口要求 `application/json`（未开启 CORS）。
- 角色仅控制元数据；前端始终提示"角色不控制资金"。
- 元数据内容寻址并在客户端校验哈希；交付内容不上链，敏感文件请用自带权限的链接。
- CSV 导出防公式注入。
- 服务端密钥只在服务端环境变量；`VITE_*` 只放公开信息；不处理私钥。
- 速率限制为简单内存实现（单实例），key 默认取 TCP 对端地址；只有设置 `FLOWLEDGER_TRUST_PROXY=1` 时才采用反代追加的 `X-Forwarded-For` 最后一项（前面的项可被客户端伪造）。超过 1 万个 key 时清理过期项。
- 会话 Cookie：`FLOWLEDGER_SECURE_COOKIES=1` 时总是 Secure；否则在受信反代报告 `X-Forwarded-Proto: https` 或请求本身是 https 时 Secure。
- **元数据结构校验**：哈希正确只说明字节一致。服务端只接受已知 kind（project / memo / delivery / rejection）且字段类型、长度、链接协议（仅 http/https）都合法的内容，请求体超过 20 KB 在解析前拒绝。读取端（`src/shared/metadata.ts`）无论服务端是否校验都按条目重新校验：不合格的项目/备注退回链上 ID，**不会中断整个数据集加载**；交付内容还必须属于这个项目、这个里程碑、由 payee 提交，否则不显示正文。批量读取按 100 个一批，服务端超过 200 个会返回 `truncated: true` 而不是静默截断。
- **未确认交易不会重发**：钱包返回交易哈希后立即写入 localStorage（同源所有标签页共享），直到看到回执或用户在核对后手动忽略。回执超时或 RPC 出错时该步骤显示"未确认"，只能"再次查询"同一个哈希，没有重试按钮；存在未确认交易时，这个钱包在这条链上的所有新 FlowLedger 交易都被阻止（跨对话框、刷新、标签页）。**不覆盖**其他设备/浏览器，也没有在合约里做操作 ID 去重——合法的重复付款是存在的，这类去重留待以后。
- **线上索引器重置只限运维**：重置会删除该链所有工作空间共享的历史，所以 Live 链只允许 `FLOWLEDGER_ADMIN_ADDRESSES` 里的钱包调用，且 10 分钟冷却；工作空间 owner（任何人都能自建工作空间成为 owner）不再有这个权限。本地链仍对任意已登录用户开放。
- **索引器重置与同步的竞态**：每次重置递增 generation，重置前已发出、仍在等待 RPC 的同步任务在写库前发现 generation 变了就整体丢弃，不会把旧游标写到新状态上导致漏块（`server/indexer.test.ts`）。
- **索引器健康**：只有 `lastError` 为空且落后 ≤ 20 块时前端才使用索引器；否则（或请求事件失败时）改由浏览器直接从 RPC 读取完整历史，并显示提示。
- 本地测试账户（anvil 公开助记词）只在 Local 模式可用：连接器只连 31337 链、拒绝切换到其他链；刷新后只有当前模式是 Local 时才自动重连；切换到 Demo/Live 时会自动断开。

## 5. 已知限制
- 未审计；无形式化验证。
- 无仲裁、无多签金库、预算不受合约约束。
- 已交付后的纠纷可导致资金锁定。
- blob 存储任何人可写（内容寻址，不能篡改已有内容），任何持有哈希的人可读；未做私有化，也没有存储配额。
- 前端每 4/12 秒全量读取所有项目和付款，事件 API 返回全部历史：数据量大时需要分页和增量缓存（未做，也未做负载测试）。
- 交易恢复只在同一浏览器内有效；合约层没有按用户操作 ID 去重。
- 索引器单实例、SQLite；未索引 Arc 原生 USDC（系统发射器）转账。
- Local 模式使用标准 anvil，未模拟 Arc 特性（Arc Foundry 在本机因缺 libusb 无法运行）。
