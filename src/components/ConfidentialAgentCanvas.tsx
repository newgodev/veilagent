import React, { useEffect, useRef } from 'react';

interface Props {
  teeVerified: boolean;
  shardAuthed: boolean;
  policyFrozen: boolean;
  lastDecision: 'none' | 'APPROVED_CONFIDENTIAL' | 'QUEUED_TIMELOCK' | 'REJECTED_BY_POLICY';
}

/**
 * 100% Pure Code 2D HTML5 Canvas visualizer of the NEAR Confidential Agents
 * architecture: Owner Policy -> Intel TDX Enclave -> NEAR Private Shard -> BNB Chain.
 */
export const ConfidentialAgentCanvas: React.FC<Props> = ({
  teeVerified,
  shardAuthed,
  policyFrozen,
  lastDecision,
}) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let t = 0;

    const render = () => {
      t += 0.02;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 900;
      const h = canvas.clientHeight || 235;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.fillStyle = '#070b13';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(0, 236, 151, 0.05)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < w; gx += 30) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
      }
      for (let gy = 0; gy < h; gy += 30) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
      }

      const nodes = [
        {
          x: w * 0.13, y: h * 0.52,
          title: 'Owner Policy',
          sub: policyFrozen ? 'EMERGENCY FROZEN' : 'Ed25519 Signed Grant',
          color: policyFrozen ? '#f87171' : '#f4b728',
        },
        {
          x: w * 0.38, y: h * 0.52,
          title: 'Intel TDX TEE',
          sub: teeVerified ? 'TDX Quote Verified' : 'Awaiting Attestation',
          color: teeVerified ? '#00ec97' : '#38bdf8',
        },
        {
          x: w * 0.63, y: h * 0.52,
          title: 'NEAR Private Shard',
          sub: shardAuthed ? 'private-bus JWT Live' : 'Hidden Dark Orders',
          color: shardAuthed ? '#00ec97' : '#a78bfa',
        },
        {
          x: w * 0.87, y: h * 0.52,
          title: 'BNB Chain',
          sub: 'USDT / BNB / USDC',
          color: '#f0b90b',
        },
      ];

      for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const blocked = lastDecision === 'REJECTED_BY_POLICY' && i >= 1;
        ctx.strokeStyle = blocked
          ? 'rgba(248, 113, 113, 0.55)'
          : teeVerified && shardAuthed
            ? 'rgba(0, 236, 151, 0.65)'
            : 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(a.x + 62, a.y);
        ctx.lineTo(b.x - 62, b.y);
        ctx.stroke();

        if (!blocked) {
          const prog = (t * 0.45 + i * 0.31) % 1;
          const px = a.x + 62 + (b.x - 62 - (a.x + 62)) * prog;
          ctx.fillStyle = i === 1 ? '#00ec97' : '#38bdf8';
          ctx.beginPath();
          ctx.arc(px, a.y, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      for (const n of nodes) {
        const bw = 128;
        const bh = 68;
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = n.color;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.roundRect(n.x - bw / 2, n.y - bh / 2, bw, bh, 12);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 12px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(n.title, n.x, n.y - 6);

        ctx.fillStyle = n.color;
        ctx.font = '600 10.5px ui-monospace, monospace';
        ctx.fillText(n.sub, n.x, n.y + 14);
      }

      // Top status badge
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.strokeStyle = teeVerified ? 'rgba(0, 236, 151, 0.5)' : 'rgba(56, 189, 248, 0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(14, 12, 320, 26, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = teeVerified ? '#00ec97' : '#38bdf8';
      ctx.font = '700 11px ui-monospace, monospace';
      ctx.textAlign = 'left';
      const badgeText =
        teeVerified && shardAuthed
          ? '● INTEL TDX + NEAR PRIVATE SHARD VERIFIED LIVE'
          : teeVerified
            ? '● INTEL TDX QUOTE VERIFIED · AUTH SHARD NEXT'
            : '● CONFIDENTIAL AGENT ENCLAVE STANDBY';
      ctx.fillText(badgeText, 24, 29);

      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [teeVerified, shardAuthed, policyFrozen, lastDecision]);

  return (
    <canvas
      ref={ref}
      style={{ width: '100%', height: 230, borderRadius: 14, display: 'block', border: '1px solid #1e293b' }}
    />
  );
};
