import Image from 'next/image'
import Link from 'next/link'
import { GiftBoxes } from '@/components/gift-boxes'
import { FeaturedProducts } from '@/components/featured-products'
import { InstagramReel } from '@/components/instagram-reel'

function Hero() {
  return (
    <section className="overflow-hidden">
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 px-4 pb-16 pt-10 sm:px-6 md:grid-cols-[1fr_1.1fr] md:gap-14 md:pb-20 md:pt-16 lg:px-8">
        <div className="hero-rise max-w-xl">
          <h1 className="text-[2.6rem] font-medium leading-[1.04] tracking-tight text-balance sm:text-5xl lg:text-6xl">
            Care for the ones who care for everyone
          </h1>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-muted-foreground text-pretty">
            Body oils, butters and gift boxes, handmade in small batches and ready to give.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-x-7 gap-y-4">
            <Link
              href="#boxes"
              className="inline-flex h-12 items-center rounded-md bg-foreground px-8 text-sm font-semibold text-background transition-transform hover:opacity-90 active:scale-[0.98]"
            >
              Shop gift boxes
            </Link>
            <Link href="/shop" className="text-sm font-semibold underline underline-offset-4">
              Shop everything
            </Link>
          </div>
        </div>

        <div className="hero-rise hero-rise-late relative">
          <div className="absolute -right-6 -top-6 hidden h-full w-full rounded-lg bg-pink md:block" aria-hidden="true" />
          <div className="relative overflow-hidden rounded-lg">
            <Image
              src="/hero.png"
              alt="The founder of Hubs & Babydoll with a table of pink and black gift boxes and gold-label jars"
              width={970}
              height={600}
              priority
              sizes="(max-width: 768px) 100vw, 55vw"
              className="h-auto w-full"
            />
          </div>
        </div>
      </div>
    </section>
  )
}

function MadeAtHome() {
  return (
    <section className="bg-secondary">
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 px-4 py-20 sm:px-6 md:grid-cols-[0.9fr_1fr] md:gap-16 lg:px-8 lg:py-28">
        <div className="relative aspect-square overflow-hidden rounded-lg">
          <Image
            src="/products/pro-collection.jpg"
            alt="The full Hubs & Babydoll collection of oils, butters and washes on white satin with ivy"
            fill
            sizes="(max-width: 768px) 100vw, 45vw"
            className="object-cover"
          />
        </div>
        <div className="max-w-lg">
          <h2 className="text-4xl leading-[1.05] lg:text-5xl text-balance">Made by hand, at home</h2>
          <p className="mt-5 text-lg leading-relaxed text-muted-foreground text-pretty">
            Hubs &amp; Babydoll is a small, Black-owned brand run from home. Every oil, butter and wash is
            mixed and poured in small batches with shea and mango butters, jojoba and essential oils.
          </p>
          <p className="mt-4 leading-relaxed text-muted-foreground text-pretty">
            Order online for shipping, or pick up locally when you check out.
          </p>
          <Link href="/about" className="mt-8 inline-block text-sm font-semibold underline underline-offset-4">
            Read our story
          </Link>
        </div>
      </div>
    </section>
  )
}

export default function Home() {
  return (
    <>
      <Hero />
      <GiftBoxes />
      <FeaturedProducts excludeBoxes />
      <MadeAtHome />
      <InstagramReel />
    </>
  )
}
