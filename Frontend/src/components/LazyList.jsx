// Renders a long list in batches: the next batch is added as the end of the list comes into view.
// Only the drawing is deferred; the items are already fetched, so scrolling never costs API credits.
// Give it a `key` that changes with the search or filter so it starts again from the first batch.
import { useEffect, useRef, useState } from 'react'

export default function LazyList({ items, batch = 8, className = '', children }) {
  const [count, setCount] = useState(batch)
  const sentinel = useRef(null)
  const remaining = Math.max(0, items.length - count)

  useEffect(() => {
    const el = sentinel.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    // start a little before the end is visible, so there is no visible wait
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setCount((n) => n + batch)
      },
      { rootMargin: '300px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
    // count: observe again after each batch, in case the end is still in view
  }, [batch, count, remaining])

  return (
    <>
      <ul className={className}>{items.slice(0, count).map(children)}</ul>
      {remaining > 0 && (
        <div ref={sentinel} className="mt-3 flex justify-center">
          {/* also a button: for keyboards, and browsers without IntersectionObserver */}
          <button type="button" onClick={() => setCount((n) => n + batch)} className="rounded-full border border-white/10 px-4 py-2 text-xs text-zinc-400 hover:text-white">
            Show more ({remaining} left)
          </button>
        </div>
      )}
    </>
  )
}
