import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { deliveryFor } from '../shared/metadata'
import { hashJson } from '../shared/hash'
import { useBlob } from './blobs'

const payee = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const delivery = { kind: 'flowledger.delivery/v1', projectId: '1', milestoneIndex: 0, note: 'M0 delivery', links: [], submittedBy: payee, nonce: 'n' }
const hash = hashJson(delivery).toLowerCase()

function Row({ milestoneIndex }: { milestoneIndex: number }) {
  const parse = (v: unknown) => deliveryFor(v, { projectId: 1n, milestoneIndex, payee })
  const q = useBlob(hash, parse)
  return <span>{`M${milestoneIndex}:${q.data?.status}`}</span>
}

describe('useBlob', () => {
  it('validates a cached blob against each consumer’s own context (same hash, two milestones)', () => {
    // A real QueryClient holding the already-fetched, hash-verified blob, as after M0 rendered first.
    const qc = new QueryClient()
    qc.setQueryData(['blob', hash], { raw: delivery, status: 'ok' })
    const html = renderToString(
      <QueryClientProvider client={qc}>
        <Row milestoneIndex={0} />
        <Row milestoneIndex={1} />
      </QueryClientProvider>,
    )
    expect(html).toContain('M0:ok')
    expect(html).toContain('M1:invalid')
  })
})
