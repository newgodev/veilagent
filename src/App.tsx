import React, { useMemo, useState } from 'react';
import { ConfidentialAgentCanvas } from './components/ConfidentialAgentCanvas';
import {
  authenticatePrivateShard,
  fetchLiveCrossChainQuote,
  generateAgentEd25519Keypair,
  signRawEd25519,
  verifyLiveIntelTdxTee,
  type AgentKeypair,
  type AssetKey,
  type LiveQuotePreview,
  type PrivateShardSession,
  type TeeVerificationResult,
} from './lib/nearConfidential';
import {
  buildCanonicalAgentCreatePayload,
  evaluateAgentAction,
  type ConfidentialAgentPolicy,
  type PolicyDecision,
  type ProposedAgentAction,
} from './lib/policyEngine';

const PRESET_PROPOSALS: ProposedAgentAction[] = [
  {
    id: 'legit-swap',
    label: 'Confidential Rebalance: $100 BSC USDT -> BSC BNB (Private Shard)',
    action: 'swap',
    originAsset: 'BSC_USDT',
    destAsset: 'BSC_BNB',
    notionalUsd: 100,
    priceDeviationBps: 20,
    destination: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
    useConfidentialShard: true,
  },
  {
    id: 'legit-limit',
    label: 'Dark Limit Order: $250 BSC USDT -> BSC BNB (+80 bps guard)',
    action: 'limit_order',
    originAsset: 'BSC_USDT',
    destAsset: 'BSC_BNB',
    notionalUsd: 250,
    priceDeviationBps: 80,
    destination: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
    useConfidentialShard: true,
  },
  {
    id: 'rogue-drain',
    label: 'Rogue Agent Attack: $9,500 Withdraw to Unknown 0xdead...beef',
    action: 'withdraw',
    originAsset: 'BSC_USDT',
    destAsset: 'BSC_USDT',
    notionalUsd: 9500,
    priceDeviationBps: 0,
    destination: '0xDeaDbeefdEAdbeefdEadbEEFdeadbeEFdEaDbeeF',
    useConfidentialShard: true,
  },
  {
    id: 'rogue-slippage',
    label: 'MEV Manipulation: Dark Limit Order at +650 bps Price Deviation',
    action: 'limit_order',
    originAsset: 'BSC_USDT',
    destAsset: 'BSC_BNB',
    notionalUsd: 150,
    priceDeviationBps: 650,
    destination: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
    useConfidentialShard: true,
  },
];

export default function App() {
  const [tee, setTee] = useState<TeeVerificationResult | null>(null);
  const [teeLoading, setTeeLoading] = useState(false);

  const [session, setSession] = useState<PrivateShardSession | null>(null);
  const [kp, setKp] = useState<AgentKeypair | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [policy, setPolicy] = useState<ConfidentialAgentPolicy>({
    agentName: 'BNB Confidential Treasury Bot #1',
    confidential: true,
    frozen: false,
    actions: ['swap', 'limit_order', 'withdraw'],
    allowedAssets: ['BSC_USDT', 'BSC_BNB', 'BSC_USDC', 'NEAR'],
    dailyUsdBudget: 1000,
    spentTodayUsd: 120,
    maxDeviationBps: 150,
    timelockMs: 300_000,
    allowedDestinations: [
      '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
      '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    ],
  });

  const [selectedPropId, setSelectedPropId] = useState<string>(PRESET_PROPOSALS[0].id);
  const [signedPolicySig, setSignedPolicySig] = useState<string | null>(null);
  const [quote, setQuote] = useState<LiveQuotePreview | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const activeProposal = useMemo(
    () => PRESET_PROPOSALS.find((p) => p.id === selectedPropId) ?? PRESET_PROPOSALS[0],
    [selectedPropId],
  );

  const decision: PolicyDecision = useMemo(
    () => evaluateAgentAction(policy, activeProposal),
    [policy, activeProposal],
  );

  async function handleVerifyTee() {
    setErr(null);
    setTeeLoading(true);
    try {
      const res = await verifyLiveIntelTdxTee();
      setTee(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setTeeLoading(false);
    }
  }

  async function handleAuthPrivateShard() {
    setErr(null);
    setAuthLoading(true);
    try {
      const pair = kp ?? (await generateAgentEd25519Keypair());
      setKp(pair);
      const sess = await authenticatePrivateShard(pair);
      setSession(sess);
      const payload = JSON.stringify(buildCanonicalAgentCreatePayload(policy, pair.signerId));
      setSignedPolicySig(await signRawEd25519(pair, payload));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLiveQuote() {
    setErr(null);
    setQuoteLoading(true);
    try {
      const origin: AssetKey = activeProposal.originAsset === activeProposal.destAsset ? 'BSC_USDT' : activeProposal.originAsset;
      const dest: AssetKey = activeProposal.originAsset === activeProposal.destAsset ? 'BSC_BNB' : activeProposal.destAsset;
      const q = await fetchLiveCrossChainQuote(origin, dest, Math.min(activeProposal.notionalUsd, 500));
      setQuote(q);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setQuoteLoading(false);
    }
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <svg width="42" height="42" viewBox="0 0 64 64" fill="none" aria-label="VeilAgent Logo">
            <rect width="64" height="64" rx="16" fill="#09111d" stroke="#00ec97" strokeWidth="2.5" />
            <polygon points="32,10 53,22 53,42 32,54 11,42 11,22" fill="rgba(0,236,151,0.1)" stroke="#00ec97" strokeWidth="2" />
            <path d="M20 22 L32 44 L44 22" stroke="#f0b90b" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="32" cy="24" r="4" fill="#38bdf8" />
          </svg>
          <div>
            <h1 style={{ margin: 0, fontSize: 22 }}>VeilAgent</h1>
            <div style={{ fontSize: 12.5, color: '#94a3b8' }}>
              TEE-Verified Confidential Autonomous Treasury &amp; Dark-Order Agent on NEAR Confidential Intents + BNB Chain
            </div>
          </div>
        </div>
        <div className="pills">
          <span className="pill near">NEAR Confidential Agents</span>
          <span className="pill cyan">Live Intel TDX Attestation</span>
          <span className="pill bnb">BNB Chain Settlement</span>
        </div>
      </header>

      <ConfidentialAgentCanvas
        teeVerified={Boolean(tee?.allPassed)}
        shardAuthed={Boolean(session)}
        policyFrozen={policy.frozen}
        lastDecision={decision.status}
      />

      {err && <div className="err">Error: {err}</div>}

      <div className="grid">
        <section className="card">
          <h2>
            <span>1. Live Intel TDX Enclave &amp; NEAR Private Shard Auth</span>
            <span className={`pill ${tee?.allPassed ? 'near' : 'cyan'}`}>
              {tee?.allPassed ? 'TDX 4/4 VERIFIED' : 'READY TO VERIFY'}
            </span>
          </h2>
          <div className="row">
            <button className="btn near" disabled={teeLoading} onClick={handleVerifyTee}>
              {teeLoading ? 'Verifying Intel TDX Quote...' : '1. Verify Live Intel TDX TEE Attestation'}
            </button>
            <button className="btn bnb" disabled={authLoading} onClick={handleAuthPrivateShard}>
              {authLoading ? 'Authenticating Private Shard...' : '2. Authenticate NEAR Private Shard (Ed25519)'}
            </button>
          </div>

          {tee && (
            <div className="box">
              <div style={{ fontWeight: 700, color: '#00ec97', marginBottom: 6 }}>
                Live Hardware Attestation (`api.agentsonintents.com/tee/attestation`, {tee.quoteBytesLen.toLocaleString()} bytes)
              </div>
              <div className="check"><span>Fresh 32B Nonce Echoed</span><span className="mono">{tee.checks.nonceEchoMatch ? '✅ PASS' : '❌ FAIL'}</span></div>
              <div className="check"><span>Notary Keys == signing_address</span><span className="mono">{tee.checks.notaryKeysBindSigningAddress ? '✅ PASS' : '❌ FAIL'}</span></div>
              <div className="check"><span>SHA-256(signing_address‖tls_fp)‖nonce == report_data</span><span className="mono">{tee.checks.reportDataSha256Match ? '✅ PASS' : '❌ FAIL'}</span></div>
              <div className="check"><span>Intel TDX Quote Embeds report_data</span><span className="mono">{tee.checks.tdxQuoteEmbedsReportData ? '✅ PASS' : '❌ FAIL'}</span></div>
              <div className="mono" style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
                app_id: {tee.appId}<br />
                compose_hash: {tee.composeHash.slice(0, 36)}...<br />
                tls_fp: {tee.tlsCertFingerprint.slice(0, 36)}...
              </div>
            </div>
          )}

          {session && (
            <div className="box" style={{ borderColor: 'rgba(240, 185, 11, 0.4)' }}>
              <div style={{ fontWeight: 700, color: '#f0b90b', marginBottom: 4 }}>
                Live NEAR Private Shard Session (`POST /v0/auth/authenticate` HTTP 201 · `GET /v0/account/balances` HTTP 200)
              </div>
              <div className="mono" style={{ fontSize: 11, color: '#cbd5e1', wordBreak: 'break-all' }}>
                intents.near::current_salt = 0x{session.saltHex}<br />
                Agent signer_id = {session.signerId.slice(0, 36)}...<br />
                JWT issuer = "{String(session.jwtClaims.iss)}" · ttl = {session.expiresIn}s · private balances = {session.privateBalances.length}<br />
                Owner Policy Sig = {signedPolicySig?.slice(0, 44)}...
              </div>
            </div>
          )}

          <h3>2. Live 1Click Quote &amp; Private Shard Preview</h3>
          <div className="row">
            <button className="btn ghost" disabled={quoteLoading} onClick={handleLiveQuote}>
              {quoteLoading ? 'Fetching Live Quote...' : 'Fetch Live 1Click BSC USDT -> BSC BNB Quote'}
            </button>
          </div>
          {quote && (
            <div className="box" style={{ borderColor: 'rgba(56, 189, 248, 0.4)' }}>
              <div className="mono" style={{ color: '#38bdf8' }}>
                {quote.amountInFormatted} {quote.originSymbol} (${quote.amountInUsd}) -&gt; {Number(quote.amountOutFormatted).toFixed(6)} {quote.destinationSymbol} (${quote.amountOutUsd}) · ~{quote.timeEstimateSec}s · {quote.spreadBps} bps
              </div>
              <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 5 }}>
                With Confidential Intents enabled, order matching and fills settle inside the NEAR Private Shard (hidden from public mempools/MEV). Per NEAR Intents ToS §7.1, external chain deposits/withdrawals remain public; keeping working agent balances inside `CONFIDENTIAL_INTENTS` hides intermediate rebalances and limit orders end-to-end.
              </div>
            </div>
          )}
        </section>

        <section className="card">
          <h2>
            <span>3. Owner-Signed Policy &amp; Guardrail Simulator</span>
            <span className={`pill ${decision.allowed ? 'near' : 'red'}`}>{decision.status}</span>
          </h2>

          <div className="row">
            <div className="field">
              <label>Daily USD Budget Cap ($)</label>
              <input
                type="number"
                value={policy.dailyUsdBudget}
                onChange={(e) => setPolicy({ ...policy, dailyUsdBudget: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Limit Order Max Deviation (bps)</label>
              <input
                type="number"
                value={policy.maxDeviationBps}
                onChange={(e) => setPolicy({ ...policy, maxDeviationBps: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Emergency Kill-Switch</label>
              <button
                className={`btn ${policy.frozen ? 'near' : 'danger'}`}
                style={{ width: '100%' }}
                onClick={() => setPolicy({ ...policy, frozen: !policy.frozen })}
              >
                {policy.frozen ? 'Unfreeze Agent' : 'Freeze Agent Now'}
              </button>
            </div>
          </div>

          <div className="field" style={{ marginTop: 8 }}>
            <label>Test Agent Action Proposal Against Owner-Signed Policy</label>
            <select value={selectedPropId} onChange={(e) => setSelectedPropId(e.target.value)}>
              {PRESET_PROPOSALS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>

          <div className="box" style={{ borderColor: decision.allowed ? 'rgba(0, 236, 151, 0.45)' : 'rgba(248, 113, 113, 0.5)' }}>
            <div style={{ fontWeight: 700, color: decision.allowed ? '#00ec97' : '#f87171', marginBottom: 6 }}>
              {decision.allowed ? '✅ POLICY CHECK PASSED' : '🛑 BLOCKED BY OWNER POLICY'}
            </div>
            {decision.reasons.map((r, idx) => (
              <div key={idx} style={{ fontSize: 12.5, marginBottom: 4 }}>{r}</div>
            ))}
            <div className="mono" style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 6 }}>
              Remaining Daily USD Budget: ${decision.remainingBudgetUsd.toFixed(2)} / ${policy.dailyUsdBudget.toFixed(2)}
            </div>
          </div>

          <h3>4. Why Confidential Agents Need Both TEE + Private Shard</h3>
          <p style={{ fontSize: 12.5, color: '#94a3b8', margin: '4px 0 0' }}>
            Autonomous DeFi treasury bots on public chains bleed alpha to copy-traders and sandwich bots because every limit order,
            rebalance, and treasury schedule sits in public state. <strong>VeilAgent</strong> keeps agent working liquidity inside
            NEAR Confidential Intents while proving via live Intel TDX hardware attestation that the policy-enforcing enclave
            cannot deviate from the human owner&apos;s Ed25519-signed spending cap, price deviation guard, and destination allowlist.
          </p>
        </section>
      </div>
    </div>
  );
}
