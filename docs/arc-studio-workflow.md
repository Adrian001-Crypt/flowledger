# Arc Studio 工作流

## 实际完成情况（诚实记录）

| 项目 | 状态 |
|---|---|
| 访问 Arc Studio 官网与文档 | ✅ 已读取 studio.arc.io、docs.arc.io/ai/arc-studio.md、arc-studio-cli.md（2026-10-31） |
| 登录 Arc Studio / 创建项目 | ❌ 未完成：需要你的账户（浏览器设备授权登录），我没有也不应获取凭证 |
| 安装 Arc Studio CLI | ❌ 未执行（`npm i -g @circle-fin/arc-studio-cli` 需要你确认；登录仍需你本人） |
| 在 Studio 中编写/测试合约 | ❌ 未完成 |
| 在 Studio 中部署测试网 | ❌ 未完成 |
| 在 Studio 中构建应用 / 预览 | ❌ 未完成 |
| Studio 推送到 GitHub | ❌ 未完成 |

**本仓库中的所有代码均在 Claude Code 本地完成，没有任何 Arc Studio 使用记录。**

## Arc Studio 能力（来自官方文档）

- 浏览器版：实时预览、可编辑代码与文件工作台、终端。也可把 Studio setup prompt 粘贴进 Claude / Codex / Cursor 使用。
- 生成并编译 Solidity，**只部署到 Arc 测试网**（"it does not deploy to mainnet on your behalf"）。
- 可基于已部署合约构建前端；有 USDC 与测试网水龙头；可连接钱包在预览中签名。
- 导出：推送到 GitHub。
- CLI：`login / run / pull / ls / cat / clone / apps / deployments / preview / open`；`--file` 上传文件（只读引用放到 `context/`，或 `本地:工作区路径` 往返编辑）；`clone owner/repo` 在服务端克隆公开仓库。沙箱是 **Vite + Foundry** 应用：Solidity 放 `contracts/`，前端放 `src/`。
- `run --output json` 返回 `deployments`（地址、网络、浏览器链接、交易哈希）、`previewUrl`、`webUrl`（即项目 URL）。文档提醒这些输出来自沙箱 agent，需自行核实。

## 推荐步骤（你来操作；预计 2–4 小时）

> 目标：让评审能从 Studio 项目中看到合约编写、测试、部署和应用构建的真实过程。

### A. 准备
1. 把本仓库推到你的**公开** GitHub（例如 `flowledger`）。我没有提交或推送，需你确认后执行：
   ```bash
   git add -A && git commit -m "FlowLedger draft" && git branch -M main
   git remote add origin git@github.com:<you>/flowledger.git && git push -u origin main
   ```
2. 登录 https://studio.arc.io ，新建 app。记录地址栏的项目 URL（`https://studio.arc.io/app/…`）。

### B. 合约：在 Studio 中编写与测试
3. 在 Studio 聊天中贴入 `docs/arc-studio-prompt.md` 的第 1 段（合约规格），并附上本仓库作为参考：
   - 浏览器版：把 `contracts/src/*.sol` 和 `docs/contract-state-machines.md` 作为上下文；或
   - CLI：`arc-studio run --prompt-file docs/arc-studio-prompt.md --file contracts/src/FlowEscrow.sol:contracts/FlowEscrow.sol --file contracts/src/FlowSplitter.sol:contracts/FlowSplitter.sol --file contracts/src/FlowSchedule.sol:contracts/FlowSchedule.sol --file docs/contract-state-machines.md --session flowledger --output json`
4. 让 Studio 生成/审阅合约，并**在 Studio 中运行测试**（可让它移植 `contracts/test/*.t.sol`）。保存测试输出截图。
5. 让 Studio 部署三个合约到 **Arc 测试网**，把地址写入 `deployments/arc-testnet.json`（status 改为 deployed）。

### C. 应用：在 Studio 中构建
6. 让 Studio 基于已部署合约构建前端；可 `arc-studio clone <you>/flowledger` 把本仓库前端带入沙箱，再由 Studio 适配（`VITE_LIVE_NETWORK=arc-testnet`）。
7. 在 Studio 预览里连接钱包，跑一遍：创建项目 → 注资 → 交付 → 批准 → 分账 → 定时付款。
8. Studio → 推送 GitHub。

### D. 主网（Studio 不代部署）
9. 用 Foundry/Arc Foundry 从 Studio 推送的同一份合约源码部署到 mainnet（命令见 `arc-integration.md §6`），填写 `deployments/arc-mainnet.json`。
10. 让 Studio 中的应用指向 mainnet 部署（`VITE_LIVE_NETWORK=arc-mainnet`），用**小额**真实 USDC 完成至少一笔经过合约的交易；记录哈希。
11. 发布公开链接（Studio 预览/部署或 Vercel 等静态托管：Demo 与 Live 的链上读取可无后端运行；工作空间功能需部署 `server/`）。
12. 录制视频（`demo-script.md`），提交 DoraHacks。

### 注意
- Studio 生成的代码可能与本仓库不同。**以 Studio 最终部署的源码为准**更新 ABI（`npm run abis` 需对应的 Foundry 产物）和 `deployments/*.json`。
- 不要在 Studio 或仓库中粘贴私钥/助记词。
