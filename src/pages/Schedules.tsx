import { CalendarClock, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useConnection } from 'wagmi'
import { flowScheduleAbi } from '../shared/abis.generated'
import { formatUsdc } from '../shared/amounts'
import { paymentView, type Dataset, type PaymentView, type ScheduledPayment } from '../shared/domain'
import { useApp } from '../lib/app'
import { downloadCsv } from '../lib/csv'
import { fmtDate, fmtExact, fmtRelative, localTimeZone } from '../lib/format'
import { ActionDialog } from '../components/ActionDialog'
import { AddressChip, Amount, Button, Card, CardHeader, Empty, Notice, OriginBadge, PageHeader, StatusBadge, SummaryRow, TxLink } from '../components/ui'
import { Segmented, WithData } from './common'

export function Schedules() {
  return <WithData>{(d) => <Inner d={d} />}</WithData>
}

function Inner({ d }: { d: Dataset }) {
  const { deployment } = useApp()
  const { address } = useConnection()
  const [tab, setTab] = useState<PaymentView | 'all'>('all')
  const [act, setAct] = useState<{ kind: 'release' | 'cancel'; p: ScheduledPayment } | null>(null)
  const views = useMemo(() => d.payments.map((p) => ({ p, v: paymentView(p, d.now) })), [d])
  const count = (v: PaymentView) => views.filter((x) => x.v === v).length
  const list = views.filter((x) => tab === 'all' || x.v === tab).sort((a, b) => a.p.releaseAt - b.p.releaseAt)
  const upcoming = views.filter((x) => x.v === 'scheduled').sort((a, b) => a.p.releaseAt - b.p.releaseAt)
  const byMonth = new Map<string, typeof upcoming>()
  for (const x of upcoming) {
    const k = new Date(x.p.releaseAt * 1000).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    byMonth.set(k, [...(byMonth.get(k) ?? []), x])
  }
  const tx = (name: string, id: bigint) => [...d.events].reverse().find((e) => e.contract === 'schedule' && e.name === name && String(e.args.paymentId) === id.toString())?.txHash

  const exportCsv = () => downloadCsv(`flowledger-scheduled-${new Date().toISOString().slice(0, 10)}.csv`, views.map(({ p, v }) => ({
    payment_id: p.id.toString(), title: p.title ?? '', payer: p.payer, payee: p.payee, amount_usdc: formatUsdc(p.amount, { symbol: false }).replace(/,/g, ''), release_at_utc: new Date(p.releaseAt * 1000).toISOString(), status: v, scheduled_tx: tx('PaymentScheduled', p.id) ?? '', paid_tx: tx('PaymentReleased', p.id) ?? '', source: d.origin,
  })))

  return (
    <>
      <PageHeader title="Scheduled payments" subtitle={`Pre-funded payments held by FlowSchedule. Times shown in ${localTimeZone}.`} actions={<><OriginBadge /><Button onClick={exportCsv} disabled={!views.length}>Export CSV</Button><Link to="/schedules/new"><Button variant="primary" icon={<Plus className="size-4" />}>Schedule payment</Button></Link></>} />
      <div className="mb-4"><Notice tone="info" title="Nothing runs automatically">A payment becomes <b>claimable</b> at its release time. Someone — the payee, the payer, or any account — must send a transaction to execute it. Funds always go to the payee. No automation service is connected in this draft.</Notice></div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Payments" actions={<Segmented label="Filter by status" value={tab} onChange={setTab} options={[{ id: 'all', label: 'All', count: views.length }, { id: 'scheduled', label: 'Scheduled', count: count('scheduled') }, { id: 'claimable', label: 'Claimable', count: count('claimable') }, { id: 'paid', label: 'Paid', count: count('paid') }, { id: 'cancelled', label: 'Cancelled', count: count('cancelled') }]} />} />
          {list.length === 0 ? (
            <Empty icon={<CalendarClock className="size-5" />} title="No payments here" action={<Link to="/schedules/new"><Button size="sm" variant="primary">Schedule a payment</Button></Link>} />
          ) : (
            <div className="overflow-x-auto">
              <table className="table-base min-w-[760px]">
                <thead><tr><th>Payment</th><th>Payee</th><th>Release time</th><th>Status</th><th className="text-right">Amount</th><th /></tr></thead>
                <tbody>
                  {list.map(({ p, v }) => {
                    const isPayer = address?.toLowerCase() === p.payer.toLowerCase()
                    return (
                      <tr key={p.id.toString()}>
                        <td><div className="font-medium text-ink-900">{p.title ?? `Payment #${p.id}`}</div><div className="mt-0.5 flex items-center gap-1 text-xs text-ink-400">#{p.id.toString()} · from <AddressChip address={p.payer} /></div></td>
                        <td className="text-xs"><AddressChip address={p.payee} /></td>
                        <td className="text-xs"><div className="text-ink-700" title={fmtExact(p.releaseAt)}>{fmtDate(p.releaseAt)} {new Date(p.releaseAt * 1000).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}</div><div className="text-ink-400">{fmtRelative(p.releaseAt, d.now)}</div></td>
                        <td><StatusBadge status={v} />{v === 'paid' && <div className="mt-1"><TxLink hash={tx('PaymentReleased', p.id)} chainId={d.chainId} /></div>}</td>
                        <td className="text-right"><Amount value={p.amount} className="font-medium" /></td>
                        <td className="text-right whitespace-nowrap">
                          {v === 'claimable' && <Button size="sm" variant="accent" onClick={() => setAct({ kind: 'release', p })} disabled={d.origin === 'demo' || !deployment}>Execute</Button>}
                          {v === 'scheduled' && isPayer && <Button size="sm" variant="danger" onClick={() => setAct({ kind: 'cancel', p })}>Cancel</Button>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Upcoming releases" subtitle="Calendar of scheduled (not yet claimable) payments" />
          {upcoming.length === 0 ? <Empty title="Nothing scheduled" /> : (
            <div className="space-y-4 p-5">
              {[...byMonth.entries()].map(([month, items]) => (
                <div key={month}>
                  <div className="mb-2 text-xs font-semibold tracking-wide text-ink-400 uppercase">{month}</div>
                  <ul className="space-y-2">
                    {items.map(({ p }) => (
                      <li key={p.id.toString()} className="flex items-center gap-3">
                        <div className="flex w-11 shrink-0 flex-col items-center rounded-md border border-ink-100 py-1"><span className="text-[10px] text-ink-400 uppercase">{new Date(p.releaseAt * 1000).toLocaleDateString('en-US', { weekday: 'short' })}</span><span className="num text-sm font-semibold">{new Date(p.releaseAt * 1000).getDate()}</span></div>
                        <div className="min-w-0 flex-1"><div className="truncate text-sm text-ink-800">{p.title ?? `Payment #${p.id}`}</div><div className="text-xs text-ink-400">{fmtRelative(p.releaseAt, d.now)}</div></div>
                        <Amount value={p.amount} className="text-xs" />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
      {act && deployment && (
        <ActionDialog open onOpenChange={(o) => !o && setAct(null)} danger={act.kind === 'cancel'}
          title={act.kind === 'release' ? `Execute payment #${act.p.id}` : `Cancel payment #${act.p.id}`}
          confirmLabel={act.kind === 'release' ? 'Execute payment' : 'Cancel & refund'}
          summary={<>
            <SummaryRow label="Payee"><AddressChip address={act.p.payee} /></SummaryRow>
            <SummaryRow label="Amount"><Amount value={act.p.amount} className="text-base" /></SummaryRow>
            <SummaryRow label="Release time">{fmtExact(act.p.releaseAt)}</SummaryRow>
            <SummaryRow label="Effect">{act.kind === 'release' ? 'Funds go to the payee, whoever sends this transaction.' : 'Refund to the payer. Only possible strictly before the release time; if the transaction lands at or after it, it reverts.'}</SummaryRow>
          </>}
          warning={act.kind === 'cancel' && act.p.releaseAt - d.now < 600 ? <Notice tone="warn">Less than 10 minutes before release. Cancellation may arrive too late and revert.</Notice> : undefined}
          steps={() => [{ label: act.kind === 'release' ? 'Release scheduled payment' : 'Cancel scheduled payment', call: { address: deployment.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: act.kind, args: [act.p.id] } }]}
        />
      )}
    </>
  )
}
