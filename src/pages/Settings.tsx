import { useMutation } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useConnection } from 'wagmi'
import { ARC_USDC_ERC20, arcMainnet, arcTestnet } from '../shared/chains'
import { CONTRACT_VERSION } from '../shared/deployments'
import { ESCROW_TRANSITIONS, SCHEDULE_TRANSITIONS } from '../shared/domain'
import { can, type Role, type Workspace } from '../shared/workspace'
import { api } from '../lib/api'
import { useApp } from '../lib/app'
import { deployments, LIVE_NETWORK } from '../lib/deployments'
import { AddressInput, normalizeAddress, validateAddress } from '../components/forms'
import { AddressChip, Badge, Button, Card, CardHeader, Empty, Field, Notice, PageHeader, SummaryRow } from '../components/ui'
import { SignInButton } from '../components/wallet'
import { Segmented, useRole } from './common'

type Tab = 'workspace' | 'members' | 'addresses' | 'network' | 'data' | 'help'

export function SettingsPage() {
  const [tab, setTab] = useState<Tab>('workspace')
  return (
    <>
      <PageHeader title="Settings & help" subtitle="Workspace data, network configuration, data sources and current limitations." />
      <div className="mb-5 overflow-x-auto">
        <Segmented label="Settings section" value={tab} onChange={setTab} options={[
          { id: 'workspace', label: 'Workspace' }, { id: 'members', label: 'Members & roles' }, { id: 'addresses', label: 'Address book' },
          { id: 'network', label: 'Network & contracts' }, { id: 'data', label: 'Data & modes' }, { id: 'help', label: 'Guide & limits' },
        ]} />
      </div>
      {tab === 'workspace' && <WorkspaceTab />}
      {tab === 'members' && <MembersTab />}
      {tab === 'addresses' && <AddressTab />}
      {tab === 'network' && <NetworkTab />}
      {tab === 'data' && <DataTab />}
      {tab === 'help' && <HelpTab />}
    </>
  )
}

function NeedsSession({ children }: { children: React.ReactNode }) {
  const { mode, session, apiOnline } = useApp()
  const { address } = useConnection()
  if (mode === 'demo') return <><Notice tone="info">Demo workspace is read-only.</Notice><div className="mt-4">{children}</div></>
  if (!apiOnline) return <Notice tone="warn" title="Workspace service offline">Start it with <code>npm run server</code>. On-chain features keep working without it.</Notice>
  if (!address) return <Notice tone="info">Connect a wallet to manage workspaces.</Notice>
  if (!session) return <Card className="p-6"><p className="mb-3 text-sm text-ink-600">Sign in with your wallet (SIWE) to read and edit workspace data. Signing in never authorizes a transaction.</p><SignInButton size="md" /></Card>
  return <>{children}</>
}

function WorkspaceTab() {
  return <NeedsSession><WorkspaceEditor /></NeedsSession>
}

function WorkspaceEditor() {
  const { workspace, workspaces, setWorkspaceData, selectWorkspace, mode } = useApp()
  const role = useRole()
  const [form, setForm] = useState({ name: workspace?.name ?? '', description: workspace?.description ?? '', contactEmail: workspace?.contactEmail ?? '' })
  const [newWs, setNewWs] = useState({ name: '', description: '', memberName: '' })
  const save = useMutation({ mutationFn: () => api.updateWorkspace(workspace!.id, form), onSuccess: ({ workspace }) => setWorkspaceData(workspace) })
  const create = useMutation({ mutationFn: () => api.createWorkspace(newWs), onSuccess: ({ workspace }) => { setWorkspaceData(workspace); selectWorkspace(workspace.id); setNewWs({ name: '', description: '', memberName: '' }) } })
  const editable = mode !== 'demo' && can(role, 'workspace.edit')
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      {workspace ? (
        <Card>
          <CardHeader title="Workspace profile" subtitle={`Your role: ${role ?? 'not a member'}`} />
          <div className="space-y-4 p-5">
            <Field label="Name" htmlFor="wsn"><input id="wsn" className="input" disabled={!editable} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Description" htmlFor="wsd"><textarea id="wsd" className="input min-h-20" disabled={!editable} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <Field label="Contact email" htmlFor="wse"><input id="wse" className="input" disabled={!editable} value={form.contactEmail} onChange={(e) => setForm({ ...form, contactEmail: e.target.value })} /></Field>
            {editable && <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}
            {save.error && <Notice tone="error">{(save.error as Error).message}</Notice>}
            {save.isSuccess && <Notice tone="success">Saved.</Notice>}
          </div>
        </Card>
      ) : <Card><Empty title="You are not in a workspace yet">Create one to add members, labels and budgets.</Empty></Card>}
      {mode !== 'demo' && (
        <Card>
          <CardHeader title="Create a workspace" subtitle={`${workspaces.length} workspace(s) you belong to. You become its Owner.`} />
          <div className="space-y-4 p-5">
            <Field label="Workspace name" htmlFor="nwn"><input id="nwn" className="input" value={newWs.name} onChange={(e) => setNewWs({ ...newWs, name: e.target.value })} placeholder="Northwind Studio" /></Field>
            <Field label="Description" htmlFor="nwd"><input id="nwd" className="input" value={newWs.description} onChange={(e) => setNewWs({ ...newWs, description: e.target.value })} /></Field>
            <Field label="Your display name" htmlFor="nwm"><input id="nwm" className="input" value={newWs.memberName} onChange={(e) => setNewWs({ ...newWs, memberName: e.target.value })} /></Field>
            <Button variant="accent" disabled={!newWs.name.trim() || !newWs.memberName.trim()} loading={create.isPending} onClick={() => create.mutate()}>Create workspace</Button>
            {create.error && <Notice tone="error">{(create.error as Error).message}</Notice>}
          </div>
        </Card>
      )}
    </div>
  )
}

function MembersTab() {
  return <NeedsSession><MembersEditor /></NeedsSession>
}

function MembersEditor() {
  const { workspace, setWorkspaceData, mode } = useApp()
  const role = useRole()
  const [form, setForm] = useState({ address: '', name: '', role: 'viewer' as Role, title: '', email: '' })
  const [touched, setTouched] = useState(false)
  const addrErr = validateAddress(form.address)
  const upsert = useMutation({ mutationFn: (body: typeof form) => api.upsertMember(workspace!.id, { ...body, address: normalizeAddress(body.address) }), onSuccess: ({ workspace }) => { setWorkspaceData(workspace); setForm({ address: '', name: '', role: 'viewer', title: '', email: '' }); setTouched(false) } })
  const remove = useMutation({ mutationFn: (a: string) => api.removeMember(workspace!.id, a), onSuccess: ({ workspace }) => setWorkspaceData(workspace) })
  if (!workspace) return <Card><Empty title="No workspace" /></Card>
  const manage = mode !== 'demo' && can(role, 'members.manage')
  return (
    <div className="space-y-6">
      <Notice tone="info" title="Roles are app-layer only">Owner / Manager / Viewer control who can edit workspace metadata (members, labels, budgets, templates). They do not grant access to any funds: escrow, split and schedule permissions are fixed per project or payment on-chain (payer / payee).</Notice>
      <Card className="overflow-hidden">
        <CardHeader title="Members" subtitle="Owners manage members and settings · Managers edit labels, budgets, templates · Viewers read" />
        <div className="overflow-x-auto">
          <table className="table-base min-w-[720px]">
            <thead><tr><th>Name</th><th>Wallet</th><th>Role</th><th>Contact</th><th /></tr></thead>
            <tbody>
              {workspace.members.map((m) => (
                <tr key={m.address}>
                  <td><div className="font-medium">{m.name}</div>{m.title && <div className="text-xs text-ink-400">{m.title}</div>}</td>
                  <td><AddressChip address={m.address} showLabel={false} /></td>
                  <td>
                    {manage ? (
                      <select className="input h-8 w-28 py-0 text-xs" value={m.role} aria-label={`Role for ${m.name}`} onChange={(e) => upsert.mutate({ address: m.address, name: m.name, role: e.target.value as Role, title: m.title ?? '', email: m.email ?? '' })}>
                        <option value="owner">Owner</option><option value="manager">Manager</option><option value="viewer">Viewer</option>
                      </select>
                    ) : <Badge tone={m.role === 'owner' ? 'dark' : m.role === 'manager' ? 'blue' : 'gray'}>{m.role}</Badge>}
                  </td>
                  <td className="text-xs text-ink-500">{m.email ?? '—'}</td>
                  <td className="text-right">{manage && <button className="rounded p-1 text-ink-300 hover:bg-rose-50 hover:text-rose-600" aria-label={`Remove ${m.name}`} onClick={() => remove.mutate(m.address)}><Trash2 className="size-4" /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {(upsert.error || remove.error) && <div className="p-4"><Notice tone="error">{((upsert.error || remove.error) as Error).message}</Notice></div>}
      </Card>
      {manage && (
        <Card>
          <CardHeader title="Add or update member" />
          <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Wallet address" htmlFor="ma" error={touched ? addrErr : null}><AddressInput id="ma" value={form.address} onChange={(v) => setForm({ ...form, address: v })} error={touched ? addrErr : null} /></Field>
            <Field label="Name" htmlFor="mn"><input id="mn" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Role" htmlFor="mr"><select id="mr" className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}><option value="viewer">Viewer</option><option value="manager">Manager</option><option value="owner">Owner</option></select></Field>
            <Field label="Title" htmlFor="mt"><input id="mt" className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
            <Field label="Email (optional)" htmlFor="me"><input id="me" className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <div className="flex items-end"><Button variant="primary" loading={upsert.isPending} onClick={() => { setTouched(true); if (!addrErr && form.name.trim()) upsert.mutate(form) }}>Save member</Button></div>
          </div>
        </Card>
      )}
    </div>
  )
}

function AddressTab() {
  return <NeedsSession><AddressEditor /></NeedsSession>
}

function AddressEditor() {
  const { workspace, setWorkspaceData, mode } = useApp()
  const role = useRole()
  const [form, setForm] = useState({ address: '', label: '', kind: 'client', note: '' })
  const [touched, setTouched] = useState(false)
  const addrErr = validateAddress(form.address)
  const upsert = useMutation({ mutationFn: () => api.upsertLabel(workspace!.id, { ...form, address: normalizeAddress(form.address) }), onSuccess: ({ workspace }) => { setWorkspaceData(workspace); setForm({ address: '', label: '', kind: 'client', note: '' }); setTouched(false) } })
  const remove = useMutation({ mutationFn: (a: string) => api.removeLabel(workspace!.id, a), onSuccess: ({ workspace }) => setWorkspaceData(workspace) })
  if (!workspace) return <Card><Empty title="No workspace" /></Card>
  const edit = mode !== 'demo' && can(role, 'addressBook.edit')
  return (
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <CardHeader title="Address book" subtitle="Labels used across the app. Members and treasury addresses are included in workspace-wide dashboards." />
        {workspace.addressBook.length === 0 ? <Empty title="No labels yet" /> : (
          <div className="overflow-x-auto">
            <table className="table-base min-w-[640px]">
              <thead><tr><th>Label</th><th>Address</th><th>Type</th><th>Note</th><th /></tr></thead>
              <tbody>{workspace.addressBook.map((a) => (
                <tr key={a.address}><td className="font-medium">{a.label}</td><td><AddressChip address={a.address} showLabel={false} /></td><td><Badge>{a.kind}</Badge></td><td className="text-xs text-ink-500">{a.note ?? '—'}</td><td className="text-right">{edit && <button className="rounded p-1 text-ink-300 hover:bg-rose-50 hover:text-rose-600" aria-label={`Remove ${a.label}`} onClick={() => remove.mutate(a.address)}><Trash2 className="size-4" /></button>}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
      {edit && (
        <Card>
          <CardHeader title="Add label" />
          <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Address" htmlFor="la" error={touched ? addrErr : null}><AddressInput id="la" value={form.address} onChange={(v) => setForm({ ...form, address: v })} error={touched ? addrErr : null} /></Field>
            <Field label="Label" htmlFor="ll"><input id="ll" className="input" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></Field>
            <Field label="Type" htmlFor="lk"><select id="lk" className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="client">Client</option><option value="contractor">Contractor</option><option value="member">Member</option><option value="treasury">Treasury</option><option value="other">Other</option></select></Field>
            <Field label="Note" htmlFor="ln"><input id="ln" className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
            <div><Button variant="primary" loading={upsert.isPending} onClick={() => { setTouched(true); if (!addrErr && form.label.trim()) upsert.mutate() }}>Save label</Button></div>
          </div>
          {upsert.error && <div className="px-5 pb-5"><Notice tone="error">{(upsert.error as Error).message}</Notice></div>}
        </Card>
      )}
    </div>
  )
}

function NetworkTab() {
  const { mode, deployment, indexer, session, health } = useApp()
  const [msg, setMsg] = useState<string | null>(null)
  const net = LIVE_NETWORK === 'arc-testnet' ? arcTestnet : arcMainnet
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader title="Arc network (verified 2026-10-31)" subtitle="Source: docs.arc.io — see docs/arc-integration.md" />
        <dl className="divide-y divide-ink-50 px-5">
          <SummaryRow label="Live network">{net.name}</SummaryRow>
          <SummaryRow label="Chain ID">{net.id}</SummaryRow>
          <SummaryRow label="RPC">{import.meta.env.VITE_ARC_RPC_URL || net.rpcUrls.default.http[0]}</SummaryRow>
          <SummaryRow label="Explorer">{net.blockExplorers?.default.url}</SummaryRow>
          <SummaryRow label="Gas token">USDC (native, 18 decimals)</SummaryRow>
          <SummaryRow label="USDC ERC-20 interface"><span className="font-mono text-xs">{ARC_USDC_ERC20}</span> (6 decimals)</SummaryRow>
          <SummaryRow label="Fee floor">maxFeePerGas ≥ 20 gwei (lower may stay pending or fail)</SummaryRow>
          <SummaryRow label="Finality">Deterministic, ~sub-second (1 confirmation)</SummaryRow>
        </dl>
      </Card>
      <Card>
        <CardHeader title="Contracts" subtitle={`Contract version ${CONTRACT_VERSION} · no admin, no proxy`} />
        <div className="space-y-4 p-5">
          {(['local', 'arc-mainnet', 'arc-testnet'] as const).map((k) => {
            const dd = deployments[k]
            return (
              <div key={k} className="rounded-lg border border-ink-100 p-3">
                <div className="mb-2 flex items-center gap-2 text-sm font-medium">{k} {dd ? <Badge tone={dd.status === 'deployed' ? 'green' : 'amber'}>{dd.status}</Badge> : <Badge>no record</Badge>}</div>
                {dd?.status === 'deployed' ? (
                  <dl className="space-y-1 text-xs">
                    {(['FlowEscrow', 'FlowSplitter', 'FlowSchedule'] as const).map((c) => <div key={c} className="flex justify-between gap-2"><dt className="text-ink-500">{c}</dt><dd className="font-mono">{dd.contracts[c]}</dd></div>)}
                    <div className="flex justify-between gap-2"><dt className="text-ink-500">USDC</dt><dd className="font-mono">{dd.usdc}</dd></div>
                    <div className="flex justify-between gap-2"><dt className="text-ink-500">Deploy block</dt><dd className="num">{dd.deployBlock}</dd></div>
                  </dl>
                ) : <p className="text-xs text-ink-500">{dd?.notes ?? 'Not deployed. Addresses will not be guessed.'}</p>}
              </div>
            )
          })}
        </div>
      </Card>
      <Card className="xl:col-span-2">
        <CardHeader title="Indexer" subtitle="Server-side event indexer status for the current mode" />
        <div className="p-5 text-sm">
          {mode === 'demo' ? <p className="text-ink-500">Not used in Demo mode.</p> : !deployment ? <p className="text-ink-500">No deployment configured.</p> : !indexer ? (
            <p className="text-ink-500">{health?.ok ? 'No indexer for this chain on the service.' : 'Service offline — history is read directly from RPC in the browser.'}</p>
          ) : (
            <div className="space-y-3">
              <dl className="grid gap-3 text-xs sm:grid-cols-4">
                <div><dt className="text-ink-400">Indexed through</dt><dd className="num font-medium">block {indexer.cursor}</dd></div>
                <div><dt className="text-ink-400">Head</dt><dd className="num font-medium">{indexer.head ?? '—'}</dd></div>
                <div><dt className="text-ink-400">Lag</dt><dd className="num font-medium">{indexer.lagBlocks ?? '—'} blocks</dd></div>
                <div><dt className="text-ink-400">Last sync</dt><dd className="font-medium">{indexer.lastSyncAt ? new Date(indexer.lastSyncAt).toLocaleTimeString() : '—'}</dd></div>
              </dl>
              {indexer.lastError && <Notice tone="warn">{indexer.lastError}</Notice>}
              <Button size="sm" disabled={!session} title={mode === 'live' ? 'Live indexers can only be reset by FlowLedger operators' : undefined} onClick={async () => { setMsg(null); try { await api.resync(deployment.chainId); setMsg('Resync started from the deploy block.') } catch (e) { setMsg((e as Error).message) } }}>Resync from deploy block</Button>
              {msg && <p className="text-xs text-ink-500">{msg}</p>}
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}

function DataTab() {
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader title="Where each number comes from" />
        <ul className="space-y-3 p-5 text-sm text-ink-600">
          <li><b className="text-ink-800">Contract state (authoritative):</b> project, milestone and scheduled-payment status and amounts are read from the contracts on every refresh.</li>
          <li><b className="text-ink-800">Confirmed events:</b> timelines, splits history, activity and flow analytics come from contract logs, deduplicated by chain + tx hash + log index.</li>
          <li><b className="text-ink-800">Token transfers:</b> treasury cash flow uses USDC ERC-20 Transfer logs touching workspace addresses only.</li>
          <li><b className="text-ink-800">Off-chain metadata:</b> project names, milestone titles, delivery notes and memos are stored by the workspace service and verified against the hash recorded on-chain.</li>
          <li><b className="text-ink-800">App-layer data:</b> members, roles, labels, budgets and templates. Not on-chain, not enforced by contracts.</li>
        </ul>
      </Card>
      <Card>
        <CardHeader title="Modes" />
        <ul className="space-y-3 p-5 text-sm text-ink-600">
          <li><Badge tone="amber">Demo</Badge> A sample workspace generated in the browser. No wallet, no chain, no transaction hashes, no explorer links. Actions are disabled.</li>
          <li><Badge tone="violet">Local</Badge> Local anvil chain with MockUSDC (6 decimals). Real contract calls; local test accounts can sign. Time can be advanced with <code>cast rpc evm_increaseTime</code>.</li>
          <li><Badge tone="teal">Live Arc</Badge> Arc network with the recorded deployment. Your wallet signs; real USDC moves. If no deployment is recorded, Live shows “not configured” — it never falls back to Demo.</li>
        </ul>
      </Card>
    </div>
  )
}

function HelpTab() {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Escrow state machine" subtitle="As implemented in FlowEscrow.sol" />
        <div className="overflow-x-auto"><table className="table-base min-w-[760px]"><thead><tr><th>From</th><th>Action</th><th>Actor</th><th>To</th><th>Guard</th></tr></thead><tbody>{ESCROW_TRANSITIONS.map((t, i) => <tr key={i}><td className="text-xs">{t.from}</td><td className="font-mono text-xs">{t.action}</td><td className="text-xs">{t.actor}</td><td className="text-xs">{t.to}</td><td className="text-xs text-ink-500">{t.guard}</td></tr>)}</tbody></table></div>
      </Card>
      <Card>
        <CardHeader title="Scheduled payment state machine" />
        <div className="overflow-x-auto"><table className="table-base min-w-[640px]"><thead><tr><th>From</th><th>Action</th><th>Actor</th><th>To</th><th>Guard</th></tr></thead><tbody>{SCHEDULE_TRANSITIONS.map((t, i) => <tr key={i}><td className="text-xs">{t.from}</td><td className="font-mono text-xs">{t.action}</td><td className="text-xs">{t.actor}</td><td className="text-xs">{t.to}</td><td className="text-xs text-ink-500">{t.guard}</td></tr>)}</tbody></table></div>
      </Card>
      <Card>
        <CardHeader title="Current limitations" />
        <ul className="list-disc space-y-2 p-5 pl-9 text-sm text-ink-600">
          <li>Unaudited draft. Do not hold significant value.</li>
          <li>No arbitration: if payer and payee disagree after a delivery, funds stay locked until they sign a settlement.</li>
          <li>No multisig or team treasury contract; workspace addresses are ordinary wallets.</li>
          <li>Scheduled payments are not executed automatically; someone must send the execute transaction.</li>
          <li>Budgets and roles are app-layer data and are not enforced on-chain.</li>
          <li>The treasury view indexes USDC ERC-20 transfers for workspace addresses only; native USDC sends on Arc are not yet indexed.</li>
          <li>File uploads are not hosted; deliveries reference links you control.</li>
          <li>Project lists enumerate all projects on the deployment (fine for a draft; needs indexer-side filtering at scale).</li>
        </ul>
      </Card>
    </div>
  )
}

export type { Workspace }
