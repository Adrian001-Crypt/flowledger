import { describe, expect, it } from 'vitest'
import { metadataError } from '../metadata'

describe('metadataError kind lookup', () => {
  it('rejects Object.prototype names instead of resolving them', () => {
    for (const kind of Object.getOwnPropertyNames(Object.prototype)) expect(metadataError({ kind })).toBe('unsupported metadata kind')
  })
})
