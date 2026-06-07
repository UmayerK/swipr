import Navbar from './components/Navbar'
import Hero from './components/hero/Hero'
import HowItWorks from './components/HowItWorks'
import SwipeDemo from './components/swipe/SwipeDemo'
import Premium from './components/Premium'
import Pricing from './components/Pricing'
import Waitlist from './components/Waitlist'
import Footer from './components/Footer'
import { useLenis } from './lib/useLenis'
import { useReducedMotion } from './lib/useReducedMotion'

export default function App() {
  const reduced = useReducedMotion()
  useLenis(!reduced)

  return (
    <div className="relative min-h-screen bg-ink text-cream">
      <Navbar />
      <main>
        <Hero reduced={reduced} />
        <HowItWorks />
        <SwipeDemo />
        <Premium reduced={reduced} />
        <Pricing />
        <Waitlist />
      </main>
      <Footer />
    </div>
  )
}
