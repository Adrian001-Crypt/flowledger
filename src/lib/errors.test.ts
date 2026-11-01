import { describe, expect, it } from 'vitest'
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, encodeErrorResult } from 'viem'
import { flowEscrowAbi } from '../shared/abis.generated'
import { describeTxError } from './errors'
import { toCsv } from './csv'

describe('describeTxError', () => {
  it('maps wallet rejection to a recoverable message', () => {
    const err = new BaseError('wrapped', { cause: new UserRejectedRequestError(new Error('User rejected the request.')) })
    expect(describeTxError(err).kind).toBe('rejected')
  })
  it('maps contract custom errors to human text', () => {
    const data = encodeErrorResult({ abi: flowEscrowAbi, errorName: 'NotPayer' })
    const revert = new ContractFunctionRevertedError({ abi: flowEscrowAbi, data, functionName: 'approveMilestone' })
    const err = new BaseError('call failed', { cause: revert })
    const d = describeTxError(err)
    expect(d.kind).toBe('revert')
    expect(d.message).toMatch(/Only the project payer/)
  })
})

describe('toCsv', () => {
  it('escapes quotes/commas and neutralizes formula injection', () => {
    const csv = toCsv([{ a: 'x,y', b: 'say "hi"', c: '=HYPERLINK("evil")', d: 5 }])
    expect(csv.split('\n')[1]).toBe(`"x,y","say ""hi""","'=HYPERLINK(""evil"")",5`)
  })
})
