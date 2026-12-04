// The publisher's picture, with the source (GitHub, X, Reddit…) as a small badge on its corner.
// Falls back to the source badge alone when there is no picture or it fails to load.
import { useState } from 'react'
import { avatarFor } from '../lib/avatar'

export default function OrgAvatar({ url, badge, tone, name }) {
  const src = avatarFor(url)
  const [failed, setFailed] = useState(null) // the src that didn't load

  if (!src || failed === src) {
    return <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl text-xs font-bold ${tone}`}>{badge}</span>
  }
  return (
    <span className="relative h-9 w-9 shrink-0" title={name}>
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(src)}
        className="h-9 w-9 rounded-xl bg-white/90 object-contain"
      />
      <span aria-hidden className="absolute -bottom-1 -right-1 rounded-md bg-zinc-950">
        <span className={`grid h-4 min-w-4 place-items-center rounded-md px-0.5 text-[8px] font-bold ${tone}`}>{badge}</span>
      </span>
    </span>
  )
}
