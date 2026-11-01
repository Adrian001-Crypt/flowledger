import { Plus, Split as SplitIcon } from 'lucide-react'
import { useMemo } from 'react'
import { Link } from 'react-router'
import { bpsToPercent, formatUsdc } from '../shared/amounts'
import { useApp, useLabeler } from '../lib/app'
import { downloadCsv } from '../lib/csv'
import { fmtDateTime, shortAddress } from '../lib/format'
import { AddressChip, Amount, Badge, Button, Card, CardHeader, Empty, OriginBadge, PageHeader, TxLink } from '../components/ui'
import { WithData } from './common'

export function Splits() {
  const { workspace } = useApp()
  const label = useLabeler()
  return (
    <WithData>
      {(d) => <SplitsInner d={d} templates={workspace?.splitTemplates ?? []} label={label} />}
    </WithData>
  )
}

function SplitsInner({ d, templates, label }: { d: NonNullable<ReturnType<typeof useApp>['dataset']>; templates: NonNullable<ReturnType<typeof useApp>['workspace']>['splitTemplates']; label: (a: string) => string | null }) {
  const totals = useMemo(() => {
    const m = new Map<string, bigint>()
    for (const s of d.splits) for (const p of s.payments) m.set(p.recipient.toLowerCase(), (m.get(p.recipient.toLowerCase()) ?? 0n) + p.amount)
    return [...m.entries()].sort((a, b) => (b[1] > a[1] ? 1 : -1))
  }, [d.splits])
  const projectName = (id: bigint | null) => (id ? (d.projects.find((p) => p.id === id)?.name ?? `Project #${id}`) : null)

  const exportCsv = () =>
    downloadCsv(`flowledger-splits-${new Date().toISOString().slice(0, 10)}.csv`, d.splits.flatMap((s) => s.payments.map((p) => ({
      split_id: s.id.toString(), timestamp_utc: new Date(s.timestamp * 1000).toISOString(), payer: s.payer, title: s.title ?? '', project_id: s.projectId?.toString() ?? '',
      recipient: p.recipient, recipient_label: label(p.recipient) ?? '', bps: p.bps, amount_usdc: formatUsdc(p.amount, { symbol: false }).replace(/,/g, ''), tx_hash: s.txHash ?? '', source: d.origin,
    }))))

  return (
    <>
      <PageHeader title="Split payments" subtitle="One-shot revenue splits through the non-custodial FlowSplitter contract. Shares are basis points; the rounding remainder goes to the first recipient." actions={<><OriginBadge /><Button onClick={exportCsv} disabled={!d.splits.length}>Export CSV</Button><Link to="/splits/new"><Button variant="primary" icon={<Plus className="size-4" />}>New split</Button></Link></>} />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="Split history" subtitle={`${d.splits.length} executed split(s), from contract events`} />
            {d.splits.length === 0 ? (
              <Empty icon={<SplitIcon className="size-5" />} title="No splits executed yet" action={<Link to="/splits/new"><Button variant="primary" size="sm">Create a split</Button></Link>}>Distribute received income to several addresses in one transaction.</Empty>
            ) : (
              <ul className="divide-y divide-ink-50">
                {d.splits.map((s) => (
                  <li key={s.id.toString()} className="px-5 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 font-medium text-ink-900">{s.title ?? `Split #${s.id}`} <Badge>#{s.id.toString()}</Badge>{s.projectId && <Link to={`/projects/${s.projectId}`}><Badge tone="blue">{projectName(s.projectId)}</Badge></Link>}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-500">{fmtDateTime(s.timestamp)} · from <AddressChip address={s.payer} /> <TxLink hash={s.txHash} chainId={d.chainId} /></div>
                      </div>
                      <Amount value={s.amount} className="font-semibold" />
                    </div>
                    <table className="mt-3 w-full text-xs">
                      <tbody>
                        {s.payments.map((p, i) => (
                          <tr key={i} className="border-t border-ink-50">
                            <td className="py-1.5"><AddressChip address={p.recipient} /></td>
                            <td className="num py-1.5 text-right text-ink-500">{bpsToPercent(p.bps)}</td>
                            <td className="py-1.5 text-right"><Amount value={p.amount} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Templates" subtitle="Saved in the workspace (app layer). Not stored on-chain — every split shows final amounts before signing." />
            {templates.length === 0 ? <Empty title="No templates" /> : (
              <ul className="divide-y divide-ink-50">
                {templates.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-ink-800">{t.name}</div>
                      <div className="truncate text-xs text-ink-400">{t.recipients.map((r) => `${r.label} ${bpsToPercent(r.bps)}`).join(' · ')}</div>
                    </div>
                    <Link to={`/splits/new?template=${t.id}`}><Button size="sm">Use</Button></Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title="Received via splits" subtitle="All time, per recipient" />
            {totals.length === 0 ? <Empty title="Nothing yet" /> : (
              <table className="table-base"><tbody>{totals.map(([a, v]) => <tr key={a}><td className="text-ink-800">{label(a) ?? shortAddress(a)}</td><td className="text-right"><Amount value={v} /></td></tr>)}</tbody></table>
            )}
          </Card>
        </div>
      </div>
    </>
  )
}
