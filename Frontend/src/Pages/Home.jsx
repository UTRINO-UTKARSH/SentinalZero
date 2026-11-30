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

        <div className="flex flex-col items-center px-6 pt-10 text-center sm:pt-20">
          <h1 className="mt-5 text-4xl font-extrabold tracking-tight sm:text-6xl">
            Every commit and every asset, <span className="text-red-500">defended.</span>
          </h1>
          <p className="mt-4 max-w-2xl text-sm text-white/90 sm:text-base">
            {NAME} watches GitHub, X, Reddit and security blogs for attacks on your dependencies, and warns you
            before the official advisories do.
          </p>
          <div className="pointer-events-auto mt-7 flex flex-wrap justify-center gap-3">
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

        <div className="mt-auto grid grid-cols-3 gap-4 px-6 pb-8 text-center sm:mx-auto sm:max-w-3xl sm:gap-12">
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
    <nav className="pointer-events-auto mx-auto mt-5 flex w-[min(92%,72rem)] items-center gap-6 rounded-full border border-white/10 bg-white/10 px-5 py-2.5 backdrop-blur-md">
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
        <a href="#docs" className="hover:text-white">Docs</a>
        <a href="#about" className="hover:text-white">About</a>
      </div>
      <div className="ml-auto flex gap-2 md:ml-0">
        <Link to="/dashboard" className="rounded-full px-4 py-1.5 text-sm font-semibold text-white/90 hover:text-white">
          Login
        </Link>
        <Link to="/dashboard" className="rounded-full bg-red-600 px-4 py-1.5 text-sm font-semibold hover:bg-red-500">
          Get started
        </Link>
      </div>
    </nav>
  );
}

function Stat({ value, label }) {
  return (
    <div>
      <div className="text-lg font-bold text-red-500 sm:text-2xl">{value}</div>
      <div className="mt-1 text-[11px] text-white/60 sm:text-xs">{label}</div>
    </div>
  );
}