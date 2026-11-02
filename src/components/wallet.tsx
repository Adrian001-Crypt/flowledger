import { useQuery } from '@tanstack/react-query'
import { ChevronDown, LogOut, Wallet } from 'lucide-react'
import { useState } from 'react'
import { useConnect, useConnection, useConnectors, useDisconnect, useSignMessage, useSwitchChain } from 'wagmi'
import { createSiweMessage } from 'viem/siwe'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { erc20Abi } from 'viem'
import { formatUsdc, nativeToUsdcUnits } from '../shared/amounts'
import { isArcChain, spendableUsdc } from '../shared/chains'
import { api } from '../lib/api'
import { useApp } from '../lib/app'
import { describeTxError } from '../lib/errors'
import { shortAddress } from '../lib/format'
import { isLocalConnector, LOCAL_ACCOUNTS, type AppChainId } from '../lib/wagmi'
import { Badge, Button, CopyButton, Modal, Notice } from './ui'

export function useBalances() {
  const { address } = useConnection()
  const { deployment, publicClient } = useApp()
  return useQuery({
    queryKey: ['balances', deployment?.chainId, address],
    enabled: !!address && !!deployment && !!publicClient,
    refetchInterval: 8_000,
    queryFn: async () => {
      const gasFromUsdc = isArcChain(deployment!.chainId)
      const [usdc, native, fees] = await Promise.all([
        publicClient!.readContract({ address: deployment!.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [address!] }),
        publicClient!.getBalance({ address: address! }),
        gasFromUsdc ? publicClient!.estimateFeesPerGas() : null,
      ])
      // On Arc the ERC-20 and native balances are one USDC balance, and gas comes out of it.
      return { usdc, native, spendable: spendableUsdc(usdc, deployment!.chainId, fees?.maxFeePerGas), gasFromUsdc }
    },
  })
}

/**
 * Amount check against the spendable balance. Fails closed: while the balance is loading or could
 * not be read (or is not being read at all, e.g. no wallet or offline), the amount is not accepted.
 */
export function balanceError(balances: ReturnType<typeof useBalances>, amount: bigint, verb = 'sent'): string | null {
  if (balances.isError) return 'Could not read your USDC balance. Check the connection; the amount cannot be checked until it loads.'
  if (balances.isLoading) return 'Reading your USDC balance…'
  const b = balances.data
  // No data without an error (query disabled or paused, e.g. offline): still unknown, so not accepted.
  if (!b) return 'Your USDC balance is not available yet, so the amount cannot be checked.'
  if (amount <= b.spendable) return null
  return `Insufficient balance: at most ${formatUsdc(b.spendable)} can be ${verb}${b.gasFromUsdc ? ` (${formatUsdc(b.usdc - b.spendable)} is kept back for gas at the current fee)` : ''}`
}

/** Gate for any on-chain action: correct mode, deployment, wallet and network. */
export function useActionGate(): { ok: boolean; reason: string | null } {
  const { mode, deployment, expectedChain } = useApp()
  const { address, chainId } = useConnection()
  if (mode === 'demo') return { ok: false, reason: 'Demo mode is read-only. Switch to Local or Live to sign transactions.' }
  if (!deployment) return { ok: false, reason: 'Contracts are not configured for this mode.' }
  if (!address) return { ok: false, reason: 'Connect a wallet first.' }
  if (chainId !== expectedChain?.id) return { ok: false, reason: `Switch your wallet to ${expectedChain?.name}.` }
  return { ok: true, reason: null }
}

export function ConnectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { mode, expectedChain } = useApp()
  const connectors = useConnectors()
  const connect = useConnect()
  const [error, setError] = useState<string | null>(null)
  const injected = connectors.find((c) => c.type === 'injected')
  const local = connectors.filter(isLocalConnector)

  const doConnect = async (c: (typeof connectors)[number]) => {
    setError(null)
    try {
      await connect.mutateAsync({ connector: c, chainId: expectedChain?.id as AppChainId | undefined })
      onOpenChange(false)
    } catch (e) {
      const d = describeTxError(e)
      setError(d.kind === 'rejected' ? 'Connection request was rejected in the wallet.' : /provider|not found|undefined/i.test(d.message) ? 'No browser wallet detected. Install MetaMask, Rabby or another EVM wallet.' : d.message)
    }
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Connect a wallet" description={mode === 'local' ? 'Local mode: use a browser wallet on the local chain or one of the local test accounts.' : `Connect an EVM wallet on ${expectedChain?.name ?? 'Arc'}.`}>
      <div className="space-y-4">
        {mode === 'demo' && <Notice tone="info">Demo mode does not need a wallet. Switch mode to Local or Live to transact.</Notice>}
        <div>
          <Button className="w-full justify-start" icon={<Wallet className="size-4" />} onClick={() => injected && doConnect(injected)} loading={connect.isPending && connect.variables?.connector === injected} disabled={!injected || connect.isPending}>
            Browser wallet (MetaMask, Rabby, …)
          </Button>
          {mode === 'live' && (
            <p className="mt-2 text-xs text-ink-500">
              Arc uses USDC as gas (18 decimals natively). Some wallets label the gas balance “ETH”; it is USDC. FlowLedger reads your USDC through the 6-decimal ERC-20 interface.
            </p>
          )}
        </div>
        {mode === 'local' && (
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-ink-500">
              Local test accounts <Badge tone="violet">anvil only</Badge>
            </div>
            <div className="grid gap-2">
              {local.map((c, i) => (
                <button key={c.id} onClick={() => doConnect(c)} disabled={connect.isPending} className="flex items-center justify-between rounded-lg border border-ink-200 px-3 py-2 text-left text-sm hover:border-accent-500 hover:bg-accent-50 disabled:opacity-50">
                  <span className="font-medium text-ink-800">{LOCAL_ACCOUNTS[i].role}</span>
                  <span className="font-mono text-xs text-ink-400">{shortAddress(LOCAL_ACCOUNTS[i].address)}</span>
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-ink-400">These are anvil’s public, unlocked development accounts. Transactions are signed by the local node. Never use them on a real network.</p>
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Modal>
  )
}

export function WalletButton() {
  const { mode, expectedChain, session, setSession } = useApp()
  const { address, chainId, connector } = useConnection()
  const disconnect = useDisconnect()
  const [open, setOpen] = useState(false)
  const balances = useBalances()

  if (!address) {
    return (
      <>
        <Button variant="primary" size="sm" icon={<Wallet className="size-4" />} onClick={() => setOpen(true)} disabled={mode === 'demo'} title={mode === 'demo' ? 'Not needed in Demo mode' : undefined}>
          {mode === 'demo' ? 'Demo · no wallet' : 'Connect wallet'}
        </Button>
        <ConnectDialog open={open} onOpenChange={setOpen} />
      </>
    )
  }
  const wrongNet = expectedChain && chainId !== expectedChain.id
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button className="flex h-8 items-center gap-2 rounded-lg border border-ink-200 bg-white px-2.5 text-xs font-medium text-ink-800 hover:bg-ink-50">
          <span className={wrongNet ? 'size-2 rounded-full bg-amber-500' : 'size-2 rounded-full bg-emerald-500'} />
          <span className="font-mono">{shortAddress(address)}</span>
          {balances.data && !wrongNet && <span className="num hidden text-ink-500 sm:inline">{formatUsdc(balances.data.usdc)}</span>}
          <ChevronDown className="size-3.5 text-ink-400" />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={6} className="z-50 w-72 rounded-xl border border-ink-100 bg-white p-2 text-sm shadow-xl">
          <div className="px-2 py-1.5">
            <div className="flex items-center gap-1 font-mono text-xs text-ink-700">
              {address} <CopyButton value={address} />
            </div>
            <div className="mt-1 text-xs text-ink-400">via {connector?.name}</div>
          </div>
          {balances.data && (
            <div className="mx-2 my-1 rounded-lg bg-ink-50 px-3 py-2 text-xs">
              <div className="flex justify-between"><span className="text-ink-500">USDC (ERC-20, 6 dp)</span><span className="num font-medium">{formatUsdc(balances.data.usdc)}</span></div>
              {chainId && isArcChain(chainId) && (
                <div className="mt-1 flex justify-between"><span className="text-ink-500">Native USDC (gas, 18 dp)</span><span className="num">{formatUsdc(nativeToUsdcUnits(balances.data.native))}</span></div>
              )}
              {chainId && !isArcChain(chainId) && (
                <div className="mt-1 flex justify-between"><span className="text-ink-500">Local gas balance</span><span className="num">{(Number(balances.data.native / 10n ** 15n) / 1000).toFixed(3)}</span></div>
              )}
            </div>
          )}
          <div className="px-2 py-1 text-xs text-ink-500">Session: {session ? <span className="text-emerald-700">signed in until {new Date(session.expiresAt).toLocaleTimeString()}</span> : 'not signed in'}</div>
          <Menu.Separator className="my-1 h-px bg-ink-100" />
          <Menu.Item
            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-ink-700 outline-none data-[highlighted]:bg-ink-50"
            onSelect={async () => {
              if (session) await api.logout().catch(() => {})
              setSession(null)
              disconnect.mutate()
            }}
          >
            <LogOut className="size-4" /> Disconnect
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

export function NetworkBanner() {
  const { mode, expectedChain } = useApp()
  const { address, chainId } = useConnection()
  const switchChain = useSwitchChain()
  const [err, setErr] = useState<string | null>(null)
  if (mode === 'demo' || !address || !expectedChain || chainId === expectedChain.id) return null
  return (
    <div className="mb-4">
      <Notice
        tone="warn"
        title={`Wrong network: wallet is on chain ${chainId ?? 'unknown'}`}
        action={
          <Button size="sm" variant="primary" loading={switchChain.isPending} onClick={async () => {
            setErr(null)
            try {
              await switchChain.mutateAsync({ chainId: expectedChain.id as AppChainId })
            } catch (e) {
              const d = describeTxError(e)
              setErr(d.kind === 'rejected' ? 'Network switch was rejected. FlowLedger stays read-only until you switch.' : `Could not switch automatically: ${d.message}. Add chain ${expectedChain.id} manually.`)
            }
          }}>
            Switch to {expectedChain.name}
          </Button>
        }
      >
        {mode === 'live' ? `FlowLedger Live uses ${expectedChain.name} (chain ID ${expectedChain.id}). Actions are disabled until you switch.` : `Local mode uses the anvil chain (ID ${expectedChain.id}) at ${expectedChain.rpcUrls.default.http[0]}.`}
        {err && <div className="mt-1 font-medium">{err}</div>}
      </Notice>
    </div>
  )
}

/** Sign-In With Ethereum: proves wallet ownership to the workspace service. Not needed for on-chain actions. */
export function SignInButton({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const { session, setSession, expectedChain, apiOnline } = useApp()
  const { address, chainId } = useConnection()
  const sign = useSignMessage()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (session || !address) return null
  return (
    <div className="inline-flex flex-col items-start gap-1">
      <Button
        size={size}
        variant="accent"
        loading={busy}
        disabled={!apiOnline}
        title={!apiOnline ? 'Workspace service offline' : undefined}
        onClick={async () => {
          setBusy(true)
          setError(null)
          try {
            const { nonce } = await api.nonce()
            const now = new Date()
            const message = createSiweMessage({
              domain: window.location.host,
              address,
              statement: 'Sign in to FlowLedger workspace service. This does not authorize any transaction or token approval.',
              uri: window.location.origin,
              version: '1',
              chainId: chainId ?? expectedChain?.id ?? 1,
              nonce,
              issuedAt: now,
              expirationTime: new Date(now.getTime() + 10 * 60_000),
            })
            const signature = await sign.mutateAsync({ message })
            const res = await api.verify(message, signature)
            setSession({ address: res.address, expiresAt: res.expiresAt })
          } catch (e) {
            const d = describeTxError(e)
            setError(d.kind === 'rejected' ? 'Signature rejected. You can still use on-chain features.' : d.message)
          } finally {
            setBusy(false)
          }
        }}
      >
        Sign in to workspace
      </Button>
      {error && <span className="text-xs text-rose-600">{error}</span>}
    </div>
  )
}
