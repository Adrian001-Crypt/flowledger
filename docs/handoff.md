# 交接文档

更新：2026-11-01 凌晨（本地）。**活动截止 2026-11-01 22:59 UTC-5。**

## 当前状态
- ✅ 合约：FlowEscrow / FlowSplitter / FlowSchedule + Deploy 脚本；52 个 Foundry 测试通过。
- ✅ Web：12 个页面（入口、Dashboard、Projects、Project Detail、Create Project、Splits、Create Split、Scheduled、Create Schedule、Treasury、Activity、Settings/Help）+ NotFound；Demo / Local / Live 三模式。
- ✅ 服务：SIWE、工作空间/角色/地址簿/预算/模板/活动、内容寻址元数据、事件索引器。
- ✅ 本地闭环：脚本 E2E 与 Playwright UI E2E 均通过。
- ❌ Arc Studio：未登录、未使用（需要你的账户）。
- ❌ Arc 测试网/主网部署与真实交易：未发生。`deployments/arc-*.json` 为 pending。
- 🟡 Git：已提交到本地 `main`，**未推送**（无 remote）。`.github/workflows/ci.yml` 在推送后运行合约测试、lint、类型检查、单元测试和构建。

## 本机环境注意
- Node 与 Foundry 安装在 `~/.local/toolchains/`（无 Homebrew）。使用前：
  `export PATH=~/.local/toolchains/node/bin:~/.local/toolchains/foundry:$PATH`
- Arc Foundry 二进制在 `~/.local/toolchains/arc-foundry/`，需要 `libusb`（Homebrew）才能运行。
- 当前后台进程（可能仍在运行）：anvil（:8545）、`npm run server`（:8787）、Vite（:5174；5173 被其他进程占用）。本地链已被 E2E 推进了时间并多次运行，`npm run local:up` 前可重启 anvil 获得干净状态（之后需重启 server）。

## 已知问题 / 限制
- 主包 1.3 MB 未做代码分割。
- Settings 中的模板/成员编辑需要 SIWE；Local 模式需在 Settings 中点击"Sign in to workspace"。
- 服务端重新读取部署记录需重启。
- 协商结算 offer 通过复制/粘贴 JSON 传递（未做服务端收件箱）。
- 交付内容 blob 对知道哈希的人可读。
- 未索引 Arc 原生 USDC 转账；Treasury 已标注。
- 未处理 USDC 黑名单导致的 revert 的专门提示（会显示通用失败信息）。

## 外部评审意见的处理（2026-11-01）
- 审核超时释放：机制核对无误（审核期内可拒绝、重新提交重置计时、审核期创建时固定、纠纷后可协商结算），补了专门测试，并在注资对话框显示规则。详见 `security.md §2.1`。
- gas：Arc 上表单预留 0.05 USDC；费用描述改为"可能 pending 或失败"；回执超时单独提示。
- 本地测试账户：已限制为 Local 模式 + 31337 链。
- 仍未验证：真实浏览器钱包（MetaMask/Rabby）连接、刷新重连与切换账户；Arc 测试网上的授权/注资/释放/领取；公网部署。

## 下一步（按优先级）
0. **你**：向主办方确认已有代码在 Studio 内继续开发是否合格（见 `submission-checklist.md` 合规风险）。
1. **你**：推送公开 GitHub → 登录 Arc Studio → 按 `arc-studio-workflow.md` 在 Studio 中生成/测试合约、部署测试网、构建应用（保留截图与项目 URL）。
2. **你**：用 Arc Foundry/Foundry 部署主网（`arc-integration.md §6`），填 `deployments/arc-mainnet.json`，用小额 USDC 跑一笔真实流程，记录交易哈希。
3. 部署公开链接（静态前端可直接读链；工作空间功能需部署 server）。
4. 录视频、填写 `submission-checklist.md` 中所有"待完成"，提交 DoraHacks。
5. 之后：代码分割、结算 offer 收件箱、原生 USDC 索引、黑名单错误提示、第三方审计。
