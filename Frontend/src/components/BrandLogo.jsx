import { Link } from 'react-router-dom'

export default function BrandLogo({ suffix }) {
  return (
    <Link to="/" aria-label="SentinalZero home" className="flex shrink-0 items-center gap-2.5">
      <img
        src="/logo.png"
        alt=""
        className="h-9 w-9 rounded-sm object-contain"
      />
      <span className="whitespace-nowrap font-bold text-white">
        Sentinal<span className="text-red-500">Zero</span>
      </span>
      {suffix && <span className="font-normal text-zinc-500">{suffix}</span>}
    </Link>
  )
}