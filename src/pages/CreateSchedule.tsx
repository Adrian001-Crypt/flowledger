import { ArrowLeft } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { erc20Abi, type Hex } from 'viem'
import { useConnection } from 'wagmi'
import { flowScheduleAbi } from '../shared/abis.generated'
import { AmountError, formatUsdc, parseUsdc } from '../shared/amounts'
import { SCHEDULE_MAX_HORIZON_SECONDS } from '../shared/domain'
import { hashJson, type MemoMetadata } from '../shared/hash'
import { api } from '../lib/api'
import { useApp } from '../lib/app'
import { fmtExact, fromDateTimeLocal, localTimeZone, toDateTimeLocal } from '../lib/format'
import { ActionDialog } from '../components/ActionDialog'
import { AddressInput, AmountInput, normalizeAddress, validateAddress } from '../components/forms'
import { AddressChip, Amount, Badge, Button, Card, CardHeader, Field, Notice, PageHeader, SummaryRow } from '../components/ui'
import { useActionGate, useBalances } from '../components/wallet'

export function CreateSchedule() {
  const { dataset, deployment, publicClient } = useApp()
  const { address } = useConnection()
  const gate = useActionGate()
  const balances = useBalances()
  const nav = useNavigate()
  const now = dataset?.now ?? Math.floor(Date.now() / 1000)
  const [payee, setPayee] = useState('')
  const [amountStr, setAmountStr] = useState('')
  const [when, setWhen] = useState(toDateTimeLocal(now + 7 * 86_400))
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState('')
  const [touched, setTouched] = useState(false)
  const [open, setOpen] = useState(false)
  const [memo, setMemo] = useState<{ hash: Hex; stored: boolean } | null>(null)

  const releaseAt = fromDateTimeLocal(when)
  const v = useMemo(() => {
    const e: Record<string, string | null> = {}
    e.payee = validateAddress(payee, { notSelf: address, label: 'Payee' })
    let amount: bigint | null = null
    try {
      amount = parseUsdc(amountStr)
      e.amount = balances.data && amount > balances.data.spendable ? `Insufficient balance: at most ${formatUsdc(balances.data.spendable)}${balances.data.gasFromUsdc ? ' (a little USDC is kept back for gas)' : ''}` : null
    } catch (err) {
      e.amount = err instanceof AmountError ? err.message : 'Invalid'
    }
    e.when = !releaseAt ? 'Pick a date and time' : releaseAt <= now + 60 ? 'Must be in the future (relative to chain time)' : releaseAt > now + SCHEDULE_MAX_HORIZON_SECONDS ? 'At most 5 years ahead' : null
    e.title = title.trim() ? null : 'Add a short description'
    return { e, amount }
  }, [payee, address, amountStr, balances.data, releaseAt, now, title])
  const valid = Object.values(v.e).every((x) => !x)
  const err = (k: string) => (touched ? v.e[k] : null)

  const review = async () => {
    setTouched(true)
    if (!valid) return
    const content: MemoMetadata = { kind: 'flowledger.memo/v1', title: title.trim(), projectId: projectId || undefined, category: 'scheduled' }
    let stored = false
    try {
      await api.putBlob(content)
      stored = true
    } catch {
      /* optional */
    }
    setMemo({ hash: hashJson(content), stored })
    setOpen(true)
  }

  return (
    <>
      <PageHeader title="Schedule a payment" subtitle="Deposit now; the payee can be paid from the release time onwards." back={<Link to="/schedules" className="inline-flex items-center gap-1 text-xs text-ink-500 hover:text-ink-800"><ArrowLeft className="size-3.5" />Scheduled payments</Link>} />
      {!gate.ok && <div className="mb-4"><Notice tone="warn" title="Read-only">{gate.reason}</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Payment" />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="What is this payment for?" htmlFor="stitle" error={err('title')}><input id="stitle" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Icon set contract · Nov" aria-invalid={!!err('title')} /></Field></div>
            <Field label="Payee" htmlFor="spayee" error={err('payee')}><AddressInput id="spayee" value={payee} onChange={setPayee} error={err('payee')} /></Field>
            <Field label="Amount" htmlFor="samount" error={err('amount')} hint={balances.data ? `Balance ${formatUsdc(balances.data.usdc)}` : undefined}><AmountInput id="samount" value={amountStr} onChange={setAmountStr} error={err('amount')} /></Field>
            <Field label={`Release time (${localTimeZone})`} htmlFor="swhen" error={err('when')} hint={releaseAt ? fmtExact(releaseAt) : undefined}><input id="swhen" type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} aria-invalid={!!err('when')} /></Field>
            <Field label="Link to project (optional, for budgets)" htmlFor="sproj">
              <select id="sproj" className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">None</option>
                {dataset?.projects.map((p) => <option key={p.id.toString()} value={p.id.toString()}>{p.name ?? `Project #${p.id}`}</option>)}
              </select>
            </Field>
          </div>
        </Card>
        <Card>
          <CardHeader title="Rules" />
          <ul className="list-disc space-y-2 p-5 pl-9 text-xs leading-relaxed text-ink-600">
            <li>USDC moves from your wallet to FlowSchedule now.</li>
            <li>Before the release time, only you can cancel (full refund).</li>
            <li>From the release time, cancellation is impossible; anyone may execute and funds go to the payee.</li>
            <li><b>Not automatic:</b> someone must send the execute transaction at or after the release time.</li>
            <li>Arc block timestamps have 1-second granularity and may repeat; the contract compares against block time.</li>
          </ul>
          <div className="px-5 pb-5"><Button variant="accent" className="w-full" onClick={review}>Review</Button></div>
        </Card>
      </div>
      <ActionDialog open={open} onOpenChange={setOpen} title="Schedule payment" confirmLabel="Approve & schedule"
        summary={<>
          <SummaryRow label="Payee">{payee && !v.e.payee ? <AddressChip address={payee} /> : '—'}</SummaryRow>
          <SummaryRow label="Amount (deposited now)">{v.amount ? <Amount value={v.amount} className="text-base" /> : '—'}</SummaryRow>
          <SummaryRow label="Claimable from">{releaseAt ? fmtExact(releaseAt) : '—'}</SummaryRow>
          <SummaryRow label="Cancellable until">strictly before the release time, by you only</SummaryRow>
          <SummaryRow label="Memo">{title} {memo && !memo.stored && <Badge tone="amber">not stored</Badge>}</SummaryRow>
        </>}
        steps={() => {
          if (!deployment || !v.amount || !releaseAt || !memo || !address) return null
          const amount = v.amount
          return [
            { label: `Approve ${formatUsdc(amount)} for FlowSchedule`, needed: async () => (await publicClient!.readContract({ address: deployment.usdc, abi: erc20Abi, functionName: 'allowance', args: [address, deployment.contracts.FlowSchedule] })) < amount, call: { address: deployment.usdc, abi: erc20Abi, functionName: 'approve', args: [deployment.contracts.FlowSchedule, amount] } },
            { label: 'Deposit & schedule', call: { address: deployment.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'schedule', args: [normalizeAddress(payee), amount, BigInt(releaseAt), memo.hash] } },
          ]
        }}
        onSuccess={() => { setTimeout(() => nav('/schedules'), 1200) }}
      />
    </>
  )
}
