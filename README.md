# Swipr — Tinder for jobs

A landing page for **Swipr**, a SaaS that turns the job hunt into a swipe: set your
preferences, swipe through roles matched to you, and swipe right to apply instantly.
Premium adds an AI **Projects Pool** that tailors a resume for every company and
auto-answers screening questions.

The hero recreates the cinematic, dark reference design (`reference/animated.webp`) —
a giant serif wordmark over a **3D fanned arc of cards**, with the books replaced by
live job listings.

## Stack

- **Vite + React + TypeScript**
- **three.js** via **React Three Fiber** + a small bit of custom WebGL
  (the hero job-card fan and the ambient particle field)
- **GSAP + ScrollTrigger** for scroll-driven reveals
- **Lenis** for smooth scrolling
- **Framer Motion** for the swipe deck and UI motion
- **Tailwind CSS** for styling

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production build to dist/
npm run preview  # preview the build
```

## Structure

```
src/
  App.tsx                       # page composition + smooth-scroll wiring
  lib/
    jobs.ts                     # mock job listings + categories
    useLenis.ts                 # Lenis ↔ GSAP ScrollTrigger glue
    useReducedMotion.ts         # prefers-reduced-motion
  components/
    Navbar.tsx
    Reveal.tsx                  # GSAP scroll-reveal wrapper
    hero/
      Hero.tsx                  # wordmark + canvas + category pills
      JobFan3D.tsx              # R3F fan: arc of cards, mouse parallax, scroll spread
      jobCardTexture.ts         # draws each job card to a CanvasTexture
    swipe/
      SwipeDemo.tsx             # interactive deck + counters + empty state
      SwipeCard.tsx             # draggable card (drag/buttons/keyboard)
      CongratsOverlay.tsx       # "Congrats on applying to {company}!"
    Premium.tsx                 # Projects Pool, tailored resumes, auto-answers
    Pricing.tsx                 # Free vs Premium
    Footer.tsx
    three/ParticleField.tsx     # ambient drifting 3D points
```

## Notes

- The swipe deck is fully interactive: drag the card, tap ✕ / ✓, or use the
  **arrow keys**. Every right swipe fires the congrats overlay and increments the
  "applications sent" counter.
- `prefers-reduced-motion` disables Lenis, freezes the 3D fan, hides the particle
  field, and reduces reveal animations.
- The job data in `src/lib/jobs.ts` is mock content — wire it to a real API to ship.
