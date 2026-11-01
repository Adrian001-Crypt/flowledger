import { ArrowDownLeft, ArrowUpRight, CalendarClock, ClipboardCheck, Inbox, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useConnection } from 'wagmi'
import { formatUsdc, nativeToUsdcUnits } from '../shared/amounts'
import { isArcChain } from '../shared/chains'
import { escrowHeld } from '../shared/domain'
import { describeEvent } from '../shared/events'
import { buildFlows, computeOverview, computeTasks, inScope, makeScope, monthlyCashflow, PAYMENT_FLOWS } from '../shared/metrics'
import { useApp, useLabeler } from '../lib/app'
import { fmtDate, fmtRelative, shortAddress } from '../lib/format'
import { CashflowChart, EscrowBar, EscrowLegend } from '../components/charts'
import { Amount, Badge, Button, Card, CardHeader, Empty, OriginBadge, PageHeader, Stat, StatusBadge, TxLink } from '../components/ui'
import { useBalances } from '../components/wallet'
import { periodRange, PeriodSelector, WithData, type Period } from './common'

export function Dashboard() {
  return <WithData>{(d) => <DashboardInner d={d} />}</WithData>
}

function DashboardInner({ d }: { d: NonNullable<ReturnType<typeof useApp>['dataset']> }) {
  const { mode, scopeAddresses, workspace } = useApp()
  const { address, chainId } = useConnection()
  const label = useLabeler()
  const balances = useBalances()
  const [period, setPeriod] = useState<Period>('90d')
  const scope = useMemo(() => makeScope(scopeAddresses), [scopeAddresses])
  const flows = useMemo(() => buildFlows(d), [d])
  const range = useMemo(() => periodRange(period, d.now), [period, d.now])
  const o = useMemo(() => computeOverview(d, scope, range, flows), [d, scope, range, flows])
  const tasks = useMemo(() => computeTasks(d, scope), [d, scope])
  const cash = useMemo(() => monthlyCashflow(d, scope), [d, scope])
  const fmtLabel = (a: string) => label(a) ?? shortAddress(a)

  const memberTotals = useMemo(() => {
    const m = new Map<string, bigint>()
    for (const f of flows) {
      if (f.timestamp < range.from || f.timestamp > range.to) continue
      if (!PAYMENT_FLOWS.includes(f.type) || typeof f.to !== 'string' || f.to === 'escrow' || f.to === 'schedule') continue
      if (!inScope(scope, f.to)) continue
      m.set(f.to.toLowerCase(), (m.get(f.to.toLowerCase()) ?? 0n) + f.amount)
    }
    return [...m.entries()].sort((a, b) => (b[1] > a[1] ? 1 : -1))
  }, [flows, range.from, range.to, scope])

  const scopeLabel = mode === 'demo' ? `${workspace?.name} (all workspace addresses)` : address ? `${shortAddress(address)}${workspace ? ` + ${workspace.name} addresses` : ''}` : workspace ? `${workspace.name} addresses` : 'no addresses — connect a wallet'
  const myProjects = d.projects.filter((p) => inScope(scope, p.payer) || inScope(scope, p.payee))

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={<>Scope: <span className="font-medium text-ink-700">{scopeLabel}</span>. Figures come from contract state and confirmed events.</>}
        actions={
          <>
            <OriginBadge />
            <PeriodSelector value={period} onChange={setPeriod} />
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Wallet USDC balance"
          definition="ERC-20 balanceOf for the connected wallet (6 decimals). On Arc the same balance also pays gas (native, 18 decimals). Not included in any other tile."
          value={mode === 'demo' ? <span className="text-ink-300">n/a in demo</span> : balances.data ? formatUsdc(balances.data.usdc) : address ? '…' : <span className="text-ink-300">not connected</span>}
          hint={balances.data && chainId && isArcChain(chainId) ? `Gas balance ${formatUsdc(nativeToUsdcUnits(balances.data.native))} (same funds)` : mode === 'demo' ? 'Demo has no wallet' : undefined}
        />
        <Stat label="In escrow (you pay)" definition="Sum of funded − released − refunded for projects where a scope address is the payer. Still yours until released or refunded." value={formatUsdc(o.escrowAsPayer)} hint={`${o.awaitingYourReview.count} deliveries awaiting your review`} />
        <Stat label="In escrow (owed to you)" definition="Escrow held for projects where a scope address is the payee (and not also the payer). Counted once per project." value={formatUsdc(o.escrowAsPayee)} hint={`${o.awaitingClient.count} awaiting client · ${formatUsdc(o.awaitingClient.amount)}`} tone="accent" />
        <Stat label="Claimable now" definition="Milestones whose review period expired (payee may release) + scheduled payments past their release time where a scope address is the payee." value={formatUsdc(o.claimableNow.amount)} hint={`${o.claimableNow.count} item(s) · needs a transaction`} tone={o.claimableNow.count ? 'warn' : 'default'} />
        <Stat label={`Received · ${period}`} definition="Value that reached a scope address from outside the scope: escrow releases, settlement payouts, split payments and scheduled-payment releases. Internal moves between scope addresses are excluded." value={formatUsdc(o.received)} />
        <Stat label={`Paid out · ${period}`} definition="Value that left the scope to outside addresses via releases, settlements, splits or scheduled payments. Escrow deposits are custody, not payments, and are excluded." value={formatUsdc(o.paid)} />
        <Stat label="Scheduled outgoing" definition="Pre-funded scheduled payments (not yet due) where a scope address is the payer. Already deducted from wallets; held by FlowSchedule." value={formatUsdc(o.scheduledOutgoing)} />
        <Stat label={`Refunded to you · ${period}`} definition="Escrow returned to a scope payer via reclaim or settlement, and cancelled scheduled payments." value={formatUsdc(o.refunded)} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Needs attention" subtitle="Actions available to scope addresses right now" actions={<Badge tone={tasks.length ? 'amber' : 'gray'}>{tasks.length}</Badge>} />
          {tasks.length === 0 ? (
            <Empty icon={<ClipboardCheck className="size-5" />} title="You're all caught up">No deliveries to review, payments to execute or milestones to deliver.</Empty>
          ) : (
            <ul className="divide-y divide-ink-50">
              {tasks.slice(0, 6).map((t) => (
                <li key={t.id}>
                  <Link to={t.href} className="flex items-center gap-4 px-5 py-3 hover:bg-ink-50/60">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium text-ink-800">
                        <span className="truncate">{t.title}</span>
                        {t.urgency === 'high' && <Badge tone="amber">Action</Badge>}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-ink-500">{t.detail}</p>
                    </div>
                    <Amount value={t.amount} className="text-sm font-medium" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Upcoming · 30 days" subtitle="Milestone due dates and scheduled releases" />
          {o.upcoming.length === 0 ? (
            <Empty icon={<CalendarClock className="size-5" />} title="Nothing due soon" />
          ) : (
            <ul className="divide-y divide-ink-50">
              {o.upcoming.slice(0, 6).map((u, i) => (
                <li key={i}>
                  <Link to={u.href} className="flex items-center gap-3 px-5 py-2.5 hover:bg-ink-50/60">
                    <span className={u.direction === 'in' ? 'text-accent-600' : 'text-indigo-600'}>{u.direction === 'in' ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm text-ink-800">{u.title}</div>
                      <div className="text-xs text-ink-400">{u.kind === 'payment' ? 'Releases' : 'Due'} {fmtDate(u.at)} · {fmtRelative(u.at, d.now)}</div>
                    </div>
                    <Amount value={u.amount} className="text-xs" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Escrow by project" subtitle="Per-project contract balances" actions={<Link to="/projects/new"><Button size="sm" icon={<Plus className="size-3.5" />}>New project</Button></Link>} />
          {myProjects.length === 0 ? (
            <Empty icon={<Inbox className="size-5" />} title="No projects for this scope" action={<Link to="/projects/new"><Button variant="primary" size="sm">Create a project</Button></Link>}>
              Projects where a scope address is payer or payee appear here.
            </Empty>
          ) : (
            <div className="space-y-4 px-5 py-4">
              {myProjects.slice(0, 6).map((p) => (
                <Link key={p.id.toString()} to={`/projects/${p.id}`} className="block rounded-lg p-1 hover:bg-ink-50/60">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-medium text-ink-800">{p.name ?? `Project #${p.id}`}</span>
                      <StatusBadge status={p.status} />
                    </div>
                    <span className="num text-xs text-ink-500">{formatUsdc(p.released, { symbol: false })} released · {formatUsdc(escrowHeld(p), { symbol: false })} held · {formatUsdc(p.total)} total</span>
                  </div>
                  <EscrowBar total={p.total} released={p.released} held={escrowHeld(p)} refunded={p.refunded} />
                </Link>
              ))}
              <EscrowLegend />
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Received by member" subtitle={`Payments to scope addresses · ${period}`} />
          {memberTotals.length === 0 ? (
            <Empty title="No payments received in this period" />
          ) : (
            <table className="table-base">
              <tbody>
                {memberTotals.map(([addr, amt]) => (
                  <tr key={addr}>
                    <td className="truncate text-ink-800">{fmtLabel(addr)}</td>
                    <td className="text-right"><Amount value={amt} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Wallet cash flow" subtitle="USDC token transfers in/out of scope addresses by month (includes escrow deposits)" actions={<Link to="/treasury" className="text-xs font-medium text-accent-700 hover:underline">Treasury →</Link>} />
          <div className="px-3 py-4">{d.transfers.length ? <CashflowChart data={cash} /> : <Empty title="No transfers indexed for these addresses" />}</div>
        </Card>
        <Card>
          <CardHeader title="Recent activity" actions={<Link to="/activity" className="text-xs font-medium text-accent-700 hover:underline">All →</Link>} />
          <ul className="divide-y divide-ink-50">
            {[...d.events].reverse().filter((e) => e.name !== 'SplitPayment' && e.name !== 'MilestonesDefined').slice(0, 7).map((e, i) => (
              <li key={i} className="px-5 py-2.5">
                <p className="text-xs leading-relaxed text-ink-700">{describeEvent(e, (u) => formatUsdc(u), fmtLabel)}</p>
                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-400">
                  {fmtRelative(e.timestamp, d.now)} <TxLink hash={e.txHash} chainId={d.chainId} />
                </div>
              </li>
            ))}
            {d.events.length === 0 && <Empty title="No activity yet" />}
          </ul>
        </Card>
      </div>
    </>
  )
}
