import { Briefcase, Plus, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { formatUsdc } from '../shared/amounts'
import { escrowHeld, milestoneView, projectProgress } from '../shared/domain'
import { inScope, makeScope } from '../shared/metrics'
import { useApp } from '../lib/app'
import { fmtDate } from '../lib/format'
import { EscrowBar } from '../components/charts'
import { AddressChip, Amount, Badge, Button, Card, Empty, OriginBadge, PageHeader, StatusBadge } from '../components/ui'
import { Segmented, WithData } from './common'

type Filter = 'all' | 'paying' | 'receiving' | 'open' | 'closed'

export function Projects() {
  const { scopeAddresses } = useApp()
  const nav = useNavigate()
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const scope = useMemo(() => makeScope(scopeAddresses), [scopeAddresses])

  return (
    <WithData>
      {(d) => {
        const counts = {
          all: d.projects.length,
          paying: d.projects.filter((p) => inScope(scope, p.payer)).length,
          receiving: d.projects.filter((p) => inScope(scope, p.payee)).length,
          open: d.projects.filter((p) => p.status === 'Draft' || p.status === 'Active').length,
          closed: d.projects.filter((p) => !['Draft', 'Active'].includes(p.status)).length,
        }
        const list = d.projects
          .filter((p) =>
            filter === 'paying' ? inScope(scope, p.payer) : filter === 'receiving' ? inScope(scope, p.payee) : filter === 'open' ? ['Draft', 'Active'].includes(p.status) : filter === 'closed' ? !['Draft', 'Active'].includes(p.status) : true,
          )
          .filter((p) => !q || `${p.name ?? ''} ${p.id} ${p.payer} ${p.payee}`.toLowerCase().includes(q.toLowerCase()))
          .sort((a, b) => Number(b.id - a.id))
        return (
          <>
            <PageHeader
              title="Projects"
              subtitle="Milestone escrows held by the FlowEscrow contract. All projects on this deployment are listed; filters use your scope addresses."
              actions={
                <>
                  <OriginBadge />
                  <Link to="/projects/new"><Button variant="primary" icon={<Plus className="size-4" />}>New project</Button></Link>
                </>
              }
            />
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <Segmented label="Filter projects" value={filter} onChange={setFilter} options={[
                { id: 'all', label: 'All', count: counts.all },
                { id: 'paying', label: 'I pay', count: counts.paying },
                { id: 'receiving', label: 'I receive', count: counts.receiving },
                { id: 'open', label: 'Open', count: counts.open },
                { id: 'closed', label: 'Closed', count: counts.closed },
              ]} />
              <label className="relative ml-auto w-full sm:w-64">
                <span className="sr-only">Search projects</span>
                <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-ink-300" />
                <input className="input pl-9" placeholder="Search name, id or address" value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
            </div>
            <Card className="overflow-hidden">
              {list.length === 0 ? (
                <Empty icon={<Briefcase className="size-5" />} title={d.projects.length ? 'No projects match' : 'No projects yet'} action={<Link to="/projects/new"><Button variant="primary" size="sm">Create the first project</Button></Link>}>
                  A project defines the payee, milestones and amounts. The client funds escrow afterwards.
                </Empty>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table-base min-w-[880px]">
                    <thead>
                      <tr>
                        <th>Project</th>
                        <th>Payer → Payee</th>
                        <th>Status</th>
                        <th>Milestones</th>
                        <th className="w-48">Escrow</th>
                        <th className="text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((p) => {
                        const prog = projectProgress(p)
                        const next = p.milestones.find((m) => m.status === 'Pending' || m.status === 'Submitted')
                        const role = inScope(scope, p.payer) ? 'payer' : inScope(scope, p.payee) ? 'payee' : null
                        return (
                          <tr key={p.id.toString()} className="cursor-pointer" onClick={() => nav(`/projects/${p.id}`)}>
                            <td>
                              <Link to={`/projects/${p.id}`} className="font-medium text-ink-900 hover:text-accent-700" onClick={(e) => e.stopPropagation()}>{p.name ?? `Project #${p.id}`}</Link>
                              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-400">#{p.id.toString()} · created {fmtDate(p.createdAt)} {role && <Badge tone="gray">you are {role}</Badge>}</div>
                            </td>
                            <td className="text-xs">
                              <div><AddressChip address={p.payer} /></div>
                              <div className="mt-0.5"><AddressChip address={p.payee} /></div>
                            </td>
                            <td><StatusBadge status={p.status} /></td>
                            <td className="text-xs text-ink-600">
                              <div className="num">{prog.released}/{prog.total} released</div>
                              {next && <div className="mt-1"><StatusBadge status={milestoneView(p, next, d.now)} /></div>}
                            </td>
                            <td>
                              <EscrowBar total={p.total} released={p.released} held={escrowHeld(p)} />
                              <div className="num mt-1 text-[11px] text-ink-400">held {formatUsdc(escrowHeld(p))}</div>
                            </td>
                            <td className="text-right"><Amount value={p.total} className="font-medium" /></td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </>
        )
      }}
    </WithData>
  )
}
