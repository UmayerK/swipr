import { useEffect, useRef, type ReactNode } from 'react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

interface RevealProps {
  children: ReactNode
  className?: string
  /** translate distance in px */
  y?: number
  delay?: number
  /** stagger direct children instead of animating the wrapper */
  stagger?: boolean
}

/**
 * Fades + lifts content into view on scroll using a GSAP ScrollTrigger.
 * When `stagger` is set, animates the element's direct children in sequence.
 */
export default function Reveal({
  children,
  className,
  y = 40,
  delay = 0,
  stagger = false,
}: RevealProps) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const reduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches

    const targets = stagger ? Array.from(el.children) : el

    if (reduced) {
      gsap.set(targets, { opacity: 1, y: 0 })
      return
    }

    const ctx = gsap.context(() => {
      gsap.fromTo(
        targets,
        { opacity: 0, y },
        {
          opacity: 1,
          y: 0,
          duration: 0.9,
          delay,
          ease: 'power3.out',
          stagger: stagger ? 0.12 : 0,
          scrollTrigger: {
            trigger: el,
            start: 'top 82%',
          },
        }
      )
    }, el)

    return () => ctx.revert()
  }, [y, delay, stagger])

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  )
}
