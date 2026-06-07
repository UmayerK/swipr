import Reveal from './Reveal'

const tiers = [
  {
    name: 'Free',
    price: '$0',
    cadence: 'forever',
    blurb: 'Swipe and apply on your own.',
    cta: 'Start swiping',
    featured: false,
    features: [
      'Unlimited job swiping',
      'Preference-based matching',
      'Manual one-tap apply',
      '1 base resume',
    ],
  },
  {
    name: 'Premium',
    price: '$19',
    cadence: 'per month',
    blurb: 'The AI applies for you.',
    cta: 'Go Premium',
    featured: true,
    features: [
      'Everything in Free',
      'Projects Pool — unlimited',
      'AI resume tailored per company',
      'Auto-answered screening questions',
      'Priority matching & insights',
    ],
  },
]

export default function Pricing() {
  return (
    <section id="pricing" className="mx-auto max-w-6xl px-6 py-28 md:py-40">
      <Reveal className="mx-auto mb-16 max-w-2xl text-center">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-amber-glow/80">
          Pricing
        </p>
        <h2 className="font-serif text-4xl leading-tight text-cream md:text-6xl">
          Cancel the job-hunt grind.
        </h2>
      </Reveal>

      <Reveal stagger className="grid gap-6 md:grid-cols-2">
        {tiers.map((t) => (
          <div
            key={t.name}
            className={`relative flex flex-col rounded-3xl border p-8 ${
              t.featured
                ? 'border-amber-glow/50 bg-gradient-to-b from-amber-glow/10 to-coal'
                : 'border-white/10 bg-coal/60'
            }`}
          >
            {t.featured && (
              <span className="absolute -top-3 left-8 rounded-full bg-amber-glow px-3 py-1 text-xs font-semibold text-ink">
                Most popular
              </span>
            )}
            <h3 className="font-serif text-3xl text-cream">{t.name}</h3>
            <p className="mt-1 text-sm text-sand/65">{t.blurb}</p>
            <div className="mt-6 flex items-end gap-2">
              <span className="font-serif text-5xl text-cream">{t.price}</span>
              <span className="mb-1 text-sm text-sand/55">{t.cadence}</span>
            </div>

            <ul className="mt-8 flex-1 space-y-3">
              {t.features.map((f) => (
                <li key={f} className="flex items-start gap-3 text-sm text-sand/80">
                  <span
                    className={`mt-0.5 ${
                      t.featured ? 'text-amber-glow' : 'text-[#9ece6a]'
                    }`}
                  >
                    ✓
                  </span>
                  {f}
                </li>
              ))}
            </ul>

            <button
              className={`mt-8 rounded-full px-6 py-3 text-sm font-medium transition-transform hover:scale-[1.03] ${
                t.featured
                  ? 'bg-amber-glow text-ink'
                  : 'border border-white/15 bg-white/5 text-cream'
              }`}
            >
              {t.cta}
            </button>
          </div>
        ))}
      </Reveal>
    </section>
  )
}
