import { ArrowLeft, CheckCircle2, ExternalLink, FileText, Handshake, ShieldAlert, Split } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { erc20Abi, type Address, type Hex } from 'viem'
import { useConnection, useSignTypedData } from 'wagmi'
import { flowEscrowAbi } from '../shared/abis.generated'
import { AmountError, formatUsdc, parseUsdc } from '../shared/amounts'
import { ESCROW_RULES, escrowHeld, isCovered, milestoneView, type Dataset, type Milestone, type Project } from '../shared/domain'
import { describeEvent } from '../shared/events'
import { hashJson, type DeliveryMetadata } from '../shared/hash'
import { deliveryFor } from '../shared/metadata'
import { api } from '../lib/api'
import { useApp, useLabeler } from '../lib/app'
import { randomNonce, useBlob } from '../lib/blobs'
import { describeTxError } from '../lib/errors'
import { fmtDate, fmtDateTime, fmtDuration, fmtExact, fmtRelative, shortAddress } from '../lib/format'
import type { TxStep } from '../lib/tx'
import { ActionDialog } from '../components/ActionDialog'
import { EscrowBar, EscrowLegend } from '../components/charts'
import { AmountInput } from '../components/forms'
import { AddressChip, Amount, Badge, Button, Card, CardHeader, CopyButton, Empty, Field, Modal, Notice, OriginBadge, PageHeader, Stat, StatusBadge, SummaryRow, TxLink } from '../components/ui'
import { balanceError, useActionGate, useBalances } from '../components/wallet'
import { WithData } from './common'

type Action =
  | { kind: 'fund' }
  | { kind: 'cancel' }
  | { kind: 'approve'; m: Milestone }
  | { kind: 'reject'; m: Milestone; reasonHash: Hex; reason: string }
  | { kind: 'submit'; m: Milestone; hash: Hex; meta: DeliveryMetadata }
  | { kind: 'timeout'; m: Milestone }
  | { kind: 'reclaim'; m: Milestone }
  | { kind: 'settle'; offer: SettlementOffer }
  | { kind: 'bump' }

interface SettlementOffer {
  type: 'flowledger.settlement/v1'
  chainId: number
  escrow: Address
  projectId: string
  payeeAmount: string
  payerAmount: string
  nonce: string
  deadline: string
  signer: Address
  signature: Hex
}

export function ProjectDetail() {
  return <WithData>{(d) => <Inner d={d} />}</WithData>
}

function Inner({ d }: { d: Dataset }) {
  const { id } = useParams()
  const p = d.projects.find((x) => x.id.toString() === id)
  if (!p) {
    return (
      <Card>
        <Empty title={`Project #${id} not found`} action={<Link to="/projects"><Button>All projects</Button></Link>}>It may not exist on this deployment, or the data is still loading.</Empty>
      </Card>
    )
  }
  return <ProjectView d={d} p={p} />
}

function ProjectView({ d, p }: { d: Dataset; p: Project }) {
  const { deployment, publicClient } = useApp()
  const { address } = useConnection()
  const label = useLabeler()
  const [params, setParams] = useSearchParams()
  const [action, setAction] = useState<Action | null>(null)
  const [deliverFor, setDeliverFor] = useState<Milestone | null>(null)
  const [rejectFor, setRejectFor] = useState<Milestone | null>(null)
  const isPayer = !!address && address.toLowerCase() === p.payer.toLowerCase()
  const isPayee = !!address && address.toLowerCase() === p.payee.toLowerCase()
  const held = escrowHeld(p)
  const activeTotal = p.milestones.filter((m) => m.status === 'Pending' || m.status === 'Submitted').reduce((a, m) => a + m.amount, 0n)
  const fundable = activeTotal > held ? activeTotal - held : 0n
  const canFund = isPayer && (p.status === 'Draft' || p.status === 'Active') && fundable > 0n

  useEffect(() => {
    if (params.get('fund') === '1' && canFund) {
      setAction({ kind: 'fund' })
      params.delete('fund')
      setParams(params, { replace: true })
    }
  }, [params, setParams, canFund])

  const timeline = useMemo(() => d.events.filter((e) => e.contract === 'escrow' && String(e.args.projectId) === p.id.toString() && e.name !== 'MilestonesDefined').reverse(), [d.events, p.id])
  const txFor = (name: string, idx?: number) => [...d.events].reverse().find((e) => e.contract === 'escrow' && e.name === name && String(e.args.projectId) === p.id.toString() && (idx === undefined || Number(e.args.milestoneIndex) === idx))?.txHash
  const releasedIncome = p.released

  return (
    <>
      <PageHeader
        back={<Link to="/projects" className="inline-flex items-center gap-1 text-xs text-ink-500 hover:text-ink-800"><ArrowLeft className="size-3.5" />Projects</Link>}
        title={<span className="flex flex-wrap items-center gap-2">{p.name ?? `Project #${p.id}`} <StatusBadge status={p.status} /></span>}
        subtitle={p.description ?? (p.metadataVerified ? null : 'Off-chain metadata unavailable — showing on-chain data only.')}
        actions={
          <>
            <OriginBadge />
            {canFund && <Button variant="accent" onClick={() => setAction({ kind: 'fund' })}>Fund escrow</Button>}
            {isPayer && p.status === 'Draft' && <Button variant="danger" onClick={() => setAction({ kind: 'cancel' })}>Cancel project</Button>}
            {(isPayee || d.origin === 'demo') && releasedIncome > 0n && (
              <Link to={`/splits/new?project=${p.id}&amount=${releasedIncome.toString()}`}><Button icon={<Split className="size-4" />}>Split income</Button></Link>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Contract total" value={formatUsdc(p.total)} hint={`${p.milestones.length} milestones`} definition="Sum of all milestone amounts, fixed at creation." />
        <Stat label="Funded" value={formatUsdc(p.funded)} hint={p.total > 0n ? `${Number((p.funded * 100n) / p.total)}% of total` : undefined} definition="Cumulative USDC deposited by the payer." />
        <Stat label="Held in escrow" value={formatUsdc(held)} tone="accent" definition="funded − released − refunded. Held by the FlowEscrow contract for this project." />
        <Stat label="Released to payee" value={formatUsdc(p.released)} definition="Milestone releases plus any settlement payout to the payee." />
        <Stat label="Refunded to payer" value={formatUsdc(p.refunded)} definition="Reclaimed overdue milestones plus any settlement refund." />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="Milestones" subtitle={`Review period ${fmtDuration(p.reviewPeriod)} · reclaim after due + ${ESCROW_RULES.reclaimGraceSeconds / 86_400}d if never delivered`} />
            <div className="px-5 pt-4"><EscrowBar total={p.total} released={p.released} held={held} refunded={p.refunded} /><div className="mt-2"><EscrowLegend /></div></div>
            <ul className="mt-2 divide-y divide-ink-50">
              {p.milestones.map((m) => (
                <MilestoneRow key={m.index} d={d} p={p} m={m} isPayer={isPayer} isPayee={isPayee} releaseTx={txFor('MilestoneReleased', m.index)} onAction={setAction} onDeliver={() => setDeliverFor(m)} onReject={() => setRejectFor(m)} />
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader title="Timeline" subtitle="Confirmed contract events for this project" />
            {timeline.length === 0 ? (
              <Empty title="No events indexed yet" />
            ) : (
              <ol className="relative space-y-0 px-5 py-4">
                {timeline.map((e, i) => (
                  <li key={i} className="relative border-l border-ink-100 pb-4 pl-5 last:pb-0">
                    <span className="absolute top-1 -left-[5px] size-2.5 rounded-full border-2 border-white bg-accent-500" />
                    <p className="text-sm text-ink-800">{describeEvent(e, (u) => formatUsdc(u), (a) => label(a) ?? shortAddress(a))}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-400">
                      <span title={fmtExact(e.timestamp)}>{fmtDateTime(e.timestamp)}</span>
                      {d.origin === 'chain' && <span>block {e.blockNumber}</span>}
                      <TxLink hash={e.txHash} chainId={d.chainId} />
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Parties & permissions" subtitle="Enforced by the contract, not by workspace roles" />
            <dl className="divide-y divide-ink-50 px-5">
              <SummaryRow label="Payer (client)"><AddressChip address={p.payer} /></SummaryRow>
              <SummaryRow label="Payee"><AddressChip address={p.payee} /></SummaryRow>
              <SummaryRow label="Your role">{isPayer ? <Badge tone="blue">Payer</Badge> : isPayee ? <Badge tone="teal">Payee</Badge> : <Badge>Observer</Badge>}</SummaryRow>
              <SummaryRow label="Created">{fmtDate(p.createdAt)}</SummaryRow>
              <SummaryRow label="Metadata">{p.metadataVerified ? <Badge tone="green"><CheckCircle2 className="size-3" />hash verified</Badge> : <Badge tone="amber">unavailable</Badge>}</SummaryRow>
              <SummaryRow label="Tx (created)"><TxLink hash={txFor('ProjectCreated')} chainId={d.chainId} /></SummaryRow>
            </dl>
            <div className="px-5 pb-4 text-xs leading-relaxed text-ink-500">
              Payer: fund, approve, request changes, reclaim never-delivered overdue milestones. Payee: submit deliveries, release after an unanswered review. Either: settle with the other’s signature.
            </div>
          </Card>
          {p.status === 'Active' && (isPayer || isPayee) && deployment && <SettlementPanel d={d} p={p} isPayer={isPayer} onExecute={(offer) => setAction({ kind: 'settle', offer })} onBump={() => setAction({ kind: 'bump' })} />}
          {p.status === 'Active' && !(isPayer || isPayee) && (
            <Card className="p-5 text-sm text-ink-500"><Handshake className="mb-2 size-5 text-ink-300" />Mutual settlement is available to the payer and payee of this project.</Card>
          )}
        </div>
      </div>

      <DeliveryForm m={deliverFor} p={p} onClose={() => setDeliverFor(null)} onReady={(m, hash, meta) => { setDeliverFor(null); setAction({ kind: 'submit', m, hash, meta }) }} />
      <RejectForm m={rejectFor} onClose={() => setRejectFor(null)} onReady={(m, reasonHash, reason) => { setRejectFor(null); setAction({ kind: 'reject', m, reasonHash, reason }) }} />
      {action && deployment && publicClient && <ProjectActionDialog action={action} p={p} onClose={() => setAction(null)} fundable={fundable} />}
    </>
  )
}

function MilestoneRow({ d, p, m, isPayer, isPayee, releaseTx, onAction, onDeliver, onReject }: {
  d: Dataset; p: Project; m: Milestone; isPayer: boolean; isPayee: boolean; releaseTx: Hex | null | undefined
  onAction: (a: Action) => void; onDeliver: () => void; onReject: () => void
}) {
  const v = milestoneView(p, m, d.now)
  const parseDelivery = useCallback((v: unknown) => deliveryFor(v, { projectId: p.id, milestoneIndex: m.index, payee: p.payee }), [p.id, m.index, p.payee])
  const delivery = useBlob(m.deliveryHash, parseDelivery, d.origin === 'chain')
  const reviewEnds = m.submittedAt + p.reviewPeriod
  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="num text-xs font-semibold text-ink-400">M{m.index + 1}</span>
            <span className="font-medium text-ink-900">{m.title}</span>
            <StatusBadge status={v} />
            {m.rejections > 0 && <Badge tone="gray">{m.rejections} revision{m.rejections > 1 ? 's' : ''}</Badge>}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
            <span title={fmtExact(m.dueDate)}>Due {fmtDate(m.dueDate)} ({fmtRelative(m.dueDate, d.now)})</span>
            {m.status === 'Submitted' && <span title={fmtExact(reviewEnds)}>Review ends {fmtDateTime(reviewEnds)} ({fmtRelative(reviewEnds, d.now)})</span>}
            {m.status === 'Released' && <span className="inline-flex items-center gap-1">Released <TxLink hash={releaseTx} chainId={d.chainId} /></span>}
          </div>
        </div>
        <div className="text-right">
          <Amount value={m.amount} className="text-sm font-semibold" />
          {p.status === 'Active' && m.status === 'Pending' && !isCovered(p, m.index) && <div className="text-[11px] text-ink-400">not covered by escrow yet</div>}
        </div>
      </div>

      {m.deliveryHash && (
        <div className="mt-3 rounded-lg border border-ink-100 bg-ink-50/60 px-3 py-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-ink-700"><FileText className="size-3.5" />Latest delivery {m.status === 'Pending' && <span className="font-normal text-amber-700">· changes requested</span>}</div>
          {d.origin === 'demo' ? (
            <p className="mt-1 text-ink-600">Delivery reference recorded (demo — no content).</p>
          ) : delivery.data?.content ? (
            <>
              <p className="mt-1 whitespace-pre-wrap text-ink-700">{delivery.data.content.note}</p>
              {delivery.data.content.links.map((l) => (
                <a key={l} href={l} target="_blank" rel="noreferrer noopener" className="mt-1 flex items-center gap-1 break-all text-accent-700 hover:underline"><ExternalLink className="size-3 shrink-0" />{l}</a>
              ))}
              <div className="mt-1 text-ink-400">Hash verified against the on-chain reference</div>
            </>
          ) : delivery.data?.status === 'hash-mismatch' || delivery.data?.status === 'invalid' ? (
            <p className="mt-1 text-rose-700">The stored delivery note {delivery.data.status === 'invalid' ? 'is malformed or does not belong to this milestone' : 'does not match the on-chain hash'}, so it is not shown. On-chain reference: <span className="font-mono">{shortAddress(m.deliveryHash, 8)}</span></p>
          ) : (
            <p className="mt-1 text-ink-500">Content not available from the workspace service. On-chain reference: <span className="font-mono">{shortAddress(m.deliveryHash, 8)}</span></p>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {isPayee && (v === 'awaiting-delivery' || v === 'overdue' || v === 'revision-requested') && <Button size="sm" variant="accent" onClick={onDeliver}>{v === 'revision-requested' ? 'Resubmit delivery' : 'Submit delivery'}</Button>}
        {isPayee && v === 'unfunded' && p.status === 'Active' && <span className="text-xs text-ink-400">Waiting for the client to fund this milestone.</span>}
        {isPayer && v === 'in-review' && (
          <>
            <Button size="sm" variant="accent" onClick={() => onAction({ kind: 'approve', m })}>Approve & release</Button>
            <Button size="sm" onClick={onReject}>Request changes</Button>
          </>
        )}
        {isPayer && v === 'review-expired' && <span className="text-xs text-amber-700">Review period has ended. You can still approve; the payee may also release.</span>}
        {isPayer && v === 'review-expired' && <Button size="sm" variant="accent" onClick={() => onAction({ kind: 'approve', m })}>Approve & release</Button>}
        {isPayee && v === 'review-expired' && <Button size="sm" variant="accent" onClick={() => onAction({ kind: 'timeout', m })}>Release (review elapsed)</Button>}
        {isPayee && v === 'in-review' && <span className="text-xs text-ink-500">Waiting for client review.</span>}
        {isPayer && v === 'reclaimable' && <Button size="sm" variant="danger" onClick={() => onAction({ kind: 'reclaim', m })}>Reclaim (never delivered)</Button>}
      </div>
    </li>
  )
}

function DeliveryForm({ m, p, onClose, onReady }: { m: Milestone | null; p: Project; onClose: () => void; onReady: (m: Milestone, hash: Hex, meta: DeliveryMetadata) => void }) {
  const { address } = useConnection()
  const [note, setNote] = useState('')
  const [links, setLinks] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const linkList = links.split('\n').map((l) => l.trim()).filter(Boolean)
  const badLink = linkList.find((l) => !/^https?:\/\/[^\s]+$/i.test(l) || l.length > 500)
  const tooMany = linkList.length > 10
  return (
    <Modal open={!!m} onOpenChange={(o) => !o && onClose()} title={`Submit delivery · M${(m?.index ?? 0) + 1} ${m?.title ?? ''}`} description="Write a delivery note and add links to the files (Figma, Drive, GitHub…). The content is stored by the workspace service; only its hash goes on-chain. Do not paste secrets." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="accent" loading={busy} disabled={!note.trim() || !!badLink || tooMany} onClick={async () => {
        if (!m || !address) return
        setBusy(true)
        setError(null)
        const meta: DeliveryMetadata = { kind: 'flowledger.delivery/v1', projectId: p.id.toString(), milestoneIndex: m.index, note: note.trim(), links: linkList, submittedBy: address, nonce: randomNonce() }
        try {
          const { hash } = await api.putBlob(meta)
          if (hash.toLowerCase() !== hashJson(meta).toLowerCase()) throw new Error('Service returned a different hash')
          onReady(m, hash, meta)
          setNote('')
          setLinks('')
        } catch (e) {
          setError(`Could not store the delivery note: ${(e as Error).message}. The on-chain reference must point at retrievable content, so submission is blocked until the service is reachable.`)
        } finally {
          setBusy(false)
        }
      }}>Continue</Button></>}>
      <div className="space-y-4">
        <Field label="Delivery note" htmlFor="dnote"><textarea id="dnote" className="input min-h-28" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was delivered, how to review it, known gaps…" /></Field>
        <Field label="Links (one per line)" htmlFor="dlinks" error={badLink ? `Not a valid http(s) link (max 500 characters): ${badLink}` : tooMany ? 'At most 10 links' : null} hint="FlowLedger does not host files. Use links with your own access control."><textarea id="dlinks" className="input min-h-20 font-mono text-xs" value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://www.figma.com/file/…" /></Field>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Modal>
  )
}

function RejectForm({ m, onClose, onReady }: { m: Milestone | null; onClose: () => void; onReady: (m: Milestone, h: Hex, reason: string) => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Modal open={!!m} onOpenChange={(o) => !o && onClose()} title="Request changes" description="The milestone returns to the payee for resubmission. Because it was delivered, it can no longer be reclaimed unilaterally."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!reason.trim()} onClick={async () => {
        if (!m) return
        setBusy(true)
        const content = { kind: 'flowledger.rejection/v1', reason: reason.trim(), nonce: randomNonce() }
        let h = hashJson(content)
        try {
          h = (await api.putBlob(content)).hash
        } catch {
          /* reason hash still recorded on-chain even if the text cannot be stored */
        }
        setBusy(false)
        setReason('')
        onReady(m, h, content.reason)
      }}>Continue</Button></>}>
      <Field label="What needs to change?" htmlFor="rreason"><textarea id="rreason" className="input min-h-24" maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  )
}

function SettlementPanel({ d, p, isPayer, onExecute, onBump }: { d: Dataset; p: Project; isPayer: boolean; onExecute: (o: SettlementOffer) => void; onBump: () => void }) {
  const { deployment, publicClient } = useApp()
  const { address } = useConnection()
  const sign = useSignTypedData()
  const gate = useActionGate()
  const held = escrowHeld(p)
  const [payeeStr, setPayeeStr] = useState('')
  const [hours, setHours] = useState('48')
  const [offer, setOffer] = useState<SettlementOffer | null>(null)
  const [paste, setPaste] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [pasteErr, setPasteErr] = useState<string | null>(null)
  let payeeAmt: bigint | null = null
  let amtErr: string | null = null
  try {
    payeeAmt = parseUsdc(payeeStr, { allowZero: true })
    if (payeeAmt > held) amtErr = 'Cannot exceed escrow held'
  } catch (e) {
    amtErr = payeeStr ? (e instanceof AmountError ? e.message : 'Invalid') : null
  }
  const domain = { name: 'FlowLedger Escrow', version: '1', chainId: d.chainId!, verifyingContract: deployment!.contracts.FlowEscrow } as const
  const types = { Settlement: [{ name: 'projectId', type: 'uint256' }, { name: 'payeeAmount', type: 'uint256' }, { name: 'payerAmount', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] } as const

  const create = async () => {
    if (payeeAmt === null || amtErr || !address) return
    setErr(null)
    const deadline = BigInt(d.now + Math.max(1, Math.min(720, Number(hours) || 48)) * 3600)
    const message = { projectId: p.id, payeeAmount: payeeAmt, payerAmount: held - payeeAmt, nonce: p.settlementNonce, deadline }
    try {
      const signature = await sign.mutateAsync({ domain, types, primaryType: 'Settlement', message })
      setOffer({ type: 'flowledger.settlement/v1', chainId: d.chainId!, escrow: deployment!.contracts.FlowEscrow, projectId: p.id.toString(), payeeAmount: message.payeeAmount.toString(), payerAmount: message.payerAmount.toString(), nonce: message.nonce.toString(), deadline: deadline.toString(), signer: address, signature })
    } catch (e) {
      const dd = describeTxError(e)
      setErr(dd.kind === 'rejected' ? 'Signature rejected. No offer was created.' : dd.message)
    }
  }

  const check = async () => {
    setPasteErr(null)
    try {
      const o = JSON.parse(paste) as SettlementOffer
      if (o.type !== 'flowledger.settlement/v1') throw new Error('Not a FlowLedger settlement offer')
      if (o.chainId !== d.chainId || o.escrow.toLowerCase() !== deployment!.contracts.FlowEscrow.toLowerCase()) throw new Error('Offer is for a different network or contract')
      if (o.projectId !== p.id.toString()) throw new Error(`Offer is for project #${o.projectId}`)
      const counterparty = isPayer ? p.payee : p.payer
      if (o.signer.toLowerCase() !== counterparty.toLowerCase()) throw new Error('Offer must be signed by the other party of this project')
      if (BigInt(o.nonce) !== p.settlementNonce) throw new Error('Offer is stale: the project changed (deposit, delivery, review or release) or offers were revoked after it was signed')
      if (BigInt(o.payeeAmount) + BigInt(o.payerAmount) !== held) throw new Error(`Amounts add up to ${formatUsdc(BigInt(o.payeeAmount) + BigInt(o.payerAmount))}, but escrow holds ${formatUsdc(held)}`)
      if (BigInt(o.deadline) <= BigInt(d.now)) throw new Error('Offer has expired')
      if (!publicClient) throw new Error('No RPC connection to verify the signature')
      // The chain-bound verifier also accepts ERC-1271 signatures from deployed smart-contract wallets,
      // matching the contract's SignatureChecker. Counterfactual (undeployed) wallets are not supported.
      const ok = await publicClient.verifyTypedData({ address: o.signer, domain, types, primaryType: 'Settlement', message: { projectId: BigInt(o.projectId), payeeAmount: BigInt(o.payeeAmount), payerAmount: BigInt(o.payerAmount), nonce: BigInt(o.nonce), deadline: BigInt(o.deadline) }, signature: o.signature })
      if (!ok) throw new Error('Signature does not match these terms or was not made by the other party')
      onExecute(o)
    } catch (e) {
      setPasteErr((e as Error).message)
    }
  }

  return (
    <Card>
      <CardHeader title="Mutual settlement" subtitle="Close the project with a split both parties sign. Not arbitration." />
      <div className="space-y-5 p-5">
        <Notice tone="info">
          Escrow held: <b>{formatUsdc(held)}</b>. A settlement must distribute exactly this amount. An offer is tied to the project’s current state: any deposit, delivery, change request, release or reclaim makes it invalid for good, as do the deadline and a revoke.
        </Notice>
        <div className="space-y-3">
          <div className="text-xs font-semibold tracking-wide text-ink-500 uppercase">1 · Sign an offer</div>
          <Field label="Amount to payee" htmlFor="spayee" error={amtErr} hint={payeeAmt !== null && !amtErr ? `Payer receives ${formatUsdc(held - payeeAmt)}` : undefined}><AmountInput id="spayee" value={payeeStr} onChange={setPayeeStr} error={amtErr} /></Field>
          <Field label="Valid for (hours)" htmlFor="shours" hint="1–720 hours from current chain time"><input id="shours" className="input num" value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, ''))} /></Field>
          <Button className="w-full" onClick={create} loading={sign.isPending} disabled={!gate.ok || payeeAmt === null || !!amtErr || !payeeStr}>Sign settlement offer (no gas)</Button>
          {err && <Notice tone="warn">{err}</Notice>}
          {offer && (
            <div className="rounded-lg border border-ink-200 bg-ink-50 p-3">
              <div className="mb-1 flex items-center justify-between text-xs font-medium text-ink-700">Send this to the other party <CopyButton value={JSON.stringify(offer)} label="Copy offer" /></div>
              <pre className="max-h-32 overflow-auto font-mono text-[10px] break-all whitespace-pre-wrap text-ink-600">{JSON.stringify(offer, null, 1)}</pre>
              <p className="mt-1 text-[11px] text-ink-500">Valid until {fmtExact(Number(offer.deadline))}</p>
            </div>
          )}
        </div>
        <div className="space-y-3 border-t border-ink-100 pt-4">
          <div className="text-xs font-semibold tracking-wide text-ink-500 uppercase">2 · Execute a received offer</div>
          <textarea className="input min-h-20 font-mono text-[11px]" placeholder='Paste the offer JSON from the other party' value={paste} onChange={(e) => setPaste(e.target.value)} aria-label="Settlement offer JSON" />
          {pasteErr && <Notice tone="error">{pasteErr}</Notice>}
          <Button className="w-full" variant="primary" disabled={!gate.ok || !paste.trim()} onClick={check}>Review & execute</Button>
        </div>
        <div className="flex items-start gap-2 border-t border-ink-100 pt-4 text-xs text-ink-500">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-ink-400" />
          <div>Shared an offer you no longer agree with? <button className="font-medium text-rose-700 hover:underline disabled:opacity-40" disabled={!gate.ok} onClick={onBump}>Revoke all outstanding offers</button> (current nonce {p.settlementNonce.toString()}).</div>
        </div>
      </div>
    </Card>
  )
}

function ProjectActionDialog({ action, p, onClose, fundable }: { action: Action; p: Project; onClose: () => void; fundable: bigint }) {
  const { deployment, publicClient } = useApp()
  const { address } = useConnection()
  const balances = useBalances()
  // Snapshot values at open: the dataset refreshes while a transaction confirms, and the summary must keep
  // describing what the user signed.
  const [snap] = useState(() => ({ held: escrowHeld(p), fundable }))
  const [amountStr, setAmountStr] = useState(() => formatUsdc(snap.fundable, { symbol: false }).replace(/,/g, ''))
  const escrow = deployment!.contracts.FlowEscrow
  const call = (functionName: string, args: readonly unknown[]): TxStep['call'] => ({ address: escrow, abi: flowEscrowAbi, functionName, args })

  let amount: bigint | null = null
  let amountErr: string | null = null
  if (action.kind === 'fund') {
    try {
      amount = parseUsdc(amountStr)
      if (amount > snap.fundable) amountErr = `At most ${formatUsdc(snap.fundable)} can be deposited (unpaid milestones minus escrow held)`
      else amountErr = balanceError(balances, amount, 'deposited')
    } catch (e) {
      amountErr = e instanceof AmountError ? e.message : 'Invalid amount'
    }
  }
  const held = snap.held
  const name = p.name ?? `Project #${p.id}`

  const common = { open: true, onOpenChange: (o: boolean) => !o && onClose() }
  switch (action.kind) {
    case 'fund':
      return (
        <ActionDialog {...common} title={`Fund escrow · ${name}`} confirmLabel="Approve & deposit"
          description="Two transactions: an exact USDC approval (skipped if allowance suffices), then the deposit."
          summary={
            <>
              <div className="py-3"><Field label="Deposit amount" htmlFor="famt" error={amountErr} hint={`Maximum ${formatUsdc(snap.fundable)}. Partial funding is allowed.`}><AmountInput id="famt" value={amountStr} onChange={setAmountStr} error={amountErr} /></Field></div>
              <SummaryRow label="From (payer)"><AddressChip address={p.payer} /></SummaryRow>
              <SummaryRow label="To contract"><AddressChip address={escrow} /></SummaryRow>
              <SummaryRow label="Escrow after deposit">{amount !== null && !amountErr ? <Amount value={held + amount} /> : '—'}</SummaryRow>
              <SummaryRow label="Your USDC balance">{balances.data ? <Amount value={balances.data.usdc} /> : '…'}</SummaryRow>
              <SummaryRow label="Review period">{fmtDuration(p.reviewPeriod)} per delivery, fixed at creation</SummaryRow>
              <SummaryRow label="If you don’t respond">The payee may release a delivered milestone once its review period ends. Request changes within the period to stop that.</SummaryRow>
            </>
          }
          warning={balances.data?.gasFromUsdc ? <Notice tone="info">On Arc, gas is paid from the same USDC balance, so {formatUsdc(balances.data.usdc - balances.data.spendable)} is kept back for fees.</Notice> : undefined}
          steps={() => amount === null || amountErr ? null : [
            { label: `Approve ${formatUsdc(amount)} for FlowEscrow`, needed: async () => (await publicClient!.readContract({ address: deployment!.usdc, abi: erc20Abi, functionName: 'allowance', args: [address!, escrow] })) < amount!, call: { address: deployment!.usdc, abi: erc20Abi, functionName: 'approve', args: [escrow, amount] } },
            { label: `Deposit ${formatUsdc(amount)}`, spendsUsdc: amount, call: call('fund', [p.id, amount]) },
          ]}
        />
      )
    case 'cancel':
      return <ActionDialog {...common} danger title={`Cancel ${name}`} confirmLabel="Cancel project" summary={<><SummaryRow label="Project">#{p.id.toString()}</SummaryRow><SummaryRow label="Funded">{formatUsdc(p.funded)}</SummaryRow><SummaryRow label="Effect">Project becomes Cancelled. This cannot be undone.</SummaryRow></>} steps={() => [{ label: 'Cancel unfunded project', call: call('cancelUnfunded', [p.id]) }]} />
    case 'approve':
      return <ActionDialog {...common} title={`Approve M${action.m.index + 1} · ${action.m.title}`} confirmLabel="Approve & release" summary={<><SummaryRow label="Release to payee"><AddressChip address={p.payee} /></SummaryRow><SummaryRow label="Amount"><Amount value={action.m.amount} className="text-base" /></SummaryRow><SummaryRow label="Escrow after">{formatUsdc(held - action.m.amount)}</SummaryRow><SummaryRow label="Finality">Irreversible once confirmed</SummaryRow></>} steps={() => [{ label: 'Approve milestone and release funds', call: call('approveMilestone', [p.id, BigInt(action.m.index)]) }]} />
    case 'reject':
      return <ActionDialog {...common} title={`Request changes · M${action.m.index + 1}`} confirmLabel="Request changes" summary={<><SummaryRow label="Milestone">{action.m.title}</SummaryRow><SummaryRow label="Reason"><span className="font-normal whitespace-pre-wrap">{action.reason}</span></SummaryRow><SummaryRow label="Effect">Returns to the payee; funds stay in escrow; you can no longer reclaim this milestone alone.</SummaryRow></>} steps={() => [{ label: 'Record change request', call: call('rejectDelivery', [p.id, BigInt(action.m.index), action.reasonHash]) }]} />
    case 'submit':
      return <ActionDialog {...common} title={`Submit delivery · M${action.m.index + 1}`} confirmLabel="Submit delivery" summary={<><SummaryRow label="Milestone">{action.m.title} · <Amount value={action.m.amount} /></SummaryRow><SummaryRow label="Links">{action.meta.links.length}</SummaryRow><SummaryRow label="Delivery hash"><span className="font-mono text-xs">{shortAddress(action.hash, 8)}</span></SummaryRow><SummaryRow label="Review window">{fmtDuration(p.reviewPeriod)} from confirmation</SummaryRow></>} steps={() => [{ label: 'Submit delivery reference', call: call('submitDelivery', [p.id, BigInt(action.m.index), action.hash]) }]} />
    case 'timeout':
      return <ActionDialog {...common} title={`Release M${action.m.index + 1} after review period`} confirmLabel="Release to me" summary={<><SummaryRow label="Amount"><Amount value={action.m.amount} /></SummaryRow><SummaryRow label="Review ended">{fmtExact(action.m.submittedAt + p.reviewPeriod)}</SummaryRow><SummaryRow label="Rule">The payer did not approve or request changes within the review period.</SummaryRow></>} steps={() => [{ label: 'Release after review timeout', call: call('releaseAfterReview', [p.id, BigInt(action.m.index)]) }]} />
    case 'reclaim':
      return <ActionDialog {...common} danger title={`Reclaim M${action.m.index + 1} · never delivered`} confirmLabel="Reclaim" summary={<><SummaryRow label="Milestone">{action.m.title} · <Amount value={action.m.amount} /></SummaryRow><SummaryRow label="Was due">{fmtExact(action.m.dueDate)}</SummaryRow><SummaryRow label="Effect">Milestone is cancelled. Escrow above what the remaining milestones need is refunded to you (may be less than the milestone amount if the project is under-funded).</SummaryRow></>} steps={() => [{ label: 'Reclaim overdue milestone', call: call('reclaimOverdue', [p.id, BigInt(action.m.index)]) }]} />
    case 'settle':
      return <ActionDialog {...common} title={`Execute settlement · ${name}`} confirmLabel="Execute settlement" summary={<><SummaryRow label="To payee"><Amount value={BigInt(action.offer.payeeAmount)} /></SummaryRow><SummaryRow label="To payer"><Amount value={BigInt(action.offer.payerAmount)} /></SummaryRow><SummaryRow label="Signed by"><AddressChip address={action.offer.signer} /></SummaryRow><SummaryRow label="Valid until">{fmtExact(Number(action.offer.deadline))}</SummaryRow><SummaryRow label="Effect">All unpaid milestones close; project becomes Settled. Irreversible.</SummaryRow></>} steps={() => [{ label: 'Execute mutual settlement', call: call('settle', [p.id, BigInt(action.offer.payeeAmount), BigInt(action.offer.payerAmount), BigInt(action.offer.deadline), action.offer.signature]) }]} />
    case 'bump':
      return <ActionDialog {...common} danger title="Revoke settlement offers" confirmLabel="Revoke offers" summary={<><SummaryRow label="Current nonce">{p.settlementNonce.toString()}</SummaryRow><SummaryRow label="Effect">Every offer signed by either party for this project becomes invalid.</SummaryRow></>} steps={() => [{ label: 'Increment settlement nonce', call: call('bumpSettlementNonce', [p.id]) }]} />
  }
}
