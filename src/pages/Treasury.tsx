import { useQuery } from '@tanstack/react-query'
import { Download, Pencil, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { erc20Abi } from 'viem'
import { AmountError, formatUsdc, parseUsdc } from '../shared/amounts'
import type { Dataset } from '../shared/domain'
import { buildFlows, inScope, makeScope, monthlyCashflow, type FlowType } from '../shared/metrics'
import { can, type Budget } from '../shared/workspace'
import { api } from '../lib/api'
import { useApp, useLabeler } from '../lib/app'
import { downloadCsv } from '../lib/csv'
import { fmtDate, fmtDateTime, shortAddress } from '../lib/format'
import { CashflowChart } from '../components/charts'
import { AmountInput } from '../components/forms'
import { AddressChip, Amount, Badge, Button, Card, CardHeader, Empty, Field, Modal, Notice, OriginBadge, PageHeader, TxLink } from '../components/ui'
import { Segmented, useRole, WithData } from './common'

const flowLabels: Record<FlowType, string> = {
  'escrow-release': 'Milestone release',
  'settlement-payee': 'Settlement payout',
  'settlement-refund': 'Settlement refund',
  'reclaim-refund': 'Reclaim refund',
  'split-payment': 'Split payment',
  'schedule-release': 'Scheduled payment',
  'schedule-refund': 'Schedule cancelled',
  'escrow-deposit': 'Escrow deposit',
  'schedule-deposit': 'Schedule deposit',
}

export function Treasury() {
  return <WithData>{(d) => <Inner d={d} />}</WithData>
}

function Inner({ d }: { d: Dataset }) {
  const { workspace, scopeAddresses, deployment, publicClient, mode, setWorkspaceData } = useApp()
  const role = useRole()
  const label = useLabeler()
  const scope = useMemo(() => makeScope(scopeAddresses), [scopeAddresses])
  const flows = useMemo(() => buildFlows(d), [d])
  const cash = useMemo(() => monthlyCashflow(d, scope, 6), [d, scope])
  const [typeFilter, setTypeFilter] = useState<'all' | 'payments' | 'custody' | 'refunds'>('all')
  const [editing, setEditing] = useState<Partial<Budget> | null>(null)

  const balancesQ = useQuery({
    queryKey: ['balances', 'treasury', deployment?.chainId, scopeAddresses.join(',')],
    enabled: mode !== 'demo' && !!deployment && !!publicClient && scopeAddresses.length > 0,
    queryFn: async () => Promise.all(scopeAddresses.map(async (a) => ({ address: a, usdc: await publicClient!.readContract({ address: deployment!.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [a] }) }))),
  })
  const demoBalances = useMemo(() => {
    if (mode !== 'demo') return null
    const m = new Map<string, bigint>()
    for (const t of d.transfers) {
      if (inScope(scope, t.to)) m.set(t.to.toLowerCase(), (m.get(t.to.toLowerCase()) ?? 0n) + t.amount)
      if (inScope(scope, t.from)) m.set(t.from.toLowerCase(), (m.get(t.from.toLowerCase()) ?? 0n) - t.amount)
    }
    return scopeAddresses.map((a) => ({ address: a, usdc: m.get(a.toLowerCase()) ?? 0n }))
  }, [mode, d.transfers, scope, scopeAddresses])
  const balances = demoBalances ?? balancesQ.data ?? []
  const totalBal = balances.reduce((a, b) => a + b.usdc, 0n)

  const scoped = flows.filter((f) => inScope(scope, f.from) || (typeof f.to === 'string' && f.to.startsWith('0x') && inScope(scope, f.to)))
  const shown = scoped.filter((f) =>
    typeFilter === 'payments' ? ['escrow-release', 'settlement-payee', 'split-payment', 'schedule-release'].includes(f.type) : typeFilter === 'custody' ? ['escrow-deposit', 'schedule-deposit'].includes(f.type) : typeFilter === 'refunds' ? f.type.endsWith('refund') : true,
  )

  const contracts = new Set(d.coverage.contracts.map((c) => c.toLowerCase()))
  const budgetUsage = (b: Budget): bigint => {
    if (b.projectId) {
      const pid = BigInt(b.projectId)
      const splitUse = d.splits.filter((s) => s.projectId === pid && inScope(scope, s.payer)).reduce((a, s) => a + s.amount, 0n)
      const schedUse = d.payments.filter((p) => p.projectId === pid && p.status !== 'Cancelled' && inScope(scope, p.payer)).reduce((a, p) => a + p.amount, 0n)
      return splitUse + schedUse
    }
    return d.transfers.filter((t) => inScope(scope, t.from) && !inScope(scope, t.to) && !contracts.has(t.to.toLowerCase())).reduce((a, t) => a + t.amount, 0n)
  }

  const exportFlows = () => downloadCsv(`flowledger-flows-${new Date().toISOString().slice(0, 10)}.csv`, scoped.map((f) => ({
    timestamp_utc: new Date(f.timestamp * 1000).toISOString(), type: f.type, from: f.from, from_label: label(f.from) ?? '', to: typeof f.to === 'string' && f.to.startsWith('0x') ? f.to : `${f.to} contract`, to_label: typeof f.to === 'string' && f.to.startsWith('0x') ? (label(f.to) ?? '') : '', amount_usdc: formatUsdc(f.amount, { symbol: false }).replace(/,/g, ''), project_id: f.projectId?.toString() ?? '', reference: f.ref, tx_hash: f.txHash ?? '', chain_id: d.chainId ?? 'demo', source: d.coverage.source,
  })))
  const exportTransfers = () => downloadCsv(`flowledger-transfers-${new Date().toISOString().slice(0, 10)}.csv`, d.transfers.map((t) => ({
    timestamp_utc: new Date(t.timestamp * 1000).toISOString(), block: t.blockNumber, from: t.from, from_label: label(t.from) ?? '', to: t.to, to_label: label(t.to) ?? '', direction: inScope(scope, t.to) && !inScope(scope, t.from) ? 'in' : inScope(scope, t.from) && !inScope(scope, t.to) ? 'out' : 'internal', amount_usdc: formatUsdc(t.amount, { symbol: false }).replace(/,/g, ''), tx_hash: t.txHash ?? '', log_index: t.logIndex, chain_id: d.chainId ?? 'demo',
  })))

  const cov = d.coverage
  return (
    <>
      <PageHeader title="Treasury" subtitle="Balances, cash flow and budgets for workspace addresses. Budgets are app-layer planning data — contracts do not enforce them." actions={<><OriginBadge /><Button icon={<Download className="size-4" />} onClick={exportFlows}>Flows CSV</Button><Button icon={<Download className="size-4" />} onClick={exportTransfers}>Transfers CSV</Button></>} />

      <Card className="mb-6">
        <CardHeader title="Data coverage" subtitle="What these numbers include. This is not a full-chain ledger." />
        <div className="grid gap-4 p-5 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div><div className="text-ink-400">Source</div><div className="mt-1 font-medium text-ink-800">{{ 'demo-fixture': 'Demo fixture (browser)', indexer: 'FlowLedger indexer', 'direct-rpc': 'Direct RPC (browser)' }[cov.source]}</div><div className="mt-0.5 text-ink-500">{cov.note}</div></div>
          <div><div className="text-ink-400">Network / blocks</div><div className="num mt-1 font-medium text-ink-800">{cov.chainId ? `chain ${cov.chainId}` : 'none (demo)'}{cov.fromBlock !== null && ` · blocks ${cov.fromBlock}–${cov.toBlock}`}</div>{cov.headBlock !== null && cov.toBlock !== null && <div className="mt-0.5 text-ink-500">head {cov.headBlock}{cov.headBlock - cov.toBlock > 0 ? ` (${cov.headBlock - cov.toBlock} behind)` : ' (up to date)'}{cov.indexedThrough !== null && cov.indexedThrough < cov.toBlock ? ` · indexer through ${cov.indexedThrough}, rest from RPC` : ''}</div>}</div>
          <div><div className="text-ink-400">Time range</div><div className="mt-1 font-medium text-ink-800">{cov.fromTime ? fmtDate(cov.fromTime) : '—'} → {cov.toTime ? fmtDateTime(cov.toTime) : '—'}</div></div>
          <div><div className="text-ink-400">Tracked</div><div className="mt-1 font-medium text-ink-800">{cov.contracts.length} contracts · {scopeAddresses.length} addresses in scope</div><div className="mt-0.5 text-ink-500">USDC ERC-20 Transfer logs only, for the {cov.trackedAddresses.length} addresses the history source tracks{d.chainId === 5042 || d.chainId === 5042002 ? '; native USDC sends (system emitter logs) are not indexed' : ''}.</div></div>
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title="Balances" subtitle={mode === 'demo' ? 'Derived from demo transfers' : 'Live ERC-20 balanceOf'} />
          {balances.length === 0 ? <Empty title={scopeAddresses.length ? 'Loading…' : 'No addresses in scope'}>Add workspace members or connect a wallet.</Empty> : (
            <table className="table-base">
              <tbody>
                {balances.map((b) => <tr key={b.address}><td><AddressChip address={b.address} /></td><td className="text-right"><Amount value={b.usdc} /></td></tr>)}
                <tr className="font-semibold"><td>Total</td><td className="text-right"><Amount value={totalBal} /></td></tr>
              </tbody>
            </table>
          )}
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Monthly cash flow" subtitle="Token transfers in/out of scope addresses; internal transfers between them excluded" />
          <div className="px-3 pt-4"><CashflowChart data={cash} /></div>
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead><tr><th>Month</th><th className="text-right">Inflow</th><th className="text-right">Outflow</th><th className="text-right">Net</th></tr></thead>
              <tbody>{cash.map((m) => <tr key={m.month}><td className="num">{m.month}</td><td className="text-right"><Amount value={m.inflow} /></td><td className="text-right"><Amount value={m.outflow} /></td><td className={m.net < 0n ? 'text-right text-rose-700' : 'text-right'}><Amount value={m.net} sign /></td></tr>)}</tbody>
            </table>
          </div>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Budgets" subtitle="Project budget usage = split payments + non-cancelled scheduled payments from workspace addresses tagged with the project. Category budgets = outgoing wallet transfers to non-workspace, non-contract addresses." actions={workspace && can(role, 'budgets.edit') ? <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setEditing({ alertPercent: 80 })}>Add budget</Button> : undefined} />
        {!workspace?.budgets.length ? <Empty title="No budgets">{can(role, 'budgets.edit') ? 'Add a budget to track spend against a plan.' : 'Managers and owners can add budgets.'}</Empty> : (
          <div className="grid gap-4 p-5 md:grid-cols-2 xl:grid-cols-3">
            {workspace.budgets.map((b) => {
              const used = budgetUsage(b)
              const cap = BigInt(b.amount)
              const pct = cap > 0n ? Number((used * 1000n) / cap) / 10 : 0
              const project = b.projectId ? d.projects.find((p) => p.id.toString() === b.projectId) : null
              return (
                <div key={b.id} className="rounded-lg border border-ink-100 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><div className="truncate font-medium text-ink-800">{b.category}</div><div className="text-xs text-ink-400">{project ? `Project #${b.projectId}` : 'Category'}{b.note ? ` · ${b.note}` : ''}</div></div>
                    <div className="flex items-center gap-1">{pct >= 100 ? <Badge tone="red">Over budget</Badge> : pct >= b.alertPercent ? <Badge tone="amber">≥ {b.alertPercent}%</Badge> : <Badge tone="green">On track</Badge>}{can(role, 'budgets.edit') && <button className="rounded p-1 text-ink-300 hover:bg-ink-100" aria-label={`Edit ${b.category}`} onClick={() => setEditing(b)}><Pencil className="size-3.5" /></button>}</div>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-ink-100"><div className={pct >= 100 ? 'h-full bg-rose-500' : pct >= b.alertPercent ? 'h-full bg-amber-500' : 'h-full bg-accent-600'} style={{ width: `${Math.min(100, pct)}%` }} /></div>
                  <div className="num mt-2 flex justify-between text-xs text-ink-500"><span>{formatUsdc(used)} used</span><span>{pct.toFixed(1)}% of {formatUsdc(cap)}</span></div>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      <Card className="mt-6">
        <CardHeader title="Classified flows" subtitle="Every row traces to a contract event and transaction" actions={<Segmented label="Flow type" value={typeFilter} onChange={setTypeFilter} options={[{ id: 'all', label: 'All' }, { id: 'payments', label: 'Payments' }, { id: 'custody', label: 'Custody' }, { id: 'refunds', label: 'Refunds' }]} />} />
        {shown.length === 0 ? <Empty title="No flows" /> : (
          <div className="overflow-x-auto">
            <table className="table-base min-w-[860px]">
              <thead><tr><th>Date</th><th>Type</th><th>Reference</th><th>From</th><th>To</th><th className="text-right">Amount</th><th>Tx</th></tr></thead>
              <tbody>
                {shown.slice(0, 100).map((f, i) => (
                  <tr key={i}>
                    <td className="text-xs whitespace-nowrap text-ink-500">{fmtDate(f.timestamp)}</td>
                    <td><Badge tone={f.type.endsWith('deposit') ? 'blue' : f.type.endsWith('refund') ? 'amber' : 'teal'}>{flowLabels[f.type]}</Badge></td>
                    <td className="text-xs text-ink-700">{f.ref}</td>
                    <td className="text-xs">{label(f.from) ?? shortAddress(f.from)}</td>
                    <td className="text-xs">{typeof f.to === 'string' && f.to.startsWith('0x') ? (label(f.to) ?? shortAddress(f.to)) : <span className="text-ink-400">{f.to} contract</span>}</td>
                    <td className="text-right"><Amount value={f.amount} /></td>
                    <td><TxLink hash={f.txHash} chainId={d.chainId} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && workspace && <BudgetModal budget={editing} d={d} onClose={() => setEditing(null)} onSaved={(ws) => { setWorkspaceData(ws); setEditing(null) }} wsId={workspace.id} />}
    </>
  )
}

function BudgetModal({ budget, d, wsId, onClose, onSaved }: { budget: Partial<Budget>; d: Dataset; wsId: string; onClose: () => void; onSaved: (ws: NonNullable<ReturnType<typeof useApp>['workspace']>) => void }) {
  const [category, setCategory] = useState(budget.category ?? '')
  const [projectId, setProjectId] = useState(budget.projectId ?? '')
  const [amount, setAmount] = useState(budget.amount ? formatUsdc(BigInt(budget.amount), { symbol: false }).replace(/,/g, '') : '')
  const [alert, setAlert] = useState(String(budget.alertPercent ?? 80))
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setErr(null)
    let units: bigint
    try {
      units = parseUsdc(amount)
    } catch (e) {
      setErr(e instanceof AmountError ? e.message : 'Invalid amount')
      return
    }
    if (!category.trim()) return setErr('Name is required')
    setBusy(true)
    try {
      const { workspace } = await api.upsertBudget(wsId, { id: budget.id, category: category.trim(), projectId: projectId || null, amount: units.toString(), alertPercent: Math.min(100, Math.max(1, Number(alert) || 80)) })
      onSaved(workspace)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!budget.id) return
    setBusy(true)
    try {
      onSaved((await api.removeBudget(wsId, budget.id)).workspace)
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={budget.id ? 'Edit budget' : 'Add budget'} description="Planning data only. It does not limit what any wallet or contract can spend."
      footer={<>{budget.id && <Button variant="danger" onClick={remove} disabled={busy}>Delete</Button>}<Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} loading={busy}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="Name" htmlFor="bname"><input id="bname" className="input" value={category} onChange={(e) => setCategory(e.target.value)} /></Field>
        <Field label="Project (optional)" htmlFor="bproj"><select id="bproj" className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}><option value="">— Category budget —</option>{d.projects.map((p) => <option key={p.id.toString()} value={p.id.toString()}>{p.name ?? `Project #${p.id}`}</option>)}</select></Field>
        <Field label="Budget amount" htmlFor="bamt"><AmountInput id="bamt" value={amount} onChange={setAmount} /></Field>
        <Field label="Alert at (% used)" htmlFor="balert"><input id="balert" className="input num" value={alert} onChange={(e) => setAlert(e.target.value.replace(/\D/g, ''))} /></Field>
        {err && <Notice tone="error">{err}</Notice>}
      </div>
    </Modal>
  )
}

