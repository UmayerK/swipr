import Reveal from './Reveal'

const steps = [
  {
    n: '01',
    title: 'Set your preferences',
    body: 'Tell us your role, stack, salary floor, and whether you want remote. Takes 60 seconds — no endless forms.',
    icon: '⚙︎',
  },
  {
    n: '02',
    title: 'Swipe through matches',
    body: 'We surface roles ranked by fit. Swipe left to skip, right when something clicks. No more scrolling job boards for hours.',
    icon: '⇆',
  },
  {
    n: '03',
    title: 'Right swipe = applied',
    body: 'Swipe right and you’re instantly in the running — “Congrats on applying to Aurora Labs.” We handle the submission for you.',
    icon: '✓',
  },
]

export default function HowItWorks() {
  return (
    <section id="how" className="relative mx-auto max-w-7xl px-6 py-28 md:py-40">
      <Reveal className="mb-16 max-w-2xl">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-amber-glow/80">
          How it works
        </p>
        <h2 className="font-serif text-4xl leading-tight text-cream md:text-6xl">
          Applying should take a swipe, not an afternoon.
        </h2>
      </Reveal>

      <Reveal stagger className="grid gap-6 md:grid-cols-3">
        {steps.map((s) => (
          <div
            key={s.n}
            className="group relative overflow-hidden rounded-2xl border border-white/8 bg-coal/60 p-8 transition-colors hover:border-amber-glow/40"
          >
            <div className="mb-6 flex items-center justify-between">
              <span className="grid h-12 w-12 place-items-center rounded-xl border border-amber-glow/30 text-2xl text-amber-glow">
                {s.icon}
              </span>
              <span className="font-serif text-5xl text-white/8 transition-colors group-hover:text-amber-glow/20">
                {s.n}
              </span>
            </div>
            <h3 className="mb-3 text-xl font-medium text-cream">{s.title}</h3>
            <p className="text-sm leading-relaxed text-sand/70">{s.body}</p>
          </div>
        ))}
      </Reveal>
    </section>
  )
}
