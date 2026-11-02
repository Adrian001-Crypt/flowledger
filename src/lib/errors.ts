import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, WaitForTransactionReceiptTimeoutError } from 'viem'

/** Human messages for contract custom errors (names match the Solidity sources). */
const CONTRACT_ERRORS: Record<string, string> = {
  InvalidParams: 'The contract rejected these parameters. Check addresses, amounts and dates.',
  NotPayer: 'Only the project payer (client wallet) can do this.',
  NotPayee: 'Only the project payee wallet can do this.',
  NotParty: 'Only the payer or payee of this project can do this.',
  BadStatus: 'The project is not in a state that allows this action. Refresh and try again.',
  BadMilestoneStatus: 'This milestone is not in a state that allows this action. It may already have been processed.',
  Overfunded: 'This deposit would exceed what the unpaid milestones need.',
  NotCovered: 'Escrow does not yet cover this milestone (and earlier unpaid milestones). The client needs to deposit more.',
  TooEarly: 'Too early: the required waiting period has not passed yet.',
  TooLate: 'Too late: the release time has passed, so this can no longer be cancelled.',
  AlreadyDelivered: 'This milestone was delivered at least once, so it cannot be reclaimed unilaterally. Use a mutual settlement.',
  AmountMismatch: 'Settlement amounts must add up exactly to the escrow currently held. Escrow may have changed — create a new offer.',
  Expired: 'The window for this action has expired.',
  BadSignature: 'The counterparty signature is invalid, for different amounts, or was revoked.',
  TransferMismatch: 'The token transferred a different amount than requested.',
  ZeroAddress: 'A recipient address is the zero address.',
  DuplicateRecipient: 'The same address appears more than once.',
  BpsNotTotal: 'Shares must add up to exactly 100%.',
  ShareTooSmall: 'The amount is too small: a recipient would receive 0.',
  ERC20InsufficientBalance: 'Insufficient USDC balance.',
  ERC20InsufficientAllowance: 'USDC allowance is too low. Approve first.',
}

export type TxErrorKind = 'rejected' | 'revert' | 'network' | 'timeout' | 'unknown'

/**
 * True only for an explicit wallet rejection (EIP-1193 code 4001, typed by viem). This is the one
 * wallet error that proves nothing was broadcast; message text is never used for that decision.
 */
export function isUserRejection(err: unknown): boolean {
  if (err instanceof BaseError) return !!err.walk((e) => e instanceof UserRejectedRequestError || (e as { code?: unknown }).code === 4001)
  return (err as { code?: unknown } | null)?.code === 4001
}

export function describeTxError(err: unknown): { kind: TxErrorKind; message: string } {
  if (err instanceof BaseError) {
    if (err.walk((e) => e instanceof UserRejectedRequestError) || /user rejected|denied/i.test(err.message)) {
      return { kind: 'rejected', message: 'You rejected the request in your wallet. Nothing was sent.' }
    }
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError)
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName
      if (name && CONTRACT_ERRORS[name]) return { kind: 'revert', message: CONTRACT_ERRORS[name] }
      return { kind: 'revert', message: revert.reason ?? revert.shortMessage }
    }
    if (err.walk((e) => e instanceof WaitForTransactionReceiptTimeoutError)) {
      return {
        kind: 'timeout',
        message:
          'The transaction was sent but has not confirmed yet. It may still confirm, or it may have been dropped (for example a fee below the network minimum). Check the transaction link in the explorer before retrying, so you do not pay twice.',
      }
    }
    if (/fetch|network|timeout|HTTP request failed/i.test(err.message)) {
      return { kind: 'network', message: 'Could not reach the RPC endpoint. Check your connection and try again.' }
    }
    return { kind: 'unknown', message: err.shortMessage }
  }
  return { kind: 'unknown', message: err instanceof Error ? err.message : String(err) }
}
