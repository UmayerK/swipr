import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'

const links = [
  { label: 'Jobs', href: '#how' },
  { label: 'Demo', href: '#demo' },
  { label: 'Premium', href: '#premium' },
  { label: 'Pricing', href: '#pricing' },
]

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <motion.header
      initial={{ y: -40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.7, ease: 'easeOut' }}
      className={`fixed inset-x-0 top-0 z-50 transition-colors duration-300 ${
        scrolled
          ? 'border-b border-white/5 bg-ink/70 backdrop-blur-md'
          : 'bg-transparent'
      }`}
    >
      <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
        <a href="#top" className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-md border border-amber-glow/50 text-amber-glow">
            <span className="text-sm font-semibold">S</span>
          </span>
          <span className="font-serif text-2xl tracking-tight text-cream">
            Swipr
          </span>
        </a>

        <ul className="hidden items-center gap-9 md:flex">
          {links.map((l) => (
            <li key={l.label}>
              <a
                href={l.href}
                className="text-sm text-sand/80 transition-colors hover:text-cream"
              >
                {l.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-3">
          <a
            href="#demo"
            className="hidden text-sm text-sand/80 transition-colors hover:text-cream sm:block"
          >
            Sign in
          </a>
          <a
            href="#waitlist"
            className="rounded-full bg-cream px-5 py-2 text-sm font-medium text-ink transition-transform hover:scale-[1.04]"
          >
            Join waitlist
          </a>
        </div>
      </nav>
    </motion.header>
  )
}
