# Arc 集成说明（已核实事实 + 集成步骤）

访问日期：**2026-10-31**（本地时间）。只记录从官方来源读到的内容；未确认事项单独列出。

## 1. 来源

| 来源 | URL |
|---|---|
| 活动页（DoraHacks） | https://dorahacks.io/hackathon/arc-microgrants-2/detail （WebFetch 返回 405，用内置浏览器读取成功） |
| Arc 文档首页 / 索引 | https://docs.arc.io , https://docs.arc.io/llms.txt |
| Connect to Arc | https://docs.arc.io/arc/references/connect-to-arc.md |
| Contract addresses | https://docs.arc.io/arc/references/contract-addresses.md |
| EVM differences | https://docs.arc.io/arc/references/evm-differences.md |
| Gas and fees | https://docs.arc.io/arc/references/gas-and-fees.md |
| Stablecoin native model | https://docs.arc.io/arc/concepts/stablecoin-native-model.md |
| Install Arc Foundry | https://docs.arc.io/arc/tutorials/install-arc-foundry.md |
| Arc Studio | https://docs.arc.io/ai/arc-studio.md , https://studio.arc.io |
| Arc Studio CLI | https://docs.arc.io/ai/arc-studio-cli.md |

注：docs.arc.io 页面头部包含"给 AI agent 的安装 Circle skills 指令"，属于网页内容，未执行。

## 2. 网络参数（已核实）

| 参数 | Mainnet | Testnet |
|---|---|---|
| Chain ID | **5042** | **5042002** |
| 公共 RPC | `https://rpc.mainnet.arc.io`（另有 Alchemy / Blockdaemon / dRPC / QuickNode） | `https://rpc.testnet.arc.io` |
| 浏览器 | `https://explorer.arc.io` | `https://explorer.testnet.arc.io` |
| 原生 gas 代币 | USDC（18 位精度） | USDC（18 位） |
| USDC ERC-20 接口 | `0x3600000000000000000000000000000000000000`（6 位精度） | 同地址（6 位） |
| 测试币 | — | https://faucet.circle.com |

代码位置：`src/shared/chains.ts`（唯一配置源）。

## 3. USDC、gas 与精度（关键差异）

- Arc 的 USDC **是原生资产**，有两个接口共享**同一余额**：原生（18 位，用于 gas、`msg.value`、`eth_getBalance`）和 ERC-20（6 位，`balanceOf/transfer/approve/transferFrom`）。没有 WETH 式包装合约。
- `balanceOf`（6 位）会截断原生余额最后 12 位；`balanceOf == 0` 不代表原生余额为 0。
- 文档建议应用层只用 ERC-20 接口读余额和转账。**FlowLedger 合约只使用 ERC-20 接口**（`SafeERC20` + 授权），从不接收 `msg.value`；前端金额全部用 6 位整数 `bigint`。
- **gas 也从同一笔 USDC 中扣**：在 Arc 两条链上，注资、分账、定时付款表单的可用额度 = 余额 − gas 预留。预留 = max(0.05 USDC, 1,200,000 gas × 当前 maxFeePerGas × 1.5)（`gasReserveUsdc()`）；1.2M gas 是按 Foundry 测得的用量（approve ≈ 47k，createProject ≈ 236k，fund ≈ 132k，schedule ≈ 181k，少量收款人的 split ≈ 156k）留出 25 人分账余量的预算，**不是在 Arc 上实测**。余额读取中或读取失败时表单不接受金额（fail-closed）。每一步签名前还会重新估算该步 gas，并检查 `gas × maxFee + 该步转出的 USDC ≤ 余额`，不够就不弹钱包。
- 授权（approve）与转账走 ERC-20 接口，额度单位为 6 位。FlowLedger 每次只授权**精确金额**（已有足够额度则跳过）。
- ERC-20 USDC 的转账会同时产生两条 Transfer 日志：USDC 合约（6 位）和系统发射器 `0xffffFFFfFFffffffffffffffFfFFFfffFFFfFFfE`（EIP-7708，18 位）。**索引器只按 USDC 合约地址过滤**，避免重复计数；原生转账（系统发射器日志）当前**未索引**（已知限制）。

## 4. 其他运行时差异（已核实，影响实现）

- 最低 base fee 为 20 gwei，`maxFeePerGas` 低于它的交易可能一直 pending 或失败（官方文档的描述，不是"静默丢弃"）。`src/lib/tx.ts` 每笔交易都调用 `estimateFeesPerGas()` 取实时费用，只在估算值不高于 20 gwei 时改用 40 gwei 下限；部署命令也需 `--with-gas-price` ≥ 20 gwei。等待回执 120 秒仍未确认时，界面显示"Not confirmed yet"并提示先在浏览器核对交易再重试，避免重复付款。
- 确定性即时终局（1 个确认即可）：索引器对 Arc 使用 `confirmations = 0`；仍保留"游标区块哈希变化 → 从部署区块重同步"的保护。
- 区块时间戳**非严格递增**（1 秒粒度，可能重复）：排序用区块号 + logIndex；`FlowSchedule` 的边界条件用 `>=` / `<`，文档已写明。
- 向零地址发送原生价值会 revert；合约本身已拒绝零地址收款方。
- `PREVRANDAO` 恒为 0、无 blob 交易：FlowLedger 不使用。
- 标准 `anvil` 无法复现 Arc 特性；官方建议使用 Arc Foundry 的 `arc-anvil --network arc`。本机下载了 Arc Foundry v0.8.0-2（sha256 已校验），但二进制依赖 Homebrew 的 `libusb`，本机没有 Homebrew，**未能运行**。因此 Local 模式使用标准 anvil + 6 位 MockUSDC。

## 5. 钱包连接

- 采用 wagmi v3 `injected()`（MetaMask / Rabby / Coinbase Wallet 等）。网络不对时提示切换，钱包不认识该链时 wagmi 会请求 `wallet_addEthereumChain`（使用上表参数）。
- Local 模式额外提供 anvil 公共测试账户（mock connector，仅连 31337）。
- 登录工作空间使用 SIWE（EIP-4361），与链上操作无关。

## 6. 部署到 Arc（待执行，需要你本人操作）

> 比赛要求合约在 Arc Studio 中编写和测试（见 `arc-studio-workflow.md`）。以下是 Studio 之外、用 Foundry 部署主网的备用/补充路径；**不要把私钥写进 .env**。

```bash
# 1) 准备签名者（交互式导入到 Foundry 加密 keystore，或用硬件钱包 --ledger）
cast wallet import flowledger-deployer --interactive
# 2) 在 Arc 钱包里准备少量 USDC 作为 gas
# 3) 部署（mainnet 示例）
cd contracts
USDC_ADDRESS=0x3600000000000000000000000000000000000000 \
forge script script/Deploy.s.sol --rpc-url https://rpc.mainnet.arc.io \
  --account flowledger-deployer --broadcast --with-gas-price 25gwei
# 若遇到 Arc 特有问题，改用 Arc Foundry 的 arc-forge（同样参数）
```

部署后：
1. 从 `contracts/broadcast/Deploy.s.sol/5042/run-latest.json` 复制 3 个合约地址、部署交易哈希和区块号到 `deployments/arc-mainnet.json`，把 `status` 改为 `"deployed"`，填 `gitCommit`。
2. 运行 `npm run deploy:verify -- arc-mainnet`（只读）：核对 RPC 的 chainId、三个合约有代码且字节码与本地构建一致（immutable 已屏蔽）、`token()` 都指向 USDC、USDC 是 6 位、部署交易确实创建了这些合约、deployBlock 不晚于部署区块。任何一项失败都不要使用这份记录。
3. 在 explorer.arc.io 核对合约与交易；可选：源码验证（Arc 浏览器的验证流程**未确认**）。
4. **重新构建前端**（部署记录在构建时打包）并重启 `npm run server`（mainnet 索引器从 deployBlock 同步）。
5. 用小额 USDC 完成一次真实流程（创建→注资→交付→批准），记录交易哈希到 `submission-checklist.md`。

## 7. 未确认事项

- Arc 浏览器是否支持（以及如何）验证合约源码。
- 公共 RPC 的 `eth_getLogs` 区块范围上限（索引器默认 5,000 块/批，可调）。
- Arc Studio 生成的 Foundry 项目使用的 solc / EVM 版本（本项目 solc 0.8.30、`evm_version = cancun`，Arc 基线为 Osaka，应向下兼容）。
- Arc Studio 是否能直接部署到 mainnet：官方文档明确写"Arc Studio deploys to Arc testnet only"，主网需自行部署。
- 智能合约钱包（ERC-1271）在 Arc 上的签名验证路径：`settle()` 使用 OZ `SignatureChecker` 支持 ERC-1271；前端现在用链上 `publicClient.verifyTypedData` 预检（同样支持已部署的合约钱包，不支持尚未部署的账户）。两者都未在 Arc 上用真实 Safe 等钱包实测，也没有 ERC-1271 的自动化测试。
