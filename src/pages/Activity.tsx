import { useQuery } from '@tanstack/react-query'
import { Activity as ActivityIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatUsdc } from '../shared/amounts'
import type { Dataset } from '../shared/domain'
import { describeEvent } from '../shared/events'
import { api } from '../lib/api'
import { useApp, useLabeler } from '../lib/app'
import { downloadCsv } from '../lib/csv'
import { fmtDateTime, fmtExact, shortAddress } from '../lib/format'
import { Badge, Button, Card, Empty, OriginBadge, PageHeader, TxLink } from '../components/ui'
import { Segmented, WithData } from './common'

type Kind = 'all' | 'escrow' | 'splitter' | 'schedule' | 'workspace'

export function ActivityPage() {
  return <WithData>{(d) => <Inner d={d} />}</WithData>
}

function Inner({ d }: { d: Dataset }) {
  const { workspace, session, mode } = useApp()
  const label = useLabeler()
  const [kind, setKind] = useState<Kind>('all')
  const appQ = useQuery({ queryKey: ['activity', workspace?.id], queryFn: () => api.activity(workspace!.id), enabled: mode !== 'demo' && !!workspace && !!session })
  const fmtL = (a: string) => label(a) ?? shortAddress(a)

  const items = useMemo(() => {
    const chain = d.events
      .filter((e) => e.name !== 'MilestonesDefined' && e.name !== 'SplitPayment')
      .map((e) => ({ key: `${e.txHash}-${e.logIndex}-${e.blockNumber}`, kind: e.contract as Kind, at: e.timestamp, text: describeEvent(e, (u) => formatUsdc(u), fmtL), txHash: e.txHash, block: e.blockNumber, source: 'chain' as const, name: e.name }))
    const app = (appQ.data?.activity ?? []).map((a) => ({ key: a.id, kind: 'workspace' as Kind, at: Math.floor(new Date(a.at).getTime() / 1000), text: `${fmtL(a.actor)} ${a.detail}`, txHash: null, block: null, source: 'app' as const, name: a.action }))
    return [...chain, ...app].sort((a, b) => b.at - a.at)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.events, appQ.data, label])
  const shown = items.filter((i) => kind === 'all' || i.kind === kind)

  const exportCsv = () => downloadCsv(`flowledger-activity-${new Date().toISOString().slice(0, 10)}.csv`, shown.map((i) => ({ timestamp_utc: new Date(i.at * 1000).toISOString(), source: i.source, type: i.name, summary: i.text, block: i.block ?? '', tx_hash: i.txHash ?? '' })))

  return (
    <>
      <PageHeader title="Activity" subtitle="Confirmed contract events (on-chain) and workspace changes (app layer), newest first." actions={<><OriginBadge /><Button onClick={exportCsv} disabled={!shown.length}>Export CSV</Button></>} />
      <div className="mb-4">
        <Segmented label="Filter activity" value={kind} onChange={setKind} options={[
          { id: 'all', label: 'All', count: items.length },
          { id: 'escrow', label: 'Escrow', count: items.filter((i) => i.kind === 'escrow').length },
          { id: 'splitter', label: 'Splits', count: items.filter((i) => i.kind === 'splitter').length },
          { id: 'schedule', label: 'Scheduled', count: items.filter((i) => i.kind === 'schedule').length },
          { id: 'workspace', label: 'Workspace', count: items.filter((i) => i.kind === 'workspace').length },
        ]} />
      </div>
      <Card>
        {shown.length === 0 ? <Empty icon={<ActivityIcon className="size-5" />} title="No activity">{kind === 'workspace' && mode !== 'demo' && !session ? 'Sign in to the workspace to see workspace changes.' : 'Events appear here once confirmed.'}</Empty> : (
          <ul className="divide-y divide-ink-50">
            {shown.map((i) => (
              <li key={i.key} className="flex flex-wrap items-start gap-3 px-5 py-3">
                <Badge tone={i.source === 'app' ? 'gray' : i.kind === 'escrow' ? 'blue' : i.kind === 'splitter' ? 'violet' : 'teal'}>{i.source === 'app' ? 'Workspace' : i.kind === 'splitter' ? 'Split' : i.kind === 'schedule' ? 'Scheduled' : 'Escrow'}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink-800">{i.text}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-400">
                    <span title={fmtExact(i.at)}>{fmtDateTime(i.at)}</span>
                    {i.block !== null && d.origin === 'chain' && <span>block {i.block}</span>}
                    {i.source === 'chain' && <TxLink hash={i.txHash} chainId={d.chainId} />}
                    {i.source === 'app' && <span>off-chain record</span>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  )
}
