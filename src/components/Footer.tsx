export default function Footer() {
  return (
    <footer className="border-t border-white/8">
      <div className="mx-auto max-w-7xl px-6 py-16">
        <div className="flex flex-col items-center gap-10 text-center md:flex-row md:items-end md:justify-between md:text-left">
          <div>
            <div className="mb-3 flex items-center justify-center gap-2 md:justify-start">
              <span className="grid h-7 w-7 place-items-center rounded-md border border-amber-glow/50 text-sm font-semibold text-amber-glow">
                S
              </span>
              <span className="font-serif text-2xl text-cream">Swipr</span>
            </div>
            <p className="font-serif text-3xl leading-tight text-cream md:text-4xl">
              Swipe right. <br className="hidden md:block" />
              Get hired.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-sm text-sand/70">
            <a href="#how" className="hover:text-cream">How it works</a>
            <a href="#demo" className="hover:text-cream">Demo</a>
            <a href="#premium" className="hover:text-cream">Premium</a>
            <a href="#pricing" className="hover:text-cream">Pricing</a>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-white/5 pt-6 text-xs text-sand/45 md:flex-row">
          <span>© {new Date().getFullYear()} Swipr. Tinder for jobs.</span>
          <div className="flex gap-6">
            <a href="#" className="hover:text-sand">Privacy</a>
            <a href="#" className="hover:text-sand">Terms</a>
            <a href="#" className="hover:text-sand">Twitter</a>
          </div>
        </div>
      </div>
    </footer>
  )
}
