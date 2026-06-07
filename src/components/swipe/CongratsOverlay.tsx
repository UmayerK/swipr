import { AnimatePresence, motion } from 'framer-motion'

const CONFETTI = Array.from({ length: 28 })

export default function CongratsOverlay({
  company,
  accent,
  onDone,
}: {
  company: string | null
  accent: string
  onDone: () => void
}) {
  return (
    <AnimatePresence onExitComplete={onDone}>
      {company && (
        <motion.div
          key={company}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 z-40 grid place-items-center rounded-3xl bg-ink/80 backdrop-blur-sm"
        >
          {/* confetti */}
          {CONFETTI.map((_, i) => {
            const left = (i * 37) % 100
            const delay = (i % 7) * 0.04
            const c = ['#e8a55c', '#9ece6a', '#7aa2f7', '#f7768e'][i % 4]
            return (
              <motion.span
                key={i}
                initial={{ y: -20, opacity: 0 }}
                animate={{ y: 260, opacity: [0, 1, 1, 0], rotate: 360 }}
                transition={{ duration: 1.2, delay, ease: 'easeIn' }}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: `${left}%`,
                  width: 8,
                  height: 12,
                  background: c,
                  borderRadius: 2,
                }}
              />
            )
          })}

          <motion.div
            initial={{ scale: 0.85, y: 14 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.9, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 280, damping: 20 }}
            className="px-8 text-center"
          >
            <div
              className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full text-3xl"
              style={{ background: `${accent}22`, color: accent }}
            >
              🎉
            </div>
            <p className="mb-1 text-xs uppercase tracking-[0.3em] text-sand/60">
              Application sent
            </p>
            <h3 className="font-serif text-3xl text-cream md:text-4xl">
              Congrats on applying
              <br />
              to <span style={{ color: accent }}>{company}</span>!
            </h3>
            <p className="mt-3 text-sm text-sand/70">
              We tailored your resume and submitted it automatically.
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
