# 交接文档

更新：2026-11-01 22:55 CST。**活动页（11-01 22:32 CST 读取）显示截止为 11-01 22:59（UTC−6）。本轮提交条件未满足**，见 `submission-package.md`、`studio-provenance.md`、`release-readiness.md`。

## 当前状态
- ✅ 合约：FlowEscrow / FlowSplitter / FlowSchedule + Deploy 脚本；54 个 Foundry 测试通过。
- ✅ Web：12 个页面（入口、Dashboard、Projects、Project Detail、Create Project、Splits、Create Split、Scheduled、Create Schedule、Treasury、Activity、Settings/Help）+ NotFound；Demo / Local / Live 三模式。
- ✅ 服务：SIWE、工作空间/角色/地址簿/预算/模板/活动、内容寻址元数据、事件索引器。
- ✅ 本地闭环：脚本 E2E 与 Playwright UI E2E 均通过。
- ❌ Arc Studio：未登录、未使用（需要你的账户）。
- ❌ Arc 测试网/主网部署与真实交易：未发生。`deployments/arc-*.json` 为 pending。
- 🟡 Git：已提交到本地 `main`，**未推送**（无 remote）。`.github/workflows/ci.yml` 在推送后运行合约测试与 ABI 一致性检查、lint、类型检查、单元测试、构建，以及 anvil + 服务 + 资金 E2E + Playwright 的集成任务（**CI 尚未在 GitHub 上实际跑过**）。

## 本机环境注意
- Node 与 Foundry 安装在 `~/.local/toolchains/`（无 Homebrew）。使用前：
  `export PATH=~/.local/toolchains/node/bin:~/.local/toolchains/foundry:$PATH`
- Arc Foundry 二进制在 `~/.local/toolchains/arc-foundry/`，需要 `libusb`（Homebrew）才能运行。
- 当前后台进程（可能仍在运行）：anvil（:8545）、`npm run server`（:8787）、Vite（:5174；5173 被其他进程占用）。本地链已被 E2E 推进了时间并多次运行，`npm run local:up` 前可重启 anvil 获得干净状态（之后需重启 server）。

## 已知问题 / 限制
- 主包 1.3 MB 未做代码分割。
- Settings 中的模板/成员编辑需要 SIWE；Local 模式需在 Settings 中点击"Sign in to workspace"。
- 服务端重新读取部署记录需重启；前端需重新构建（记录在构建时打包）。
- 协商结算 offer 通过复制/粘贴 JSON 传递（未做服务端收件箱）。
- 交付内容 blob 对知道哈希的人可读。
- 未索引 Arc 原生 USDC 转账；Treasury 已标注。
- 未处理 USDC 黑名单导致的 revert 的专门提示（会显示通用失败信息）。

## 外部评审意见的处理（2026-11-01）
- 审核超时释放：机制核对无误（审核期内可拒绝、重新提交重置计时、审核期创建时固定、纠纷后可协商结算），补了专门测试，并在注资对话框显示规则。详见 `security.md §2.1`。
- gas：Arc 上表单预留 0.05 USDC；费用描述改为"可能 pending 或失败"；回执超时单独提示。
- 本地测试账户：已限制为 Local 模式 + 31337 链。
- 仍未验证：真实浏览器钱包（MetaMask/Rabby）连接、刷新重连与切换账户；Arc 测试网上的授权/注资/释放/领取；公网部署。

## 第二轮外部评审（GPT 网页版 + Astra，针对 5f25153）的处理
| 问题 | 处理 | 回归测试 |
|---|---|---|
| P1 超时后 Retry 会重发、刷新丢失待确认交易 | 广播后立即持久化哈希；未确认 ≠ 失败，只能按原哈希再次查询；有未确认交易时阻止该钱包的新交易（跨对话框/刷新/标签页）；全局横幅可查询或在核对后忽略 | `src/lib/tx.test.ts`（6 项）、`e2e/local.spec.ts` 阻断用例 |
| P1 旧结算签名在余额恢复后复活 | 合约：注资、交付、请求修改、释放、收回都递增 nonce，offer 只对签名时的状态有效 | `test_OldOfferDoesNotReviveWhenEscrowReturnsToSameAmount`、`test_EveryStateChangeInvalidatesOffers` |
| P1 坏元数据拖垮全量加载 | 共享运行时 schema：服务端写入校验 + 读取端逐条校验与降级；交付内容须属于该里程碑与 payee | `src/shared/__tests__/metadata.test.ts`、`src/lib/chainData.test.ts`、服务端用例 |
| P1（Astra）工作空间 owner 可重置全局索引器 | 线上重置仅限 `FLOWLEDGER_ADMIN_ADDRESSES`，10 分钟冷却 | `server/app.test.ts` |
| P1（Astra）重置与同步竞态导致漏历史 | generation 校验，旧任务丢弃 | `server/indexer.test.ts`（去掉修复会失败） |
| P1 静态前端跑不通交付 | 保持阻止（链上哈希必须指向可取回的内容）；改正文档，服务可同域托管前端 | 本机冒烟验证 |
| P2 gas 固定缓冲 | 预留随当前费用变化；余额未知时不接受金额；每步签名前复核 gas + 转出额 | `amounts.test.ts` |
| P2 ERC-1271 被前端挡住 | 改用链上 `publicClient.verifyTypedData` | 无（未在真实合约钱包上测） |
| P2 blob 截断、索引器健康、部署配置、CI | 分批读取 + `truncated`；不健康时改用 RPC；`.env` 自动加载、可配置监听地址、受信代理、Secure Cookie、`deploy:verify`；CI 加集成任务 | 服务端用例、本机运行 |

## 第三轮评审（Astra，针对 42f07f5）的处理
| 问题 | 处理 | 回归测试 |
|---|---|---|
| R1 P1 跨标签页检查不是互斥 | 整个流程持有钱包+链的 Web Locks 互斥锁，第二个流程直接拒绝；唤起钱包前先记录签名意图；每条记录独立存储键 | `tx.test.ts` 并发双标签、签名中意图可见 |
| R2 P1 RPC 故障被当作交易不存在 | 只有明确"未找到"才算未找到；RPC 错误不给解除按钮；解除文案说明"不代表没发出、不会取消" | `pendingTx.test.ts`、`e2e/local.spec.ts` |
| R3 P1 存储失败后保护丢失 | 开始前探测存储，不可用就拒绝；中途写入失败保留内存记录并提示勿刷新；损坏记录视为阻断 | `tx.test.ts` 3 项、`pendingTx.test.ts` |
| R4 P1 再次查询会用新账户继续 | 流程绑定账户与链；查询只查原哈希、不发送，剩余步骤需点 Continue；每步签名前复核账户与链 | `tx.test.ts` 2 项 |
| R5 P2 交付校验结果被缓存复用 | 缓存只按哈希存原始内容，每个里程碑渲染时按自己上下文校验 | `blobs.test.tsx`（真实 QueryClient） |
| R6 P2 钱包替换/取消被当成功 | 只有 `repriced` 算成功并记录实际哈希；取消/替换视为未发生 | `tx.test.ts` 2 项 |
| R7 P3 kind 白名单匹配到原型属性 | `Object.hasOwn` | `metadata-kinds.test.ts`、`app.test.ts` |
| P2 部署校验范围窄 | 期望网络由文件名决定（mainnet 5042 / testnet 5042002 + Arc USDC 地址）；必须有部署交易；校验前自动重新编译 | 本机反例（错网络、缺部署交易均失败） |
| P2 其他 | 请求体流式限制；blob 分批部分失败不丢其余；余额无数据时不接受金额；索引器缺口区块由 RPC 补齐、状态读取固定快照区块；发送的 gas 上限即核算值；CI 加 `deploy:verify` 与生产构建冒烟 | `chainData.test.ts`、`app.test.ts`、本机冒烟 |

## 第四轮评审（Astra，针对 f0c166b）的处理
| 问题 | 处理 | 回归测试 |
|---|---|---|
| F1 P1 不确定的钱包异常删除发送意图 | 钱包调用开始后只有明确的用户拒绝（4001，按类型判断）才清除意图；其他错误一律保留并进入未确认 | `tx.test.ts` 4 种错误 |
| F2 P1 意图写失败仍发送 | 意图必须持久化成功才唤起钱包，否则停止；只有哈希补写失败时保留已存意图 + 内存哈希；内存记录优先于旧的存储副本 | `tx.test.ts` 2 项（含另一页面） |
| F3 P2 不同 calldata 的替换被当作未发生 | 成功上链的替换交易进入待核对：记录保留并附替换哈希，面板显示替换链接，只能人工解除且不计为完成；无 calldata 的取消、回滚的替换才算未发生 | `tx.test.ts` 4 项、`e2e/local.spec.ts` |
| F4 P3 旧格式迁移静默丢弃 | 非数组/缺哈希条目转成阻断记录；新键全部写成功后才删旧键 | `pendingTx.test.ts` 3 项 |
| F5 P3 覆盖范围报告旧游标 | `coverage.toBlock` 为快照区块，新增 `indexedThrough`；说明文字写明哪段来自 RPC；尾段使用索引器的地址列表 | `chainData.test.ts` 2 项 |

合约未改动（自 42f07f5 起）。

## 第五轮评审（Astra，针对 52af4e4）与执行手册的处理
| 问题 | 处理 | 回归测试 |
|---|---|---|
| R52-1 P2 人工解除替换交易后仍显示普通 Retry（TX-REVIEW-01） | 新增 `review` / `reviewed` 两个流程状态和 `replaced` 步骤状态。review 时阻断并显示原交易与替换交易链接；解除后原对话框只有"关闭"，步骤不算 done 也不算 failed，不调用 onSuccess；流程标记为关闭，之后的 run 不会到达钱包。替换哈希写失败时提示刷新后只剩原交易记录 | `tx.test.ts` 5 项；Playwright：真实同 nonce 替换交易走完原 ActionDialog 的"解除 → 再查询"；撤回修复后单元和浏览器测试都失败 |
| 手册 TX05 真实双页 | 两个真实页面同时点击确认：交易池里只有 1 笔，刷新后记录仍阻断 | Playwright（真实浏览器 + 本地测试签名器） |
| 手册 7.1 干净安装 | 临时副本从 `npm ci` 开始全部重跑，期间发现并修正了 e2e 的类型错误 | `artifacts/release-candidate/logs/` |
| 手册 11 交付材料 | 新增 `release-readiness.md`、`studio-provenance.md`、`submission-package.md`、`artifacts/release-candidate/` | — |

未做：手册第 5–6 节的产品文案与页面收尾（首页标题、30 USDC 演示数据集、逐页视觉验收）。

仍未做：合约层操作 ID 去重、跨设备交易恢复、两个真实浏览器标签页与真实钱包加速/取消的验证、多索引进程共享数据库、全量读取的分页/增量缓存与负载测试、ERC-1271 自动化测试、真实钱包与 Arc 测试网验证、公网部署。

## 下一步（按优先级）
0. **你**：向主办方确认已有代码在 Studio 内继续开发是否合格（见 `submission-checklist.md` 合规风险）。
1. **你**：推送公开 GitHub → 登录 Arc Studio → 按 `arc-studio-workflow.md` 在 Studio 中生成/测试合约、部署测试网、构建应用（保留截图与项目 URL）。
2. **你**：用 Arc Foundry/Foundry 部署主网（`arc-integration.md §6`），填 `deployments/arc-mainnet.json`，运行 `npm run deploy:verify -- arc-mainnet`，再用小额 USDC 跑一笔真实流程，记录交易哈希。
   注意：合约在 5f25153 之后改过（结算 nonce），之前任何地方部署的旧版本都没有这个修复。42f07f5 之后（含 f0c166b 和第四轮修复）只改了前端/服务/脚本，合约未变。
3. 部署公开链接：用一个 Node 进程同时提供前端和 /api（`submission-checklist.md` 公开部署一节）；纯静态前端无法提交交付。
4. 录视频、填写 `submission-checklist.md` 中所有"待完成"，提交 DoraHacks。
5. 之后：代码分割、结算 offer 收件箱、原生 USDC 索引、黑名单错误提示、第三方审计。
