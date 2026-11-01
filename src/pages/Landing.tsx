import { ArrowRight, CalendarClock, CheckCircle2, Lock, ShieldCheck, Split, Wallet } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useConnection } from 'wagmi'
import { useApp } from '../lib/app'
import { deploymentFor, LIVE_NETWORK, type AppMode } from '../lib/deployments'
import { Badge, Button, cx } from '../components/ui'
import { ConnectDialog } from '../components/wallet'

const flow = [
  { icon: Lock, title: 'Escrow by milestone', text: 'Client defines milestones and deposits USDC into the FlowEscrow contract. Partial funding allowed; payee and amounts lock once created.' },
  { icon: CheckCircle2, title: 'Deliver & approve', text: 'Studio submits a delivery reference. Client approves (or requests changes) within the review window; silence lets the studio release.' },
  { icon: Split, title: 'Split revenue', text: 'Released income is split across the team by basis points in one transaction, with the exact per-person amounts shown before signing.' },
  { icon: CalendarClock, title: 'Schedule payouts', text: 'Finance pre-funds future payments. From the release time anyone can execute them — funds always go to the payee.' },
]

export function Landing() {
  const { mode, setMode } = useApp()
  const { address } = useConnection()
  const nav = useNavigate()
  const [connectOpen, setConnectOpen] = useState(false)

  const choose = (m: AppMode) => {
    setMode(m)
    if (m === 'demo' || address) nav('/dashboard')
    else setConnectOpen(true)
  }
  const liveReady = !!deploymentFor('live')
  const localReady = !!deploymentFor('local')

  return (
    <div className="min-h-screen bg-ink-50">
      <header className="border-b border-ink-100 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
          <div className="flex items-center gap-2">
            <img src="/favicon.svg" alt="" className="size-7" />
            <span className="text-[15px] font-semibold tracking-tight">FlowLedger</span>
            <Badge tone="gray">draft v0.1</Badge>
          </div>
          <Link to="/dashboard" className="text-sm font-medium text-ink-600 hover:text-ink-900">Open app →</Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-10 lg:py-14">
        <div className="grid gap-10 lg:grid-cols-[1.1fr_1fr] lg:items-start">
          <div>
            <p className="text-xs font-semibold tracking-wider text-accent-700 uppercase">USDC payments on Arc</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink-900 lg:text-4xl">Project escrow, milestone payments and team payouts — in one ledger.</h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-ink-600">
              FlowLedger lets remote teams, freelancers, studios and DAOs hold client funds in escrow, release them per milestone, split income across members and schedule future payouts. Every balance traces back to a contract state or a confirmed event.
            </p>
            <ul className="mt-6 space-y-2 text-sm text-ink-600">
              <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent-600" /> No admin keys, no upgradeable proxies, no rescue function: funds only move to the payer or payee, by the documented rules.</li>
              <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent-600" /> Workspace roles manage labels, members and budgets only — they never control funds.</li>
              <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-amber-600" /> Unaudited hackathon draft. Mutual settlement is not arbitration. Use small amounts.</li>
            </ul>
          </div>

          <div className="card p-5">
            <h2 className="text-sm font-semibold text-ink-900">Choose how to run FlowLedger</h2>
            <div className="mt-4 space-y-2.5">
              {([
                { m: 'demo' as const, title: 'Demo', badge: <Badge tone="amber">no wallet</Badge>, text: 'Browse a complete sample workspace (Northwind Studio). Clearly labelled sample data; nothing on-chain.', ok: true },
                { m: 'local' as const, title: 'Local', badge: <Badge tone="violet">anvil + MockUSDC</Badge>, text: 'Real contract calls against a local chain. Run the full escrow → split → schedule flow with time travel.', ok: localReady, missing: 'Run npm run local:up first' },
                { m: 'live' as const, title: `Live · ${LIVE_NETWORK === 'arc-testnet' ? 'Arc Testnet' : 'Arc'}`, badge: <Badge tone="teal">real USDC</Badge>, text: 'Your wallet signs real transactions on Arc. Requires a recorded deployment.', ok: liveReady, missing: 'Not configured: no deployment recorded yet' },
              ]).map((o) => (
                <button key={o.m} onClick={() => choose(o.m)} className={cx('group flex w-full items-start gap-3 rounded-lg border px-4 py-3 text-left transition-colors hover:border-accent-500 hover:bg-accent-50/40', mode === o.m ? 'border-ink-300 bg-ink-50' : 'border-ink-200')}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-900">{o.title} {o.badge}</div>
                    <p className="mt-1 text-xs leading-relaxed text-ink-500">{o.text}</p>
                    {!o.ok && <p className="mt-1 text-xs font-medium text-amber-700">{o.missing}</p>}
                  </div>
                  <ArrowRight className="mt-1 size-4 shrink-0 text-ink-300 group-hover:text-accent-600" />
                </button>
              ))}
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-ink-100 pt-4">
              <span className="text-xs text-ink-500">{address ? `Connected ${address.slice(0, 6)}…${address.slice(-4)}` : 'No wallet connected'}</span>
              {!address && <Button size="sm" variant="primary" icon={<Wallet className="size-4" />} onClick={() => setConnectOpen(true)} disabled={mode === 'demo'}>Connect wallet</Button>}
            </div>
          </div>
        </div>

        <section className="mt-14">
          <h2 className="text-sm font-semibold text-ink-900">One project, end to end</h2>
          <p className="mt-1 text-sm text-ink-500">A design studio takes a client project from escrow to team payouts.</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {flow.map((f, i) => (
              <div key={f.title} className="card p-4">
                <div className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-md bg-ink-900 text-xs font-semibold text-white">{i + 1}</span>
                  <f.icon className="size-4 text-accent-600" />
                </div>
                <h3 className="mt-3 text-sm font-semibold text-ink-900">{f.title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-500">{f.text}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
      <ConnectDialog open={connectOpen} onOpenChange={(o) => { setConnectOpen(o); if (!o && address) nav('/dashboard') }} />
    </div>
  )
}
