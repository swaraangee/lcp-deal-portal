/**
 * Instant feedback for sidebar navigation. Every page is dynamic (force-dynamic), so without a loading boundary a
 * <Link> click prefetches nothing and the old view sits frozen until the server render finishes. With this file the
 * sidebar's links prefetch the shell, the new route paints this skeleton at once, and the page streams in behind it.
 */
export default function Loading() {
  return (
    <div className="flex min-h-screen flex-col" aria-busy="true" aria-label="Loading">
      <div className="border-b border-line bg-surface px-4 pb-4 pt-5 md:px-8 md:pt-6">
        <div className="h-7 w-56 animate-pulse rounded-md bg-line-2" />
        <div className="mt-2 h-3.5 w-80 max-w-full animate-pulse rounded bg-line-2" />
      </div>
      <div className="border-b border-line bg-surface px-4 py-3 md:px-8">
        <div className="h-8 w-[300px] max-w-full animate-pulse rounded-md bg-line-2" />
      </div>
      <div className="space-y-2.5 px-4 py-5 md:px-8 md:py-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-[88px] animate-pulse rounded-xl border border-line bg-surface" style={{ animationDelay: `${i * 60}ms` }} />
        ))}
      </div>
    </div>
  );
}
