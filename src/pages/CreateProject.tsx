import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { parseEventLogs, type Hex } from 'viem'
import { useConnection } from 'wagmi'
import { flowEscrowAbi } from '../shared/abis.generated'
import { AmountError, formatUsdc, parseUsdc, sum } from '../shared/amounts'
import { ESCROW_RULES } from '../shared/domain'
import { hashJson, type ProjectMetadata } from '../shared/hash'
import { api } from '../lib/api'
import { useApp } from '../lib/app'
import { fmtExact, fromDateTimeLocal, toDateTimeLocal } from '../lib/format'
import { ActionDialog } from '../components/ActionDialog'
import { AddressInput, AmountInput, normalizeAddress, validateAddress } from '../components/forms'
import { AddressChip, Amount, Button, Card, CardHeader, Field, Notice, PageHeader, SummaryRow } from '../components/ui'
import { useActionGate } from '../components/wallet'

interface Row {
  title: string
  amount: string
  due: string
}

export function CreateProject() {
  const { dataset, deployment, publicClient, workspace, apiOnline } = useApp()
  const { address } = useConnection()
  const gate = useActionGate()
  const nav = useNavigate()
  const now = dataset?.now ?? Math.floor(Date.now() / 1000)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [payee, setPayee] = useState('')
  const [reviewDays, setReviewDays] = useState('5')
  const [rows, setRows] = useState<Row[]>(() => [
    { title: 'Discovery & strategy', amount: '', due: toDateTimeLocal(now + 14 * 86_400) },
    { title: 'Design delivery', amount: '', due: toDateTimeLocal(now + 35 * 86_400) },
    { title: 'Handoff', amount: '', due: toDateTimeLocal(now + 56 * 86_400) },
  ])
  const [touched, setTouched] = useState(false)
  // Default due dates are relative to chain time; re-derive them once chain time is known unless edited.
  const duesEdited = useRef(false)
  const chainNow = dataset?.now
  useEffect(() => {
    if (!chainNow || duesEdited.current) return
    setRows((rs) => rs.map((r, i) => ({ ...r, due: toDateTimeLocal(chainNow + (14 + 21 * i) * 86_400) })))
  }, [chainNow])
  const [open, setOpen] = useState(false)
  const [meta, setMeta] = useState<{ hash: Hex; stored: boolean; error?: string } | null>(null)
  const [preparing, setPreparing] = useState(false)

  const errors = useMemo(() => {
    const e: Record<string, string | null> = {}
    e.name = !name.trim() ? 'Name is required' : name.length > 80 ? 'Keep it under 80 characters' : null
    e.payee = validateAddress(payee, { notSelf: address, label: 'Payee' })
    const rd = Number(reviewDays)
    e.review = !Number.isInteger(rd) || rd * 86_400 < ESCROW_RULES.minReviewSeconds || rd * 86_400 > ESCROW_RULES.maxReviewSeconds ? 'Whole days between 1 and 30' : null
    rows.forEach((r, i) => {
      e[`t${i}`] = r.title.trim() ? null : 'Title required'
      try {
        parseUsdc(r.amount)
        e[`a${i}`] = null
      } catch (err) {
        e[`a${i}`] = err instanceof AmountError ? err.message : 'Invalid amount'
      }
      const ts = fromDateTimeLocal(r.due)
      e[`d${i}`] = !ts ? 'Pick a date' : ts <= now + 3600 ? 'Must be at least 1 hour in the future (chain time)' : null
    })
    return e
  }, [name, payee, address, reviewDays, rows, now])
  const valid = Object.values(errors).every((v) => !v) && rows.length > 0 && rows.length <= ESCROW_RULES.maxMilestones
  const amounts = rows.map((r) => {
    try {
      return parseUsdc(r.amount)
    } catch {
      return 0n
    }
  })
  const total = sum(amounts)
  const dues = rows.map((r) => fromDateTimeLocal(r.due) ?? 0)
  const outOfOrder = dues.some((d, i) => i > 0 && d < dues[i - 1])
  const err = (k: string) => (touched ? errors[k] : null)

  const metadata: ProjectMetadata = {
    kind: 'flowledger.project/v1',
    name: name.trim(),
    description: description.trim(),
    milestones: rows.map((r) => ({ title: r.title.trim() })),
    workspaceId: workspace?.id,
  }

  const review = async () => {
    setTouched(true)
    if (!valid) return
    setPreparing(true)
    const hash = hashJson(metadata)
    try {
      await api.putBlob(metadata)
      setMeta({ hash, stored: true })
    } catch (e) {
      setMeta({ hash, stored: false, error: (e as Error).message })
    }
    setPreparing(false)
    setOpen(true)
  }

  return (
    <>
      <PageHeader title="New project" subtitle="Define the payee and milestones. You become the payer. After creation the payee and amounts cannot change; you fund escrow next." back={<Link to="/projects" className="inline-flex items-center gap-1 text-xs text-ink-500 hover:text-ink-800"><ArrowLeft className="size-3.5" />Projects</Link>} />
      {!gate.ok && <div className="mb-4"><Notice tone="warn" title="Read-only">{gate.reason} You can still fill in the form to preview it.</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="Project" subtitle="Name and description are stored off-chain; only their hash goes on-chain." />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label="Project name" htmlFor="pname" error={err('name')}><input id="pname" className="input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Helio Brand System" aria-invalid={!!err('name')} /></Field></div>
              <div className="sm:col-span-2"><Field label="Description" htmlFor="pdesc" hint="Do not include confidential details — anyone with the hash and service access can read it."><textarea id="pdesc" className="input min-h-20" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></Field></div>
              <Field label="Payee (receives milestone payments)" htmlFor="payee" error={err('payee')}><AddressInput id="payee" value={payee} onChange={setPayee} error={err('payee')} /></Field>
              <Field label="Review period (days)" htmlFor="review" error={err('review')} hint="After a delivery, you have this long to approve or request changes. If you do neither, the payee may release the milestone."><input id="review" className="input num" inputMode="numeric" value={reviewDays} onChange={(e) => setReviewDays(e.target.value.replace(/\D/g, ''))} aria-invalid={!!err('review')} /></Field>
            </div>
          </Card>
          <Card>
            <CardHeader title="Milestones" subtitle={`1–${ESCROW_RULES.maxMilestones} milestones. Escrow is applied to milestones in order.`} actions={<Button size="sm" icon={<Plus className="size-3.5" />} disabled={rows.length >= ESCROW_RULES.maxMilestones} onClick={() => setRows([...rows, { title: '', amount: '', due: toDateTimeLocal((dues.at(-1) || now) + 14 * 86_400) }])}>Add</Button>} />
            <div className="divide-y divide-ink-50">
              {rows.map((r, i) => (
                <div key={i} className="grid gap-3 px-5 py-4 sm:grid-cols-[2rem_1fr_10rem_13rem_2rem] sm:items-start">
                  <span className="num pt-2 text-xs font-semibold text-ink-400">M{i + 1}</span>
                  <Field label="Title" htmlFor={`t${i}`} error={err(`t${i}`)}><input id={`t${i}`} className="input" maxLength={120} value={r.title} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} aria-invalid={!!err(`t${i}`)} /></Field>
                  <Field label="Amount" htmlFor={`a${i}`} error={err(`a${i}`)}><AmountInput id={`a${i}`} value={r.amount} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: v } : x)))} error={err(`a${i}`)} /></Field>
                  <Field label="Due (local time)" htmlFor={`d${i}`} error={err(`d${i}`)}><input id={`d${i}`} type="datetime-local" className="input" value={r.due} onChange={(e) => { duesEdited.current = true; setRows(rows.map((x, j) => (j === i ? { ...x, due: e.target.value } : x))) }} aria-invalid={!!err(`d${i}`)} /></Field>
                  <button className="mt-6 rounded-md p-1.5 text-ink-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remove milestone ${i + 1}`}><Trash2 className="size-4" /></button>
                </div>
              ))}
            </div>
            {outOfOrder && <div className="px-5 pb-4"><Notice tone="warn">Due dates are not in order. That is allowed, but escrow covers milestones in list order.</Notice></div>}
          </Card>
        </div>
        <div className="space-y-4">
          <Card className="sticky top-20">
            <CardHeader title="Summary" />
            <dl className="divide-y divide-ink-50 px-5">
              <SummaryRow label="Milestones">{rows.length}</SummaryRow>
              <SummaryRow label="Total escrow needed"><Amount value={total} /></SummaryRow>
              <SummaryRow label="Review period">{reviewDays || '—'} days</SummaryRow>
              <SummaryRow label="Reclaim rule">Non-delivered milestones: due + {ESCROW_RULES.reclaimGraceSeconds / 86_400} days</SummaryRow>
            </dl>
            <div className="space-y-3 p-5 pt-2">
              <ul className="list-disc space-y-1 pl-4 text-xs text-ink-500">
                <li>Partial funding is allowed; the payee can only submit milestones covered by escrow.</li>
                <li>Once a milestone has been delivered, you cannot reclaim it alone — only approve, request changes, or settle by mutual agreement.</li>
                <li>No third-party arbitration is provided.</li>
              </ul>
              <Button variant="accent" className="w-full" onClick={review} loading={preparing}>Review & create</Button>
            </div>
          </Card>
        </div>
      </div>

      <ActionDialog
        open={open}
        onOpenChange={setOpen}
        title="Create project on-chain"
        description="Confirm every value. Payee and amounts are immutable after this transaction."
        confirmLabel="Create project"
        warning={meta && !meta.stored ? <Notice tone="warn" title="Metadata not stored">{apiOnline ? meta.error : 'Workspace service offline.'} The project will be created with the hash only; its name will show as “Project #id” until the same metadata is uploaded.</Notice> : undefined}
        summary={
          <>
            <SummaryRow label="Payer (you)">{address ? <AddressChip address={address} /> : '—'}</SummaryRow>
            <SummaryRow label="Payee">{payee && !errors.payee ? <AddressChip address={payee} /> : '—'}</SummaryRow>
            <SummaryRow label="Name">{name}</SummaryRow>
            {rows.map((r, i) => (
              <SummaryRow key={i} label={`M${i + 1} · ${r.title}`}>
                <Amount value={amounts[i]} />
                <div className="text-xs font-normal text-ink-500">due {dues[i] ? fmtExact(dues[i]) : '—'}</div>
              </SummaryRow>
            ))}
            <SummaryRow label="Total"><Amount value={total} className="text-base" /></SummaryRow>
            <SummaryRow label="Review period">{reviewDays} days</SummaryRow>
            <SummaryRow label="Metadata hash"><span className="font-mono text-xs">{meta?.hash.slice(0, 18)}…</span></SummaryRow>
            <SummaryRow label="Next step">Fund escrow (separate approval + deposit of {formatUsdc(total)})</SummaryRow>
          </>
        }
        steps={() =>
          deployment && meta
            ? [{
                label: 'Create project',
                call: {
                  address: deployment.contracts.FlowEscrow,
                  abi: flowEscrowAbi,
                  functionName: 'createProject',
                  args: [normalizeAddress(payee), meta.hash, amounts, dues.map((d) => BigInt(d)), BigInt(Number(reviewDays) * 86_400)],
                },
              }]
            : null
        }
        onSuccess={async ([hash]) => {
          if (!publicClient) return
          const receipt = await publicClient.getTransactionReceipt({ hash })
          const [log] = parseEventLogs({ abi: flowEscrowAbi, eventName: 'ProjectCreated', logs: receipt.logs })
          if (log) nav(`/projects/${log.args.projectId}?fund=1`)
        }}
      />
    </>
  )
}
