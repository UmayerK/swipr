import { Suspense } from 'react'
import { motion } from 'framer-motion'
import JobFan3D from './JobFan3D'

const word = 'Swipr'

export default function Hero({ reduced }: { reduced: boolean }) {
  return (
    <section
      id="top"
      className="relative h-[100svh] min-h-[640px] w-full overflow-hidden"
    >
      {/* 3D fan canvas */}
      <div className="absolute inset-0 z-0">
        <Suspense fallback={null}>
          <JobFan3D reduced={reduced} />
        </Suspense>
      </div>

      {/* vignette to seat the fan into the dark bg */}
      <div className="pointer-events-none absolute inset-0 z-10 vignette" />

      {/* wordmark + tagline */}
      <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center pt-28 md:pt-32">
        <h1
          aria-label={word}
          className="flex font-serif text-[22vw] leading-[0.85] tracking-tight text-cream md:text-[15vw]"
        >
          {word.split('').map((ch, i) => (
            <motion.span
              key={i}
              initial={{ opacity: 0, y: '0.4em', rotateX: -40 }}
              animate={{ opacity: 1, y: 0, rotateX: 0 }}
              transition={{
                delay: 0.35 + i * 0.07,
                duration: 0.8,
                ease: [0.16, 1, 0.3, 1],
              }}
              style={{ display: 'inline-block' }}
            >
              {ch}
            </motion.span>
          ))}
        </h1>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 1.0, duration: 0.8 }}
          className="mt-4 max-w-md px-6 text-center text-base text-sand/80 md:text-lg"
        >
          Swipe on the job that is right.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 1.2, duration: 0.7 }}
          className="pointer-events-auto mt-7"
        >
          <a
            href="#waitlist"
            className="group inline-flex items-center gap-2 rounded-full bg-cream px-7 py-3 text-sm font-medium text-ink shadow-lg shadow-amber-glow/10 transition-transform hover:scale-[1.04]"
          >
            Join the waitlist
            <span className="transition-transform group-hover:translate-x-0.5">
              →
            </span>
          </a>
        </motion.div>
      </div>

      {/* scroll cue */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1.6, duration: 1 }}
        className="absolute bottom-2 left-1/2 z-30 -translate-x-1/2 text-[10px] uppercase tracking-[0.3em] text-sand/40"
      >
        scroll
      </motion.div>
    </section>
  )
}
