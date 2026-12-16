import { SUPPORTED_ASSETS, type AssetKey } from './nearConfidential';

export type AgentActionType = 'swap' | 'limit_order' | 'transfer' | 'withdraw';

export interface ConfidentialAgentPolicy {
  agentName: string;
  confidential: true;
  frozen: boolean;
  actions: AgentActionType[];
  allowedAssets: AssetKey[];
  dailyUsdBudget: number;
  spentTodayUsd: number;
  maxDeviationBps: number;
  timelockMs: number;
  allowedDestinations: string[];
}

export interface ProposedAgentAction {
  id: string;
  label: string;
  action: AgentActionType;
  originAsset: AssetKey;
  destAsset: AssetKey;
  notionalUsd: number;
  priceDeviationBps: number;
  destination: string;
  useConfidentialShard: boolean;
}

export interface PolicyDecision {
  allowed: boolean;
  status: 'APPROVED_CONFIDENTIAL' | 'QUEUED_TIMELOCK' | 'REJECTED_BY_POLICY';
  reasons: string[];
  remainingBudgetUsd: number;
}

export function evaluateAgentAction(
  policy: ConfidentialAgentPolicy,
  proposal: ProposedAgentAction,
): PolicyDecision {
  const reasons: string[] = [];

  if (policy.frozen) {
    reasons.push('EMERGENCY_FREEZE: Agent is frozen by owner kill-switch.');
  }
  if (!proposal.useConfidentialShard && policy.confidential) {
    reasons.push('CONFIDENTIAL_ONLY: Policy requires NEAR Private Shard settlement (legacy public shard blocked).');
  }
  if (!policy.actions.includes(proposal.action)) {
    reasons.push(`ACTION_DENIED: "${proposal.action}" is not enabled in owner-signed policy actions.`);
  }
  if (!policy.allowedAssets.includes(proposal.originAsset) || !policy.allowedAssets.includes(proposal.destAsset)) {
    reasons.push(`ASSET_DENIED: Pair ${proposal.originAsset}/${proposal.destAsset} outside allowed asset list.`);
  }
  if (policy.spentTodayUsd + proposal.notionalUsd > policy.dailyUsdBudget) {
    reasons.push(
      `BUDGET_EXCEEDED: $${proposal.notionalUsd.toFixed(2)} exceeds remaining daily USD cap ($${Math.max(0, policy.dailyUsdBudget - policy.spentTodayUsd).toFixed(2)}).`,
    );
  }
  if (proposal.action === 'limit_order' && proposal.priceDeviationBps > policy.maxDeviationBps) {
    reasons.push(
      `DEVIATION_GUARD: Limit order deviation ${proposal.priceDeviationBps} bps > policy limit_order.max_deviation_bps (${policy.maxDeviationBps} bps).`,
    );
  }
  const normAllowed = new Set(policy.allowedDestinations.map((d) => d.trim().toLowerCase()).filter(Boolean));
  if (
    (proposal.action === 'withdraw' || proposal.action === 'transfer') &&
    !normAllowed.has(proposal.destination.trim().toLowerCase())
  ) {
    reasons.push(`DESTINATION_BLOCKED: ${proposal.destination} is not in owner destination allowlist.`);
  }

  if (reasons.length > 0) {
    return {
      allowed: false,
      status: 'REJECTED_BY_POLICY',
      reasons,
      remainingBudgetUsd: Math.max(0, policy.dailyUsdBudget - policy.spentTodayUsd),
    };
  }

  const remainingBudgetUsd = Math.max(0, policy.dailyUsdBudget - (policy.spentTodayUsd + proposal.notionalUsd));
  if (proposal.action === 'withdraw' && policy.timelockMs > 0) {
    return {
      allowed: true,
      status: 'QUEUED_TIMELOCK',
      reasons: [`Passed all policy guards; queued for ${Math.round(policy.timelockMs / 1000)}s owner review timelock.`],
      remainingBudgetUsd,
    };
  }

  return {
    allowed: true,
    status: 'APPROVED_CONFIDENTIAL',
    reasons: ['All owner-signed Confidential Intents policy invariants satisfied inside attested Intel TDX VM.'],
    remainingBudgetUsd,
  };
}

export function buildCanonicalAgentCreatePayload(policy: ConfidentialAgentPolicy, ownerSignerId: string) {
  return {
    type: 'agent_create',
    owner: ownerSignerId,
    policy: {
      name: policy.agentName,
      confidential: policy.confidential,
      actions: policy.actions,
      assets: policy.allowedAssets.map((k) => SUPPORTED_ASSETS[k].assetId),
      budget: { period: 'daily', max_usd: policy.dailyUsdBudget },
      limit_order: { max_deviation_bps: policy.maxDeviationBps },
      destinations: { mode: 'only', addresses: policy.allowedDestinations },
      timelock_ms: policy.timelockMs,
    },
  };
}
