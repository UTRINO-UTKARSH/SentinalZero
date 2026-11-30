// Landing page: interactive 3D guardian deflecting attacks, with nav and CTAs on top.
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { createGuardianScene } from "../three/guardianScene";

const NAME = "SentinalZero";

export default function Home() {
  const mount = useRef(null);

  useEffect(() => createGuardianScene(mount.current, { name: NAME }), []);

  return (
    <section className="relative h-screen w-full overflow-hidden bg-black text-white">
      <div ref={mount} className="absolute inset-0 cursor-crosshair" />

      {/* soft spotlight from the top */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[60vh] bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.10),transparent_60%)]" />
      {/* fade at the bottom so the stats stay readable */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-linear-to-t from-black via-black/70 to-transparent" />

      {/* overlay: only the interactive bits take pointer events, so the canvas stays clickable */}
      <div className="pointer-events-none absolute inset-0 flex flex-col">
        <Nav />

        <div className="relative flex flex-col items-center px-4 pt-8 text-center sm:px-6 sm:pt-20">
          {/* soft dark backdrop so the headline stays readable over the asset screens behind it */}
          <div className="pointer-events-none absolute inset-x-0 -top-6 -bottom-8 bg-[radial-gradient(ellipse_50%_55%_at_50%_50%,rgba(0,0,0,0.82),rgba(0,0,0,0.5)_55%,transparent_80%)]" />
          <h1 className="relative mt-5 text-[2rem] leading-tight font-extrabold tracking-tight drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)] sm:text-5xl lg:text-6xl">
            Every commit and every asset, <span className="text-red-500">defended.</span>
          </h1>
          <p className="relative mt-4 max-w-2xl text-sm text-white/90 drop-shadow-[0_1px_6px_rgba(0,0,0,1)] sm:text-base">
            {NAME} watches GitHub, X, Reddit and security blogs for attacks on your dependencies, and warns you
            before the official advisories do.
          </p>
          <div className="pointer-events-auto relative mt-7 flex flex-wrap justify-center gap-3">
            <Link
              to="/dashboard"
              className="rounded-full bg-red-600 px-6 py-2.5 text-sm font-semibold shadow-lg shadow-red-600/30 transition hover:bg-red-500"
            >
              Scan my app
            </Link>
            <Link
              to="/dashboard"
              className="rounded-full border border-white/20 bg-white/5 px-6 py-2.5 text-sm font-semibold backdrop-blur transition hover:bg-white/10"
            >
              Watch the chalk/debug replay
            </Link>
          </div>
        </div>

        <div className="mt-auto grid grid-cols-3 gap-2 px-3 pb-6 text-center sm:mx-auto sm:max-w-3xl sm:gap-12 sm:px-6 sm:pb-8">
          <Stat value="2.3 days" label="earlier than official advisories" />
          <Stat value="5 AI agents" label="verify every alert" />
          <Stat value="Hash-chained" label="tamper-evident audit log" />
        </div>
      </div>
    </section>
  );
}

function Nav() {
  return (
    <nav className="pointer-events-auto mx-auto mt-3 flex w-[min(94%,72rem)] items-center gap-3 rounded-full border border-white/10 bg-white/10 px-3 py-2 backdrop-blur-md sm:mt-5 sm:gap-6 sm:px-5 sm:py-2.5">
      <Link to="/" className="flex items-center gap-2 font-bold">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-red-600">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="white" strokeWidth="2.2">
            <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3z" />
            <path d="M8 12h2l1.5-3 2 6 1.5-3h1" />
          </svg>
        </span>
        <span>
          sentinal<span className="text-red-500">zero</span>
        </span>
      </Link>
      <div className="mx-auto hidden gap-7 text-sm text-white/80 md:flex">
        <a href="#how" className="hover:text-white">How it works</a>
        <Link to="/dashboard" className="hover:text-white">Dashboard</Link>
        <Link to="/docs" className="hover:text-white">Docs</Link>
        <a href="#about" className="hover:text-white">About</a>
      </div>
      <div className="ml-auto flex gap-2 md:ml-0">
        <Link to="/dashboard" className="hidden rounded-full px-4 py-1.5 text-sm font-semibold text-white/90 hover:text-white sm:inline-block">
          Login
        </Link>
        <Link to="/dashboard" className="whitespace-nowrap rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold hover:bg-red-500 sm:px-4 sm:text-sm">
          Get started
        </Link>
      </div>
    </nav>
  );
}

function Stat({ value, label }) {
  return (
    <div>
      <div className="text-base font-bold text-red-500 sm:text-2xl">{value}</div>
      <div className="mt-1 text-[11px] text-white/60 sm:text-xs">{label}</div>
    </div>
  );
}