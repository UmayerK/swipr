import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { jobs } from '../../lib/jobs'
import Reveal from '../Reveal'
import SwipeCard, { type SwipeCardHandle } from './SwipeCard'
import CongratsOverlay from './CongratsOverlay'

const VISIBLE = 3

export default function SwipeDemo() {
  const [index, setIndex] = useState(0)
  const [applied, setApplied] = useState(0)
  const [congrats, setCongrats] = useState<{ company: string; accent: string } | null>(
    null
  )
  const topRef = useRef<SwipeCardHandle>(null)

  const done = index >= jobs.length

  const onDecision = useCallback(
    (dir: 'left' | 'right') => {
      const job = jobs[index]
      if (!job) return
      if (dir === 'right') {
        setApplied((a) => a + 1)
        setCongrats({ company: job.company, accent: job.accent })
      }
    },
    [index]
  )

  const onExited = useCallback(() => {
    setIndex((i) => i + 1)
  }, [])

  // auto-dismiss the congrats overlay
  useEffect(() => {
    if (!congrats) return
    const t = window.setTimeout(() => setCongrats(null), 1700)
    return () => window.clearTimeout(t)
  }, [congrats])

  // keyboard support
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done) return
      if (e.key === 'ArrowRight') topRef.current?.swipe('right')
      if (e.key === 'ArrowLeft') topRef.current?.swipe('left')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [done])

  const reset = () => {
    setIndex(0)
    setApplied(0)
  }

  const visible = jobs.slice(index, index + VISIBLE)

  return (
    <section
      id="demo"
      className="relative mx-auto max-w-7xl px-6 py-28 md:py-40"
    >
      <div className="grid items-center gap-14 md:grid-cols-2">
        <Reveal className="order-2 md:order-1">
          <p className="mb-3 text-xs uppercase tracking-[0.3em] text-amber-glow/80">
            Try it now
          </p>
          <h2 className="mb-5 font-serif text-4xl leading-tight text-cream md:text-6xl">
            Swipe right to apply.
          </h2>
          <p className="mb-8 max-w-md text-base leading-relaxed text-sand/75">
            Drag the card, tap the buttons, or use your arrow keys. Every right
            swipe fires off a tailored application — instantly.
          </p>

          <div className="flex items-center gap-6">
            <div>
              <div className="font-serif text-4xl text-cream">{applied}</div>
              <div className="text-xs uppercase tracking-wider text-sand/50">
                applications sent
              </div>
            </div>
            <div className="h-10 w-px bg-white/10" />
            <div>
              <div className="font-serif text-4xl text-cream">
                {Math.min(index, jobs.length)}/{jobs.length}
              </div>
              <div className="text-xs uppercase tracking-wider text-sand/50">
                reviewed
              </div>
            </div>
          </div>
        </Reveal>

        {/* card stack */}
        <div className="order-1 mx-auto md:order-2">
          <div className="relative h-[480px] w-[330px] sm:w-[360px]">
            {done ? (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="absolute inset-0 grid place-items-center rounded-3xl border border-white/10 bg-coal text-center"
              >
                <div className="px-8">
                  <div className="mb-4 text-5xl">🚀</div>
                  <h3 className="font-serif text-3xl text-cream">
                    You’re all caught up
                  </h3>
                  <p className="mt-2 text-sm text-sand/70">
                    {applied} application{applied === 1 ? '' : 's'} sent. New
                    matches drop daily.
                  </p>
                  <button
                    onClick={reset}
                    className="mt-6 rounded-full bg-cream px-6 py-2.5 text-sm font-medium text-ink transition-transform hover:scale-105"
                  >
                    Swipe again
                  </button>
                </div>
              </motion.div>
            ) : (
              visible
                .map((job, i) => ({ job, depth: i }))
                .reverse()
                .map(({ job, depth }) => (
                  <SwipeCard
                    key={job.id}
                    ref={depth === 0 ? topRef : undefined}
                    job={job}
                    depth={depth}
                    active={depth === 0}
                    onDecision={onDecision}
                    onExited={onExited}
                  />
                ))
            )}

            <CongratsOverlay
              company={congrats?.company ?? null}
              accent={congrats?.accent ?? '#e8a55c'}
              onDone={() => setCongrats(null)}
            />
          </div>

          {/* action buttons */}
          {!done && (
            <div className="mt-7 flex items-center justify-center gap-5">
              <button
                aria-label="Skip"
                onClick={() => topRef.current?.swipe('left')}
                className="grid h-14 w-14 place-items-center rounded-full border border-[#f7768e]/40 bg-[#f7768e]/10 text-2xl text-[#f7768e] transition-transform hover:scale-110"
              >
                ✕
              </button>
              <button
                aria-label="Apply"
                onClick={() => topRef.current?.swipe('right')}
                className="grid h-16 w-16 place-items-center rounded-full border border-[#9ece6a]/50 bg-[#9ece6a]/15 text-3xl text-[#9ece6a] transition-transform hover:scale-110"
              >
                ✓
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
