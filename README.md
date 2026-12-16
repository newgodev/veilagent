# VeilAgent — TEE-Verified Confidential BNB Treasury Agent (NEAR Confidential Intents)

Built for the **BNB Chain Privacy Hackathon — NEAR Intents (`Confidential Intents` · Nomination: Confidential Agents)**.

- **Live Web App:** https://newgodev.github.io/veilagent/
- **Repository:** https://github.com/newgodev/veilagent

## Problem
Autonomous treasury, payroll, and trading agents on public chains expose their exact limit prices, rebalancing schedules, and treasury balances in public mempools — inviting front-running, sandwiching, and competitor alpha extraction.

## Solution
**VeilAgent** combines **NEAR Confidential Intents** (private shard settlement) with **live browser cryptographic verification of the NEAR Intents Agent API's Intel TDX TEE enclave**:
1. **Live Intel TDX Hardware Attestation Verifier:** Fetches fresh quotes from `https://api.agentsonintents.com/tee/attestation?nonce=<64-hex>`, `/tee/info`, and `/tee/notary`, and verifies all 4 cryptographic bindings directly in browser WebCrypto (`raw32(log_key) || raw32(notary_key) === signing_address`, `SHA-256(signing_address || tls_cert_fingerprint) || nonce === report_data`, and `report_data` embedded verbatim inside the 40KB+ binary Intel TDX quote).
2. **Live NEAR Private Shard Session (`intents.near` -> `1click.chaindefuser.com`):** Queries live `intents.near::current_salt` from NEAR Mainnet RPC, constructs the official 32-byte Borsh `VersionedNonce`, signs a `raw_ed25519` authentication intent via browser WebCrypto Ed25519, exchanges it at `POST /v0/auth/authenticate` (`HTTP 201`) for a live `iss: "private-bus"` JWT, and reads `GET /v0/account/balances` (`HTTP 200`).
3. **Owner-Signed Confidential Policy Guardrails:** Enforces `confidential: true`, daily USD budget ceilings, dark limit-order `max_deviation_bps` guards, destination allowlists, review timelocks, and an instant owner kill-switch (`agent_create` canonical policy signed with Ed25519).
4. **Live 1Click Cross-Chain Quote Engine:** Fetches real-time `BSC USDT -> BSC BNB` quotes and transparently documents NEAR Intents ToS §7.1 (public external legs vs hidden intermediate private shard settlement).

## Verification
```bash
npm install
npm test        # 5/5 tests: live Intel TDX 4/4 crypto check + live Private Shard auth + live 1Click quote + policy engine
npm run build   # TypeScript strict + Vite bundle
```
