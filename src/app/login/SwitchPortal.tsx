import Link from "next/link";

/** Subtle "← Switch Portal" link back to the /login portal chooser. */
export function SwitchPortal({ className = "" }: { className?: string }) {
  return (
    <Link href="/login" className={`intro mb-5 inline-block text-[11.5px] underline-offset-2 transition-colors hover:underline ${className}`} style={{ "--i": 0 } as React.CSSProperties}>
      ← Switch Portal
    </Link>
  );
}
