export const NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
export const ONECLICK_API_URL = 'https://1click.chaindefuser.com/v0';
export const AGENT_TEE_API_URL = 'https://api.agentsonintents.com';

const B58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const VERSIONED_MAGIC_PREFIX = [86, 40, 246, 198, 0] as const; // 0x56 0x28 0xf6 0xc6 + version 0

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error('Invalid hex length');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  let num = BigInt('0x' + bytesToHex(bytes));
  let out = '';
  while (num > 0n) {
    out = B58_ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  for (const b of bytes) {
    if (b === 0) out = '1' + out;
    else break;
  }
  return out;
}

export function randomHex(byteLen = 32): string {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

/**
 * Fetches live 4-byte current_salt from intents.near on NEAR Mainnet RPC.
 */
export async function fetchIntentsCurrentSalt(fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
  const r = await fetchImpl(NEAR_RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'query',
      params: {
        request_type: 'call_function',
        finality: 'final',
        account_id: 'intents.near',
        method_name: 'current_salt',
        args_base64: 'e30=',
      },
    }),
  });
  if (!r.ok) throw new Error(`NEAR RPC current_salt failed (HTTP ${r.status})`);
  const j = (await r.json()) as { result?: { result?: number[] } };
  const rawBytes = j.result?.result;
  if (!rawBytes) throw new Error('Missing result from intents.near::current_salt');
  const saltHex = JSON.parse(new TextDecoder().decode(new Uint8Array(rawBytes))) as string;
  const salt = hexToBytes(saltHex);
  if (salt.length !== 4) throw new Error(`Unexpected salt length: ${salt.length}`);
  return salt;
}

/**
 * Builds an official 32-byte NEAR Intents Versioned Expirable Nonce:
 * [4B magic 0x5628f6c6][1B version=0][4B salt][8B LE u64 deadline_ns][8B LE i64 start_ns][7B random]
 */
export function buildVersionedExpirableNonce(
  salt: Uint8Array,
  nowMs = Date.now(),
  ttlMs = 5 * 60 * 1000,
): { nonceBase64: string; deadlineIso: string; nonceBytes: Uint8Array } {
  if (salt.length !== 4) throw new Error('Salt must be exactly 4 bytes');
  const deadlineMs = nowMs + ttlMs;
  const buf = new Uint8Array(32);
  const view = new DataView(buf.buffer);
  buf.set(VERSIONED_MAGIC_PREFIX, 0);
  buf.set(salt, 5);
  view.setBigUint64(9, BigInt(deadlineMs) * 1_000_000n, true);
  view.setBigInt64(17, BigInt(nowMs) * 1_000_000n, true);
  const rand = new Uint8Array(7);
  crypto.getRandomValues(rand);
  buf.set(rand, 25);
  return {
    nonceBase64: bytesToBase64(buf),
    deadlineIso: new Date(deadlineMs).toISOString(),
    nonceBytes: buf,
  };
}

export interface AgentKeypair {
  signerId: string;
  publicKeyB58: string;
  publicKeyRaw: Uint8Array;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
}

export async function generateAgentEd25519Keypair(): Promise<AgentKeypair> {
  const kp = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  return {
    signerId: bytesToHex(pubRaw),
    publicKeyB58: `ed25519:${bytesToBase58(pubRaw)}`,
    publicKeyRaw: pubRaw,
    privateKey: kp.privateKey,
    publicKey: kp.publicKey,
  };
}

export async function signRawEd25519(kp: AgentKeypair, payload: string): Promise<string> {
  const sigBuf = await crypto.subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode(payload));
  return `ed25519:${bytesToBase58(new Uint8Array(sigBuf))}`;
}

export interface PrivateShardSession {
  signerId: string;
  publicKeyB58: string;
  saltHex: string;
  accessToken: string;
  expiresIn: number;
  jwtClaims: Record<string, unknown>;
  privateBalances: Array<{ tokenId: string; available: string; source: string }>;
}

/**
 * End-to-end LIVE cryptographic authentication against NEAR Private Shard (1Click API):
 * 1) Reads intents.near::current_salt from NEAR Mainnet RPC
 * 2) Builds 32-byte VersionedNonce & signs raw_ed25519 auth intent
 * 3) Exchanges signature at POST /v0/auth/authenticate for private-bus JWT accessToken
 * 4) Queries private shard balances at GET /v0/account/balances
 */
export async function authenticatePrivateShard(
  kp: AgentKeypair,
  fetchImpl: typeof fetch = fetch,
): Promise<PrivateShardSession> {
  const salt = await fetchIntentsCurrentSalt(fetchImpl);
  const { nonceBase64, deadlineIso } = buildVersionedExpirableNonce(salt);
  const payload = JSON.stringify({
    signer_id: kp.signerId,
    verifying_contract: 'intents.near',
    deadline: deadlineIso,
    nonce: nonceBase64,
    intents: [],
  });
  const signature = await signRawEd25519(kp, payload);

  const authResp = await fetchImpl(`${ONECLICK_API_URL}/auth/authenticate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      signedData: {
        standard: 'raw_ed25519',
        payload,
        public_key: kp.publicKeyB58,
        signature,
      },
    }),
  });

  if (!authResp.ok) {
    const errTxt = await authResp.text().catch(() => '');
    throw new Error(`Private Shard /v0/auth/authenticate failed (HTTP ${authResp.status}): ${errTxt.slice(0, 200)}`);
  }

  const authJson = (await authResp.json()) as { accessToken: string; expiresIn: number };
  const payloadB64 = authJson.accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (payloadB64.length % 4)) % 4);
  const jwtClaims = JSON.parse(new TextDecoder().decode(base64ToBytes(payloadB64 + pad))) as Record<string, unknown>;

  const balResp = await fetchImpl(`${ONECLICK_API_URL}/account/balances`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${authJson.accessToken}` },
  });
  if (!balResp.ok) {
    throw new Error(`Private Shard /v0/account/balances failed (HTTP ${balResp.status})`);
  }
  const balJson = (await balResp.json()) as { balances?: Array<{ tokenId: string; available: string; source: string }> };

  return {
    signerId: kp.signerId,
    publicKeyB58: kp.publicKeyB58,
    saltHex: bytesToHex(salt),
    accessToken: authJson.accessToken,
    expiresIn: authJson.expiresIn,
    jwtClaims,
    privateBalances: balJson.balances ?? [],
  };
}

export interface TeeVerificationResult {
  appId: string;
  composeHash: string;
  osImageHash: string;
  mrAggregated: string;
  requestNonce: string;
  tlsCertFingerprint: string;
  signingAddress: string;
  logKey: string;
  notaryKey: string;
  quoteBytesLen: number;
  checks: {
    nonceEchoMatch: boolean;
    notaryKeysBindSigningAddress: boolean;
    reportDataSha256Match: boolean;
    tdxQuoteEmbedsReportData: boolean;
  };
  allPassed: boolean;
  checkpointPreview: string;
}

function extractNotaryKey32Hex(keySpec: string): string {
  const b64 = keySpec.split('+').slice(2).join('+');
  const raw = base64ToBytes(b64);
  return bytesToHex(raw.slice(raw.length - 32));
}

/**
 * Live cryptographic verifier for NEAR Confidential Agents Intel TDX Enclave:
 * Verifies exact Step 5 equations from https://docs.near-intents.org/integration/agent-api/tee.md:
 *   1) raw32(log_key) || raw32(notary_key) === signing_address
 *   2) SHA-256(signing_address || tls_cert_fingerprint) || request_nonce === report_data
 *   3) request_nonce === our fresh 32-byte CSPRNG nonce
 *   4) Intel TDX binary quote (attestation) embeds report_data verbatim
 */
export async function verifyLiveIntelTdxTee(fetchImpl: typeof fetch = fetch): Promise<TeeVerificationResult> {
  const nonce = randomHex(32);
  const [infoResp, attResp, notaryResp] = await Promise.all([
    fetchImpl(`${AGENT_TEE_API_URL}/tee/info`, { headers: { Accept: 'application/json' } }),
    fetchImpl(`${AGENT_TEE_API_URL}/tee/attestation?nonce=${nonce}`, { headers: { Accept: 'application/json' } }),
    fetchImpl(`${AGENT_TEE_API_URL}/tee/notary`, { headers: { Accept: 'application/json' } }),
  ]);

  if (!infoResp.ok) throw new Error(`/tee/info HTTP ${infoResp.status}`);
  if (!attResp.ok) throw new Error(`/tee/attestation HTTP ${attResp.status}`);
  if (!notaryResp.ok) throw new Error(`/tee/notary HTTP ${notaryResp.status}`);

  const info = (await infoResp.json()) as Record<string, string>;
  const att = (await attResp.json()) as Record<string, string>;
  const notary = (await notaryResp.json()) as { checkpoint?: unknown };

  const nonceEchoMatch = att.request_nonce === nonce;
  const notaryKeysBindSigningAddress =
    extractNotaryKey32Hex(att.log_key) + extractNotaryKey32Hex(att.notary_key) === att.signing_address;

  const preimage = hexToBytes(att.signing_address + att.tls_cert_fingerprint);
  const digest = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', preimage as BufferSource)));
  const reportDataSha256Match = `${digest}${nonce}` === att.report_data;
  const tdxQuoteEmbedsReportData = att.attestation.toLowerCase().includes(att.report_data.toLowerCase());

  const checks = {
    nonceEchoMatch,
    notaryKeysBindSigningAddress,
    reportDataSha256Match,
    tdxQuoteEmbedsReportData,
  };

  return {
    appId: info.app_id ?? '',
    composeHash: info.compose_hash ?? '',
    osImageHash: info.os_image_hash ?? '',
    mrAggregated: info.mr_aggregated ?? '',
    requestNonce: nonce,
    tlsCertFingerprint: att.tls_cert_fingerprint,
    signingAddress: att.signing_address,
    logKey: att.log_key,
    notaryKey: att.notary_key,
    quoteBytesLen: Math.floor(att.attestation.length / 2),
    checks,
    allPassed: Object.values(checks).every(Boolean),
    checkpointPreview: JSON.stringify(notary.checkpoint ?? '').slice(0, 140),
  };
}

export interface LiveQuotePreview {
  originSymbol: string;
  destinationSymbol: string;
  amountInFormatted: string;
  amountInUsd: string;
  amountOutFormatted: string;
  amountOutUsd: string;
  timeEstimateSec: number;
  spreadBps: number;
}

export const SUPPORTED_ASSETS = {
  BSC_USDT: {
    symbol: 'BSC USDT',
    assetId: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near',
    decimals: 18,
  },
  BSC_BNB: {
    symbol: 'BSC BNB',
    assetId: 'nep141:bnb.omdep.near',
    decimals: 18,
  },
  BSC_USDC: {
    symbol: 'BSC USDC',
    assetId: 'nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near',
    decimals: 18,
  },
  NEAR: {
    symbol: 'NEAR',
    assetId: 'nep141:wrap.near',
    decimals: 24,
  },
} as const;

export type AssetKey = keyof typeof SUPPORTED_ASSETS;

export async function fetchLiveCrossChainQuote(
  originKey: AssetKey,
  destKey: AssetKey,
  amountHuman: number,
  recipientBsc = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  refundBsc = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
  fetchImpl: typeof fetch = fetch,
): Promise<LiveQuotePreview> {
  const origin = SUPPORTED_ASSETS[originKey];
  const dest = SUPPORTED_ASSETS[destKey];
  const scale = 10n ** BigInt(origin.decimals - 6);
  const amountSmallest = (BigInt(Math.round(amountHuman * 1_000_000)) * scale).toString();
  const isNearDest = destKey === 'NEAR';
  const isNearOrig = originKey === 'NEAR';

  const r = await fetchImpl(`${ONECLICK_API_URL}/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      dry: true,
      swapType: 'EXACT_INPUT',
      slippageTolerance: 100,
      originAsset: origin.assetId,
      depositType: 'ORIGIN_CHAIN',
      destinationAsset: dest.assetId,
      amount: amountSmallest,
      refundTo: isNearOrig ? 'intents.near' : refundBsc,
      refundType: 'ORIGIN_CHAIN',
      recipient: isNearDest ? 'intents.near' : recipientBsc,
      recipientType: 'DESTINATION_CHAIN',
      deadline: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    }),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`1Click quote failed (HTTP ${r.status}): ${t.slice(0, 180)}`);
  }
  const data = (await r.json()) as {
    quote?: {
      amountInFormatted?: string;
      amountInUsd?: string;
      amountOutFormatted?: string;
      amountOutUsd?: string;
      timeEstimate?: number;
    };
  };
  const q = data.quote ?? {};
  const inUsd = Number(q.amountInUsd ?? 0);
  const outUsd = Number(q.amountOutUsd ?? 0);
  const spreadBps = inUsd > 0 ? Math.max(0, Math.round(((inUsd - outUsd) / inUsd) * 10_000)) : 0;

  return {
    originSymbol: origin.symbol,
    destinationSymbol: dest.symbol,
    amountInFormatted: q.amountInFormatted ?? String(amountHuman),
    amountInUsd: inUsd.toFixed(2),
    amountOutFormatted: q.amountOutFormatted ?? '0',
    amountOutUsd: outUsd.toFixed(2),
    timeEstimateSec: Number(q.timeEstimate ?? 120),
    spreadBps,
  };
}
