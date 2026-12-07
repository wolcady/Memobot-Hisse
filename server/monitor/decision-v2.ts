export type TerminalOutcome = 'TARGET' | 'STOP' | 'TIMEOUT'
export interface DecisionV2Input {
  tracking: boolean
  terminal: TerminalOutcome | null
  terminalOrderUnknown: boolean
  criticalDataReady: boolean
  invalidated: boolean
  riskVeto: boolean
  confirmedBuy: boolean
  confirmedSell: boolean
  eligible: boolean
  fundamentalRejected?: boolean
  policyPending?: boolean
  previousEpisode: 'NONE' | 'OPEN' | 'CLOSED'
  freshSetup: boolean
}

export function decisionV2(input: DecisionV2Input) {
  const signals = [input.riskVeto ? 'RISK_VETO' : null,
    input.confirmedBuy && input.confirmedSell ? 'SIGNAL_CONFLICT' : null,
    input.fundamentalRejected ? 'FUNDAMENTAL_FILTER' : null,
    !input.criticalDataReady ? 'CRITICAL_DATA_UNAVAILABLE' : null,
    input.policyPending ? 'POLICY_PENDING' : null,
    input.previousEpisode === 'CLOSED' && !input.freshSetup ? 'FRESH_SETUP_REQUIRED' : null].filter(reason => reason !== null)
  const result = <Action extends string, Reason extends string>(action: Action, reason: Reason) =>
    ({ action, reason, supporting: signals.filter(item => item !== reason) })
  if (input.tracking && input.terminalOrderUnknown) return result('AMBIGUOUS', 'BARRIER_ORDER_UNKNOWN')
  if (input.tracking && input.terminal) return result(input.terminal, 'TERMINAL_CONFIRMED')
  if (input.tracking && input.invalidated) return result('EXIT', 'SETUP_INVALIDATED')
  if (input.fundamentalRejected && !input.tracking && input.previousEpisode !== 'OPEN') {
    return result('WAIT', 'FUNDAMENTAL_FILTER')
  }
  if (!input.criticalDataReady) return result('WAIT_DATA', 'CRITICAL_DATA_UNAVAILABLE')
  if (input.riskVeto) return result('WAIT', 'RISK_VETO')
  if (input.confirmedBuy && input.confirmedSell) return result('WAIT', 'SIGNAL_CONFLICT')
  if (input.tracking || input.previousEpisode === 'OPEN') return result('CONTINUE', 'SAME_OPEN_EPISODE')
  if (input.policyPending && input.confirmedBuy) return result('WAIT', 'POLICY_PENDING')
  if (!input.confirmedBuy || !input.eligible) return result('WAIT', 'ENTRY_RULE_NOT_MET')
  if (input.previousEpisode === 'CLOSED' && !input.freshSetup) return result('WAIT', 'FRESH_SETUP_REQUIRED')
  return result('BUY_CANDIDATE', input.previousEpisode === 'CLOSED' ? 'REENTRY_CONFIRMED' : 'FIRST_SETUP')
}
