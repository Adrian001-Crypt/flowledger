import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { erc20Abi, type Address, type Hex } from 'viem'
import { useConnection } from 'wagmi'
import { flowSplitterAbi } from '../shared/abis.generated'
import { AmountError, bpsToPercent, formatUsdc, parsePercentToBps, parseUsdc, previewSplit, TOTAL_BPS } from '../shared/amounts'
import { hashJson, type MemoMetadata } from '../shared/hash'
import { can } from '../shared/workspace'
import { api } from '../lib/api'
import { useApp, useLabeler } from '../lib/app'
import { ActionDialog } from '../components/ActionDialog'
import { AddressInput, AmountInput, normalizeAddress, validateAddress } from '../components/forms'
import { AddressChip, Amount, Badge, Button, Card, CardHeader, Field, Notice, PageHeader, SummaryRow } from '../components/ui'
import { useActionGate, useBalances } from '../components/wallet'
import { useRole } from './common'

interface Row {
  address: string
  label: string
  percent: string
}

export function CreateSplit() {
  const { workspace, deployment, publicClient, dataset, setWorkspaceData } = useApp()
  const { address } = useConnection()
  const label = useLabeler()
  const gate = useActionGate()
  const role = useRole()
  const balances = useBalances()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const tpl = workspace?.splitTemplates.find((t) => t.id === params.get('template'))
  const projectId = params.get('project')
  const project = dataset?.projects.find((p) => p.id.toString() === projectId)
  const [rows, setRows] = useState<Row[]>(() =>
    (tpl ?? workspace?.splitTemplates[0])?.recipients.map((r) => ({ address: r.address, label: r.label, percent: (r.bps / 100).toString() })) ?? [{ address: '', label: '', percent: '50' }, { address: '', label: '', percent: '50' }],
  )
  const [amountStr, setAmountStr] = useState(() => (params.get('amount') ? formatUsdc(BigInt(params.get('amount')!), { symbol: false }).replace(/,/g, '') : ''))
  const [title, setTitle] = useState(project ? `${project.name ?? `Project #${project.id}`} · income split` : '')
  const [touched, setTouched] = useState(false)
  const [open, setOpen] = useState(false)
  const [memo, setMemo] = useState<{ hash: Hex; stored: boolean } | null>(null)
  const [tplName, setTplName] = useState('')
  const [tplMsg, setTplMsg] = useState<string | null>(null)

  const analysis = useMemo(() => {
    const errs: Record<string, string | null> = {}
    const bps: number[] = []
    const seen = new Map<string, number>()
    rows.forEach((r, i) => {
      errs[`a${i}`] = validateAddress(r.address, { label: 'Recipient' })
      const key = r.address.trim().toLowerCase()
      if (!errs[`a${i}`] && seen.has(key)) errs[`a${i}`] = `Duplicate of recipient ${seen.get(key)! + 1}. Merge them into one row.`
      seen.set(key, i)
      try {
        const b = parsePercentToBps(r.percent)
        bps.push(b)
        errs[`p${i}`] = null
      } catch (e) {
        bps.push(0)
        errs[`p${i}`] = e instanceof AmountError ? e.message : 'Invalid'
      }
    })
    const bpsSum = bps.reduce((a, b) => a + b, 0)
    let amount: bigint | null = null
    let amountErr: string | null = null
    try {
      amount = parseUsdc(amountStr)
      if (balances.data && amount > balances.data.spendable) amountErr = `Insufficient balance: at most ${formatUsdc(balances.data.spendable)} can be sent${balances.data.gasFromUsdc ? ' (a little USDC is kept back for gas)' : ''}`
    } catch (e) {
      amountErr = e instanceof AmountError ? e.message : 'Invalid amount'
    }
    let shares: bigint[] | null = null
    let shareErr: string | null = null
    if (amount !== null && bpsSum === TOTAL_BPS && bps.every((b) => b > 0)) {
      try {
        shares = previewSplit(amount, bps)
      } catch (e) {
        shareErr = (e as Error).message
      }
    }
    const remainder = shares && amount ? shares[0] - (amount * BigInt(bps[0])) / 10_000n : 0n
    return { errs, bps, bpsSum, amount, amountErr, shares, shareErr, remainder }
  }, [rows, amountStr, balances.data])

  const valid = Object.values(analysis.errs).every((e) => !e) && analysis.bpsSum === TOTAL_BPS && !analysis.amountErr && analysis.shares && rows.length >= 1 && rows.length <= 25
  const err = (k: string) => (touched ? analysis.errs[k] : null)

  const review = async () => {
    setTouched(true)
    if (!valid) return
    const content: MemoMetadata = { kind: 'flowledger.memo/v1', title: title.trim() || 'Revenue split', projectId: project?.id.toString(), category: 'split' }
    const hash = hashJson(content)
    let stored = false
    try {
      await api.putBlob(content)
      stored = true
    } catch {
      /* memo optional */
    }
    setMemo({ hash, stored })
    setOpen(true)
  }

  const saveTemplate = async () => {
    if (!workspace || !tplName.trim()) return
    setTplMsg(null)
    try {
      const { workspace: ws } = await api.upsertTemplate(workspace.id, { name: tplName.trim(), recipients: rows.map((r, i) => ({ address: normalizeAddress(r.address), label: r.label || label(r.address) || '', bps: analysis.bps[i] })) })
      setWorkspaceData(ws)
      setTplMsg('Template saved to the workspace.')
    } catch (e) {
      setTplMsg(`Could not save: ${(e as Error).message}`)
    }
  }

  return (
    <>
      <PageHeader title="New split" subtitle="Distribute USDC from your wallet to several recipients in one transaction. FlowSplitter never holds funds." back={<Link to="/splits" className="inline-flex items-center gap-1 text-xs text-ink-500 hover:text-ink-800"><ArrowLeft className="size-3.5" />Split payments</Link>} />
      {!gate.ok && <div className="mb-4"><Notice tone="warn" title="Read-only">{gate.reason} The preview below still works.</Notice></div>}
      {project && <div className="mb-4"><Notice tone="info" title={`Linked to ${project.name ?? `Project #${project.id}`}`}>Pre-filled with the {formatUsdc(project.released)} released so far. The split pays from your wallet balance, not from escrow.</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="Recipients" subtitle="Shares must total exactly 100%. Up to 25 recipients, no duplicates, no zero address." actions={
              <div className="flex items-center gap-2">
                {workspace && workspace.splitTemplates.length > 0 && (
                  <select className="input h-8 w-44 py-0 text-xs" aria-label="Load template" value="" onChange={(e) => { const t = workspace.splitTemplates.find((x) => x.id === e.target.value); if (t) setRows(t.recipients.map((r) => ({ address: r.address, label: r.label, percent: (r.bps / 100).toString() }))) }}>
                    <option value="">Load template…</option>
                    {workspace.splitTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                )}
                <Button size="sm" icon={<Plus className="size-3.5" />} disabled={rows.length >= 25} onClick={() => setRows([...rows, { address: '', label: '', percent: '' }])}>Add</Button>
              </div>
            } />
            <div className="divide-y divide-ink-50">
              {rows.map((r, i) => (
                <div key={i} className="grid gap-3 px-5 py-3 sm:grid-cols-[1fr_8rem_9rem_2rem] sm:items-start">
                  <Field label={`Recipient ${i + 1}${i === 0 ? ' · receives rounding remainder' : ''}`} htmlFor={`ra${i}`} error={err(`a${i}`)}><AddressInput id={`ra${i}`} value={r.address} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, address: v } : x)))} error={err(`a${i}`)} /></Field>
                  <Field label="Share %" htmlFor={`rp${i}`} error={err(`p${i}`)}><input id={`rp${i}`} className="input num" inputMode="decimal" value={r.percent} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, percent: e.target.value.replace(/[^\d.]/g, '') } : x)))} aria-invalid={!!err(`p${i}`)} /></Field>
                  <div><span className="label">Receives</span><div className="pt-2 text-sm">{analysis.shares ? <Amount value={analysis.shares[i]} /> : <span className="text-ink-300">—</span>}</div></div>
                  <button className="mt-6 rounded-md p-1.5 text-ink-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remove recipient ${i + 1}`}><Trash2 className="size-4" /></button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 px-5 py-3 text-sm">
              <span>Total share: <b className={analysis.bpsSum === TOTAL_BPS ? 'text-emerald-700' : 'text-rose-700'}>{bpsToPercent(analysis.bpsSum)}</b> <span className="text-xs text-ink-400">({analysis.bpsSum} / 10,000 bps)</span></span>
              {analysis.bpsSum !== TOTAL_BPS && <span className="text-xs text-rose-700">{analysis.bpsSum > TOTAL_BPS ? 'Over' : 'Under'} by {bpsToPercent(Math.abs(TOTAL_BPS - analysis.bpsSum))}</span>}
            </div>
          </Card>
          {workspace && can(role, 'templates.edit') && (
            <Card className="p-5">
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-48 flex-1"><Field label="Save recipients as a workspace template" htmlFor="tpl"><input id="tpl" className="input" placeholder="e.g. Partner split 50/30/20" value={tplName} onChange={(e) => setTplName(e.target.value)} /></Field></div>
                <Button onClick={saveTemplate} disabled={!tplName.trim() || !Object.values(analysis.errs).every((e) => !e) || analysis.bpsSum !== TOTAL_BPS}>Save template</Button>
              </div>
              {tplMsg && <p className="mt-2 text-xs text-ink-500">{tplMsg}</p>}
              <p className="mt-2 text-xs text-ink-400">Templates are editable app-layer data. They are not locked on-chain.</p>
            </Card>
          )}
        </div>
        <div>
          <Card className="sticky top-20">
            <CardHeader title="Amount & preview" />
            <div className="space-y-4 p-5">
              <Field label="Total to distribute" htmlFor="samt" error={touched ? analysis.amountErr : null} hint={balances.data ? `Wallet balance ${formatUsdc(balances.data.usdc)}` : undefined}><AmountInput id="samt" value={amountStr} onChange={setAmountStr} error={touched ? analysis.amountErr : null} /></Field>
              <Field label="Memo (off-chain)" htmlFor="stitle"><input id="stitle" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Helio M2 · partner split" /></Field>
              {analysis.shareErr && <Notice tone="error">{analysis.shareErr}</Notice>}
              {analysis.shares && analysis.amount && (
                <div className="rounded-lg bg-ink-50 p-3 text-xs">
                  <div className="flex justify-between"><span className="text-ink-500">Sum of shares</span><span className="num font-medium">{formatUsdc(analysis.shares.reduce((a, b) => a + b, 0n))}</span></div>
                  <div className="mt-1 flex justify-between"><span className="text-ink-500">Rounding remainder → recipient 1</span><span className="num">{formatUsdc(analysis.remainder)}</span></div>
                </div>
              )}
              <Button variant="accent" className="w-full" onClick={review}>Review split</Button>
            </div>
          </Card>
        </div>
      </div>

      <ActionDialog open={open} onOpenChange={setOpen} title="Execute split" confirmLabel="Approve & split"
        description="These exact addresses and amounts will be paid. Nothing is stored or editable on-chain afterwards."
        summary={
          <>
            {rows.map((r, i) => (
              <SummaryRow key={i} label={`${bpsToPercent(analysis.bps[i])}${i === 0 && analysis.remainder > 0n ? ' + remainder' : ''}`}>
                <div className="flex flex-col items-end gap-0.5">{r.address && !analysis.errs[`a${i}`] ? <AddressChip address={r.address} /> : '—'}{analysis.shares && <Amount value={analysis.shares[i]} />}</div>
              </SummaryRow>
            ))}
            <SummaryRow label="Total from your wallet">{analysis.amount ? <Amount value={analysis.amount} className="text-base" /> : '—'}</SummaryRow>
            <SummaryRow label="Memo">{title || '—'} {memo && !memo.stored && <Badge tone="amber">not stored</Badge>}</SummaryRow>
          </>
        }
        steps={() => {
          if (!deployment || !analysis.amount || !memo || !address) return null
          const amount = analysis.amount
          return [
            { label: `Approve ${formatUsdc(amount)} for FlowSplitter`, needed: async () => (await publicClient!.readContract({ address: deployment.usdc, abi: erc20Abi, functionName: 'allowance', args: [address, deployment.contracts.FlowSplitter] })) < amount, call: { address: deployment.usdc, abi: erc20Abi, functionName: 'approve', args: [deployment.contracts.FlowSplitter, amount] } },
            { label: `Split ${formatUsdc(amount)} to ${rows.length} recipients`, call: { address: deployment.contracts.FlowSplitter, abi: flowSplitterAbi, functionName: 'split', args: [rows.map((r) => normalizeAddress(r.address)) as Address[], analysis.bps, amount, memo.hash] } },
          ]
        }}
        onSuccess={() => { setTimeout(() => nav('/splits'), 1200) }}
      />
    </>
  )
}
