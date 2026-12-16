import { describe, expect, it } from 'vitest';
import {
  authenticatePrivateShard,
  buildVersionedExpirableNonce,
  fetchLiveCrossChainQuote,
  generateAgentEd25519Keypair,
  verifyLiveIntelTdxTee,
} from '../src/lib/nearConfidential';
import { evaluateAgentAction, type ConfidentialAgentPolicy } from '../src/lib/policyEngine';

const BASE_POLICY: ConfidentialAgentPolicy = {
  agentName: 'BNB Confidential Treasury Bot',
  confidential: true,
  frozen: false,
  actions: ['swap', 'limit_order', 'withdraw'],
  allowedAssets: ['BSC_USDT', 'BSC_BNB', 'BSC_USDC', 'NEAR'],
  dailyUsdBudget: 1000,
  spentTodayUsd: 100,
  maxDeviationBps: 150,
  timelockMs: 300_000,
  allowedDestinations: ['0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'],
};

describe('VeilAgent — NEAR Confidential Intents & Intel TDX Suite', () => {
  it('constructs valid 32-byte NEAR Intents Versioned Expirable Nonces', () => {
    const salt = new Uint8Array([0x25, 0x28, 0x12, 0xb3]);
    const { nonceBytes, nonceBase64 } = buildVersionedExpirableNonce(salt);
    expect(nonceBytes.length).toBe(32);
    expect(Array.from(nonceBytes.slice(0, 5))).toEqual([86, 40, 246, 198, 0]);
    expect(Array.from(nonceBytes.slice(5, 9))).toEqual([0x25, 0x28, 0x12, 0xb3]);
    expect(nonceBase64.length).toBe(44);
  });

  it('enforces owner-signed confidential policy: approves safe trade, blocks rogue drain/deviation/public shard', () => {
    const ok = evaluateAgentAction(BASE_POLICY, {
      id: '1', label: 'ok', action: 'swap', originAsset: 'BSC_USDT', destAsset: 'BSC_BNB',
      notionalUsd: 200, priceDeviationBps: 25, destination: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
      useConfidentialShard: true,
    });
    expect(ok.allowed).toBe(true);
    expect(ok.status).toBe('APPROVED_CONFIDENTIAL');
    expect(ok.remainingBudgetUsd).toBe(700);

    const rogue = evaluateAgentAction(BASE_POLICY, {
      id: '2', label: 'rogue', action: 'withdraw', originAsset: 'BSC_USDT', destAsset: 'BSC_USDT',
      notionalUsd: 5000, priceDeviationBps: 0, destination: '0xDeaDbeefdEAdbeefdEadbEEFdeadbeEFdEaDbeeF',
      useConfidentialShard: false,
    });
    expect(rogue.allowed).toBe(false);
    expect(rogue.status).toBe('REJECTED_BY_POLICY');
    expect(rogue.reasons.length).toBeGreaterThanOrEqual(3);

    const devBlocked = evaluateAgentAction(BASE_POLICY, {
      id: '3', label: 'dev', action: 'limit_order', originAsset: 'BSC_USDT', destAsset: 'BSC_BNB',
      notionalUsd: 100, priceDeviationBps: 500, destination: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
      useConfidentialShard: true,
    });
    expect(devBlocked.allowed).toBe(false);
  });

  it('cryptographically verifies LIVE Intel TDX hardware attestation from api.agentsonintents.com', async () => {
    const res = await verifyLiveIntelTdxTee();
    expect(res.checks.nonceEchoMatch).toBe(true);
    expect(res.checks.notaryKeysBindSigningAddress).toBe(true);
    expect(res.checks.reportDataSha256Match).toBe(true);
    expect(res.checks.tdxQuoteEmbedsReportData).toBe(true);
    expect(res.allPassed).toBe(true);
    expect(res.quoteBytesLen).toBeGreaterThan(2000);
  }, 25_000);

  it('authenticates LIVE against NEAR Private Shard (/v0/auth/authenticate + /v0/account/balances)', async () => {
    const kp = await generateAgentEd25519Keypair();
    const sess = await authenticatePrivateShard(kp);
    expect(sess.accessToken.split('.').length).toBe(3);
    expect(sess.jwtClaims.iss).toBe('private-bus');
    expect(sess.jwtClaims.account_id).toBe(kp.signerId);
    expect(Array.isArray(sess.privateBalances)).toBe(true);
  }, 25_000);

  it('fetches LIVE 1Click cross-chain quote for BSC USDT -> BSC BNB', async () => {
    const q = await fetchLiveCrossChainQuote('BSC_USDT', 'BSC_BNB', 100);
    expect(Number(q.amountOutFormatted)).toBeGreaterThan(0);
    expect(Number(q.amountOutUsd)).toBeGreaterThan(90);
  }, 25_000);
});
