import { useState, type FormEvent } from 'react'
import Reveal from './Reveal'

export default function Waitlist() {
  const [email, setEmail] = useState('')
  const [joined, setJoined] = useState(false)

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!email.trim()) return
    // No backend yet — wire this to your API / email provider to ship.
    setJoined(true)
  }

  return (
    <section id="waitlist" className="mx-auto max-w-4xl px-6 py-28 md:py-36">
      <Reveal className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-b from-amber-glow/10 to-coal px-6 py-16 text-center md:px-16">
        <div className="pointer-events-none absolute -top-24 left-1/2 h-48 w-96 -translate-x-1/2 rounded-full bg-amber-glow/20 blur-3xl" />
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-amber-glow/80">
          Early access
        </p>
        <h2 className="font-serif text-4xl leading-tight text-cream md:text-5xl">
          Be first to swipe.
        </h2>
        <p className="mx-auto mt-3 max-w-md text-sand/70">
          Join the waitlist and get early access the day Swipr opens — plus a free
          month of Premium.
        </p>

        {joined ? (
          <div className="mx-auto mt-8 max-w-md rounded-full border border-[#9ece6a]/40 bg-[#9ece6a]/10 px-6 py-3.5 text-sm text-[#9ece6a]">
            🎉 You’re on the list — we’ll be in touch.
          </div>
        ) : (
          <form
            onSubmit={onSubmit}
            className="mx-auto mt-8 flex max-w-md flex-col gap-3 sm:flex-row"
          >
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@email.com"
              className="flex-1 rounded-full border border-white/12 bg-ink/60 px-5 py-3.5 text-sm text-cream placeholder:text-sand/40 outline-none transition-colors focus:border-amber-glow/60"
            />
            <button
              type="submit"
              className="rounded-full bg-cream px-7 py-3.5 text-sm font-medium text-ink transition-transform hover:scale-[1.04]"
            >
              Join the waitlist
            </button>
          </form>
        )}
      </Reveal>
    </section>
  )
}
