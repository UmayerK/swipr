import { useEffect } from 'react'
import Lenis from 'lenis'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

/**
 * Initialises Lenis smooth scrolling and wires it into GSAP's ScrollTrigger
 * so that pinned / scrubbed animations stay in sync with the smoothed scroll.
 * Disabled entirely when the user prefers reduced motion.
 */
export function useLenis(enabled: boolean = true): void {
  useEffect(() => {
    if (!enabled) {
      ScrollTrigger.refresh()
      return
    }

    const lenis = new Lenis({
      duration: 1.1,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
    })

    lenis.on('scroll', ScrollTrigger.update)

    const onRaf = (time: number) => {
      // gsap ticker reports seconds; Lenis wants milliseconds
      lenis.raf(time * 1000)
    }
    gsap.ticker.add(onRaf)
    gsap.ticker.lagSmoothing(0)

    // Recalculate triggers once fonts / images have settled
    const refresh = () => ScrollTrigger.refresh()
    window.addEventListener('load', refresh)
    const t = window.setTimeout(refresh, 600)

    return () => {
      gsap.ticker.remove(onRaf)
      lenis.destroy()
      window.removeEventListener('load', refresh)
      window.clearTimeout(t)
    }
  }, [enabled])
}
