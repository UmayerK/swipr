import { forwardRef, useImperativeHandle } from 'react'
import {
  animate,
  motion,
  useMotionValue,
  useTransform,
  type PanInfo,
} from 'framer-motion'
import type { Job } from '../../lib/jobs'

export interface SwipeCardHandle {
  swipe: (dir: 'left' | 'right') => void
}

interface SwipeCardProps {
  job: Job
  /** stacking offset (0 = top card) */
  depth: number
  active: boolean
  /** fired the moment a direction is committed (drag or button) */
  onDecision: (dir: 'left' | 'right') => void
  /** fired after the fly-out animation finishes */
  onExited: (dir: 'left' | 'right') => void
}

const THRESHOLD = 110

const SwipeCard = forwardRef<SwipeCardHandle, SwipeCardProps>(function SwipeCard(
  { job, depth, active, onDecision, onExited },
  ref
) {
  const x = useMotionValue(0)
  const rotate = useTransform(x, [-240, 240], [-16, 16])
  const applyOpacity = useTransform(x, [40, 140], [0, 1])
  const skipOpacity = useTransform(x, [-40, -140], [0, 1])

  const flyOut = (dir: 'left' | 'right') => {
    onDecision(dir)
    animate(x, dir === 'right' ? 700 : -700, {
      duration: 0.4,
      ease: 'easeIn',
      onComplete: () => onExited(dir),
    })
  }

  useImperativeHandle(ref, () => ({ swipe: flyOut }), [])

  const handleEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.x > THRESHOLD || info.velocity.x > 600) flyOut('right')
    else if (info.offset.x < -THRESHOLD || info.velocity.x < -600) flyOut('left')
    else animate(x, 0, { type: 'spring', stiffness: 300, damping: 26 })
  }

  return (
    <motion.div
      className="absolute inset-0"
      style={{
        x: active ? x : 0,
        rotate: active ? rotate : 0,
        zIndex: 10 - depth,
        cursor: active ? 'grab' : 'default',
      }}
      drag={active ? 'x' : false}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.8}
      dragMomentum={false}
      onDragEnd={handleEnd}
      whileTap={active ? { cursor: 'grabbing' } : undefined}
      initial={false}
      animate={{
        scale: 1 - depth * 0.05,
        y: depth * 18,
        opacity: depth > 2 ? 0 : 1,
      }}
      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
    >
      <div
        className="relative flex h-full flex-col overflow-hidden rounded-3xl border border-white/10 bg-coal shadow-2xl"
        style={{ boxShadow: `0 30px 80px -30px ${job.accent}55` }}
      >
        {/* accent header */}
        <div
          className="h-28 w-full"
          style={{
            background: `linear-gradient(135deg, ${job.accent}40, transparent)`,
          }}
        />

        {/* APPLY / SKIP stamps */}
        {active && (
          <>
            <motion.div
              style={{ opacity: applyOpacity }}
              className="absolute left-6 top-6 rotate-[-12deg] rounded-lg border-2 border-[#9ece6a] px-3 py-1 text-lg font-bold uppercase tracking-wider text-[#9ece6a]"
            >
              Apply
            </motion.div>
            <motion.div
              style={{ opacity: skipOpacity }}
              className="absolute right-6 top-6 rotate-[12deg] rounded-lg border-2 border-[#f7768e] px-3 py-1 text-lg font-bold uppercase tracking-wider text-[#f7768e]"
            >
              Skip
            </motion.div>
          </>
        )}

        <div className="-mt-12 flex flex-1 flex-col px-7 pb-7">
          <div className="mb-4 flex items-end justify-between">
            <div
              className="grid h-20 w-20 place-items-center rounded-2xl border text-2xl font-semibold"
              style={{
                background: `${job.accent}22`,
                borderColor: `${job.accent}66`,
                color: job.accent,
              }}
            >
              {job.initials}
            </div>
            <span className="rounded-full bg-[#9ece6a]/15 px-3 py-1 text-xs font-medium text-[#9ece6a]">
              {job.match}% match
            </span>
          </div>

          <h3 className="font-serif text-3xl leading-tight text-cream">
            {job.role}
          </h3>
          <p className="mt-1 text-base text-sand">{job.company}</p>
          <p className="text-sm text-sand/60">{job.location}</p>

          <p className="mt-5 text-lg font-medium text-cream">{job.salary}</p>

          <div className="mt-4 flex flex-wrap gap-2">
            {job.tags.map((t) => (
              <span
                key={t}
                className="rounded-full px-3 py-1 text-xs text-sand/85"
                style={{ background: `${job.accent}1f` }}
              >
                {t}
              </span>
            ))}
          </div>

          <div className="mt-auto flex items-center justify-between pt-6 text-xs text-sand/45">
            <span>✕ skip</span>
            <span>drag or use the buttons</span>
            <span>apply ✓</span>
          </div>
        </div>
      </div>
    </motion.div>
  )
})

export default SwipeCard
