import { describe, expect, it } from 'vitest'
import { deliveryFor, metadataError, parseMemoMetadata, parseProjectMetadata } from '../metadata'

const payee = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const delivery = { kind: 'flowledger.delivery/v1', projectId: '7', milestoneIndex: 1, note: 'done', links: ['https://example.com/a'], submittedBy: payee, nonce: 'n1' }

describe('metadata schemas', () => {
  it('accepts what the app writes', () => {
    expect(parseProjectMetadata({ kind: 'flowledger.project/v1', name: 'P', description: '', milestones: [{ title: 'M1' }] })).not.toBeNull()
    expect(parseMemoMetadata({ kind: 'flowledger.memo/v1', title: 'Split', projectId: '3', category: 'split' })).not.toBeNull()
    expect(metadataError({ kind: 'flowledger.rejection/v1', reason: 'r', nonce: 'x' })).toBeNull()
  })
  it.each([
    ['missing milestones', { kind: 'flowledger.project/v1', name: 'P', description: '' }],
    ['null', null],
    ['wrong kind', { kind: 'flowledger.memo/v1', name: 'P', description: '', milestones: [] }],
    ['object as name', { kind: 'flowledger.project/v1', name: { x: 1 }, description: '', milestones: [] }],
    ['milestone without title', { kind: 'flowledger.project/v1', name: 'P', description: '', milestones: [{}] }],
    ['extra field', { kind: 'flowledger.project/v1', name: 'P', description: '', milestones: [], html: '<b>' }],
  ])('rejects a project with %s', (_, v) => expect(parseProjectMetadata(v)).toBeNull())
  it('rejects memos with a non-numeric project id', () => {
    expect(parseMemoMetadata({ kind: 'flowledger.memo/v1', title: 't', projectId: '1e9' })).toBeNull()
    expect(parseMemoMetadata({ kind: 'flowledger.memo/v1', title: 't', projectId: '0x10' })).toBeNull()
  })
  it('only shows a delivery that belongs to this milestone and payee, with http(s) links', () => {
    const ctx = { projectId: 7n, milestoneIndex: 1, payee }
    expect(deliveryFor(delivery, ctx)).not.toBeNull()
    expect(deliveryFor({ ...delivery, milestoneIndex: 0 }, ctx)).toBeNull()
    expect(deliveryFor({ ...delivery, projectId: '8' }, ctx)).toBeNull()
    expect(deliveryFor({ ...delivery, submittedBy: '0x90F79bf6EB2c4f870365E785982E1f101E93b906' }, ctx)).toBeNull()
    expect(deliveryFor({ ...delivery, links: ['javascript:alert(1)'] }, ctx)).toBeNull()
    expect(deliveryFor({ ...delivery, links: 'https://example.com' }, ctx)).toBeNull()
  })
})
