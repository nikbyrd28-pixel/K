// Instagram reel on the home page: the brand's real social proof.
// Uses Instagram's native /embed iframe so embed.js isn't loaded on every page.
const REEL_URL = 'https://www.instagram.com/reel/DbQxllwgUdd/embed'
const PROFILE_URL = 'https://www.instagram.com/hubs_babydoll'

export function InstagramReel() {
  return (
    <section className="py-20 lg:py-28">
      <div className="mx-auto flex max-w-7xl flex-col items-center px-4 text-center sm:px-6 lg:px-8">
        <h2 className="text-4xl leading-[1.05] lg:text-5xl text-balance">See the boxes up close</h2>
        <p className="mt-4 max-w-md text-muted-foreground text-pretty">
          Textures, scents and new drops, straight from our Instagram.
        </p>
        <div className="mt-10 w-full max-w-[380px] overflow-hidden rounded-lg border border-border bg-card">
          <div className="relative w-full" style={{ aspectRatio: '400 / 640' }}>
            <iframe
              src={REEL_URL}
              title="Hubs & Babydoll reel on Instagram"
              loading="lazy"
              scrolling="no"
              allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
              allowFullScreen
              className="absolute inset-0 h-full w-full border-0"
            />
          </div>
        </div>
        <a
          href={PROFILE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-8 text-sm font-semibold underline underline-offset-4"
        >
          Follow @hubs_babydoll on Instagram
        </a>
      </div>
    </section>
  )
}
