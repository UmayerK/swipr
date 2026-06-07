import { useRef, type PointerEvent } from 'react'
import Reveal from './Reveal'
import ParticleField from './three/ParticleField'

const features = [
  {
    badge: 'Projects Pool',
    title: 'An AI that knows your whole portfolio',
    body: 'Drop every project, side hustle, and shipped feature into your Projects Pool. When you swipe right, Swipr pulls the most relevant work for that exact role.',
    accent: '#e8a55c',
    icon: '◆',
  },
  {
    badge: 'Tailored resumes',
    title: 'A perfect resume for every company',
    body: 'No more one-size-fits-all PDFs. Swipr rewrites and reorders your resume to mirror each job description — optimized to clear ATS filters and catch a recruiter’s eye.',
    accent: '#9ece6a',
    icon: '✎',
  },
  {
    badge: 'Auto-answers',
    title: 'Screening questions, handled',
    body: '“Why this company?” “Describe a hard problem you solved.” Swipr drafts thoughtful, on-brand answers from your Projects Pool so applications finish themselves.',
    accent: '#7aa2f7',
    icon: '✦',
  },
]

function FeatureCard({
  f,
  reduced,
}: {
  f: (typeof features)[number]
  reduced: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (reduced) return
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const px = (e.clientX - r.left) / r.width - 0.5
    const py = (e.clientY - r.top) / r.height - 0.5
    el.style.transform = `perspective(900px) rotateY(${px * 8}deg) rotateX(${
      -py * 8
    }deg)`
  }
  const reset = () => {
    if (ref.current) ref.current.style.transform = ''
  }

  return (
    <div
      ref={ref}
      onPointerMove={onMove}
      onPointerLeave={reset}
      className="group relative overflow-hidden rounded-2xl border border-white/8 bg-coal/70 p-8 transition-[border-color] duration-300 hover:border-white/20 will-change-transform"
      style={{ transition: 'transform 0.2s ease-out' }}
    >
      <div
        className="absolute -right-16 -top-16 h-40 w-40 rounded-full opacity-20 blur-3xl transition-opacity group-hover:opacity-40"
        style={{ background: f.accent }}
      />
      <span
        className="mb-6 inline-grid h-12 w-12 place-items-center rounded-xl text-2xl"
        style={{ background: `${f.accent}1f`, color: f.accent }}
      >
        {f.icon}
      </span>
      <p
        className="mb-2 text-xs uppercase tracking-[0.25em]"
        style={{ color: f.accent }}
      >
        {f.badge}
      </p>
      <h3 className="mb-3 font-serif text-2xl text-cream">{f.title}</h3>
      <p className="text-sm leading-relaxed text-sand/70">{f.body}</p>
    </div>
  )
}

export default function Premium({ reduced }: { reduced: boolean }) {
  return (
    <section id="premium" className="relative overflow-hidden py-28 md:py-40">
      <div className="pointer-events-none absolute inset-0 opacity-70">
        <ParticleField reduced={reduced} />
      </div>

      <div className="relative mx-auto max-w-7xl px-6">
        <Reveal className="mx-auto mb-16 max-w-2xl text-center">
          <p className="mb-3 text-xs uppercase tracking-[0.3em] text-amber-glow/80">
            Swipr Premium
          </p>
          <h2 className="font-serif text-4xl leading-tight text-cream md:text-6xl">
            Let the AI do the applying.
          </h2>
          <p className="mt-4 text-base text-sand/70">
            Free gets you swiping. Premium turns every right swipe into a
            hand-crafted application.
          </p>
        </Reveal>

        <Reveal stagger className="grid gap-6 md:grid-cols-3">
          {features.map((f) => (
            <FeatureCard key={f.badge} f={f} reduced={reduced} />
          ))}
        </Reveal>
      </div>
    </section>
  )
}
