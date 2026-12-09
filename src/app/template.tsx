/**
 * Re-mounts on every route change: a light cross-fade between views. Opacity only — a transform here would
 * become the containing block for the fixed drawers / dialogs inside the page. Cards and rows add their own
 * 4px rise (.rise) on top.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="view-in">{children}</div>;
}
