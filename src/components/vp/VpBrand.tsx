/** Value Partners monogram: navy tile, gold "VP" ligature + rising bar. */
export function VpMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <rect x="0.5" y="0.5" width="31" height="31" rx="6" fill="#0f1f3d" stroke="#c9a96a" strokeOpacity="0.55" />
      <path d="M7 9 L12 23 L17 9" fill="none" stroke="#c9a96a" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M19 23 V9 H22.5 a3.6 3.6 0 0 1 0 7.2 H19" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function VpWordmark() {
  return (
    <div className="leading-tight">
      <div className="font-serif text-[17px] font-medium tracking-tight text-ink">Value Partners</div>
      <div className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-accent-deep">Real Estate · Deal Flow</div>
    </div>
  );
}

/** Post-login reveal curtain for the VP portal (same choreography classes as the LCP one). */
export function VpRevealCurtain() {
  return (
    <div className="reveal-curtain" aria-hidden>
      <div className="reveal-mark">
        <VpMark size={36} />
        <VpWordmark />
      </div>
      <div className="reveal-track">
        <div className="reveal-bar" />
      </div>
    </div>
  );
}
