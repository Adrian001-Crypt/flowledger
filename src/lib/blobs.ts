import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { hashJson } from '../shared/hash'
import { api } from './api'

export type BlobStatus = 'ok' | 'missing' | 'hash-mismatch' | 'invalid'

/**
 * Fetch a content-addressed blob, verify its hash locally, then validate its structure with `parse`.
 * `content` is non-null only when both checks pass; anything else must not be rendered as content.
 *
 * Only the hash-verified raw blob is cached (keyed by hash alone). `parse` runs per consumer on every
 * render, because it may depend on context (e.g. which milestone and payee a delivery must belong to):
 * the same blob can be valid for one milestone and invalid for another.
 */
export function useBlob<T>(hash: string | null | undefined, parse: (v: unknown) => T | null, enabled = true) {
  const q = useQuery({
    queryKey: ['blob', hash?.toLowerCase()],
    enabled: !!hash && enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<{ raw: unknown; status: 'ok' | 'missing' | 'hash-mismatch' }> => {
      const h = hash!.toLowerCase()
      const { blobs } = await api.getBlobs([h])
      const raw = (blobs as Record<string, unknown>)[h]
      if (raw === undefined) return { raw: null, status: 'missing' }
      if (hashJson(raw).toLowerCase() !== h) return { raw: null, status: 'hash-mismatch' }
      return { raw, status: 'ok' }
    },
  })
  const data = useMemo((): { content: T | null; status: BlobStatus } | undefined => {
    if (!q.data) return undefined
    if (q.data.status !== 'ok') return { content: null, status: q.data.status }
    const content = parse(q.data.raw)
    return content ? { content, status: 'ok' } : { content: null, status: 'invalid' }
  }, [q.data, parse])
  return { ...q, data }
}

export function randomNonce() {
  const b = new Uint8Array(12)
  crypto.getRandomValues(b)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}
