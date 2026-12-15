'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useProducts } from '@/hooks/use-products'
import { getMerch } from '@/lib/merchandising'
import { useShoppingCart } from '@/components/shopping-cart-provider'
import { cartItemId, cartItemTitle } from '@/lib/cart'

type Box = {
  handle: string
  word: string
  forWho: string
  scent: string
  inside: string[]
  fallbackImage: string
  tone: 'pink' | 'ink'
}

// Contents come from the product descriptions in lib/catalog.ts.
const BOXES: Box[] = [
  {
    handle: 'seen-lavender-box',
    word: 'Seen',
    forWho: 'For her',
    scent: 'Lavender Rose',
    inside: ['Body oil', 'Body butter', 'Body wash'],
    fallbackImage: '/products/pro-seen-lavender-set.jpg',
    tone: 'pink',
  },
  {
    handle: 'heard-bay-rum-box',
    word: 'Heard',
    forWho: 'For him',
    scent: 'Bay Rum',
    inside: ['Body oil', 'Body butter', 'Body bar', 'Soft-touch cloths'],
    fallbackImage: '/products/pro-heard-bay-rum-set.jpg',
    tone: 'ink',
  },
]

function BoxPanel({ box }: { box: Box }) {
  const { products, isLoading } = useProducts()
  const { addToCart } = useShoppingCart()
  const product = products.find((p) => p.handle === box.handle)
  const merch = product ? getMerch(product) : null
  const size = merch?.sizes.find((s) => !s.soldOut)
  const soldOut = !size

  const add = () => {
    if (isLoading || !product || !merch || !size) return
    addToCart({
      id: cartItemId(product.handle, size.label),
      variantId: size.variantId ?? product.variantId,
      title: cartItemTitle(merch.name, size.label),
      price: size.price,
      quantity: 1,
      image: product.image,
    })
  }

  const isPink = box.tone === 'pink'

  return (
    <article
      className={[
        'flex flex-col overflow-hidden rounded-lg',
        isPink ? 'bg-pink text-ink [&_:focus-visible]:outline-ink' : 'bg-panel-dark text-satin [&_:focus-visible]:outline-satin',
      ].join(' ')}
    >
      <div className="relative aspect-[4/3]">
        <Image
          src={product?.image || box.fallbackImage}
          alt={product?.imageAlt || `${box.word} gift box`}
          fill
          className="object-cover"
          sizes="(max-width: 768px) 100vw, 50vw"
        />
      </div>

      <div className="flex flex-1 flex-col p-6 sm:p-8 lg:p-10">
        <p className="text-sm font-medium">
          {box.forWho}, in {box.scent}
        </p>
        <h3 className="mt-1 text-7xl font-medium leading-none tracking-tight sm:text-8xl">{box.word}</h3>
        {merch && <p className="mt-4 max-w-md leading-relaxed opacity-85 text-pretty">{merch.description}</p>}

        <ul className="mt-5 flex flex-wrap gap-2" aria-label="In the box">
          {box.inside.map((item) => (
            <li
              key={item}
              className={[
                'rounded-full border px-3 py-1 text-sm',
                isPink ? 'border-ink/25' : 'border-satin/25',
              ].join(' ')}
            >
              {item}
            </li>
          ))}
        </ul>

        <div className="mt-auto flex flex-wrap items-center gap-x-6 gap-y-3 pt-8">
          {size && <span className="font-heading text-4xl font-medium">${size.price}</span>}
          <button
            type="button"
            onClick={add}
            disabled={isLoading || soldOut}
            aria-busy={isLoading}
            className={[
              'h-12 rounded-md px-7 text-sm font-semibold transition-[opacity,transform] hover:opacity-90 active:scale-[0.98] disabled:opacity-40',
              isPink ? 'bg-ink text-satin' : 'bg-pink text-ink',
            ].join(' ')}
          >
            {soldOut ? 'Sold out' : 'Add to cart'}
          </button>
          <Link href={`/shop/${box.handle}`} className="text-sm font-medium underline underline-offset-4">
            See box details
          </Link>
        </div>
      </div>
    </article>
  )
}

export function GiftBoxes() {
  return (
    <section id="boxes" className="scroll-mt-20 pb-20 pt-4 lg:pb-28 lg:pt-8">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <h2 className="text-4xl leading-[1.05] lg:text-5xl text-balance">Two boxes, packed by hand</h2>
          <p className="mt-3 text-muted-foreground text-pretty">
            A full set in one scent, boxed and ready to hand over. Pick the one that fits who you&apos;re thanking.
          </p>
        </div>
        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
          {BOXES.map((box) => (
            <BoxPanel key={box.handle} box={box} />
          ))}
        </div>
      </div>
    </section>
  )
}
