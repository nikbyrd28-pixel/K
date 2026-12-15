'use client'

import { useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ChevronLeft, Loader2, Leaf, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ProductCard } from '@/components/product-card'
import { useShoppingCart } from '@/components/shopping-cart-provider'
import { useProducts } from '@/hooks/use-products'
import { cartItemId, cartItemTitle } from '@/lib/cart'
import { getMerch } from '@/lib/merchandising'

export default function ProductDetailPage() {
  const params = useParams<{ handle: string }>()
  const handle = params?.handle
  const { products, isLoading } = useProducts()
  const { addToCart, openCart } = useShoppingCart()
  const [added, setAdded] = useState(false)

  // null means "no explicit user choice yet" — we fall back to the first available size
  const [picked, setPicked] = useState<number | null>(null)

  const product = products.find((p) => p.handle === handle)

  const merch = product ? getMerch(product) : null
  const firstAvailable = merch ? merch.sizes.findIndex((s) => !s.soldOut) : 0
  const selected = picked ?? (firstAvailable === -1 ? 0 : firstAvailable)
  const setSelected = setPicked

  if (isLoading) {
    return (
      <div className="flex justify-center items-center py-40">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
      </div>
    )
  }

  // If saved edits can't load, the built-in catalog still has the product.
  if (!product || !merch) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-32 text-center">
        <h1 className="text-3xl mb-4">We can&apos;t find that product</h1>
        <p className="text-muted-foreground mb-8">
          Browse the shop to see what&apos;s available.
        </p>
        <Button
          render={<Link href="/shop">Back to shop</Link>}
          className="h-11 rounded-md px-6 text-sm font-semibold"
        />
      </div>
    )
  }

  const { name, description: merchDescription, sizes, badge, allSoldOut } = merch
  // Prefer the full live Shopify description; fall back to curated copy only when missing
  const description = product.description?.trim() || merchDescription
  const sel = sizes[selected]

  const handleAdd = () => {
    if (!sel || sel.soldOut) return
    addToCart({
      id: cartItemId(product.handle, sel.label),
      variantId: sel.variantId ?? `${product.variantId}-${selected}`,
      title: cartItemTitle(name, sel.label),
      price: sel.price,
      quantity: 1,
      image: product.image,
    })
    setAdded(true)
    setTimeout(() => setAdded(false), 1800)
    openCart()
  }

  const related = products.filter((p) => p.handle !== product.handle).slice(0, 3)

  const inStock = !allSoldOut
  const prices = sizes.filter((s) => !s.soldOut).map((s) => s.price)
  const fallbackPrice = sel?.price ?? (sizes.length > 0 ? sizes[0].price : 0)
  const productJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name,
    description,
    image: product.image
      ? product.image.startsWith('http')
        ? product.image
        : `https://hubsandbabydoll.com${product.image}`
      : undefined,
    brand: { '@type': 'Brand', name: 'Hubs & Babydoll' },
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'USD',
      lowPrice: prices.length ? Math.min(...prices) : fallbackPrice,
      highPrice: prices.length ? Math.max(...prices) : fallbackPrice,
      offerCount: sizes.length,
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      url: `https://hubsandbabydoll.com/shop/${product.handle}`,
    },
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd).replace(/</g, '\\u003c') }}
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8">
        <Link
          href="/shop"
          className="inline-flex h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="w-4 h-4" /> Back to shop
        </Link>
      </div>

      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-16">
          {/* Full product image (+ styled lifestyle shot below when available) */}
          <div className="flex flex-col gap-4">
          <div className="relative aspect-square overflow-hidden rounded-lg bg-pink-soft">
            {product.image ? (
              <Image
                src={product.image}
                alt={product.imageAlt || name}
                fill
                priority
                className="object-cover"
                sizes="(max-width: 1024px) 100vw, 50vw"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <Leaf className="w-10 h-10 text-muted-foreground" />
              </div>
            )}
            {badge && (
              <span className="absolute top-4 left-4 rounded-full bg-satin px-3 py-1 text-xs font-medium text-ink">
                {badge}
              </span>
            )}
          </div>
          {product.image2 && (
            <div className="relative aspect-square overflow-hidden rounded-lg bg-pink-soft">
              <Image
                src={product.image2}
                alt={`${name}, styled with its scent notes`}
                fill
                className="object-cover"
                sizes="(max-width: 1024px) 100vw, 50vw"
              />
            </div>
          )}
          </div>

          {/* Details + buy */}
          <div className="flex flex-col">
            <h1 className="text-4xl lg:text-5xl leading-[1.08] text-balance">
              {name}
            </h1>
            <p className="font-heading text-3xl mt-4">
              {sel && !sel.soldOut ? `$${sel.price}` : 'Sold out'}
            </p>

            <p className="text-base text-muted-foreground mt-6 leading-relaxed text-pretty">
              {description}
            </p>

            <div className="mt-8">
              <span id="size-label" className="text-sm font-medium">
                Size
              </span>
              <div className="flex flex-wrap gap-3 mt-3" role="radiogroup" aria-labelledby="size-label">
                {sizes.map((size, i) => {
                  const isSelected = i === selected
                  return (
                    <button
                      key={size.label}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      disabled={size.soldOut}
                      onClick={() => setSelected(i)}
                      className={[
                        'flex flex-col items-start rounded-md border px-4 py-3 transition-colors text-left min-w-[7rem]',
                        size.soldOut
                          ? 'border-control text-muted-foreground cursor-not-allowed line-through'
                          : isSelected
                            ? 'border-foreground ring-1 ring-foreground text-foreground'
                            : 'border-control text-foreground hover:border-foreground',
                      ].join(' ')}
                    >
                      <span className="text-sm">{size.label}</span>
                      <span className="text-lg font-semibold leading-none mt-1">
                        {size.soldOut ? 'Sold out' : `$${size.price}`}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <Button
              onClick={handleAdd}
              disabled={allSoldOut || !sel || sel.soldOut}
              className="mt-8 h-12 w-full rounded-md bg-foreground px-12 text-sm font-semibold text-background hover:bg-foreground/90 active:scale-[0.98] disabled:opacity-50 sm:w-auto sm:self-start"
            >
              {added ? (
                <span className="flex items-center gap-2">
                  <Check className="w-4 h-4" /> Added to cart
                </span>
              ) : allSoldOut ? (
                'Sold out'
              ) : (
                'Add to cart'
              )}
            </Button>

            <ul className="mt-10 pt-8 border-t border-border space-y-3 text-sm text-muted-foreground">
              <li>Handmade at home in small batches.</li>
              <li>Shipping or local pickup, chosen at checkout.</li>
            </ul>
          </div>
        </div>
      </section>

      {related.length > 0 && (
        <section className="py-16 lg:py-24 bg-secondary border-t border-border">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-3xl lg:text-4xl mb-10 text-balance">You may also like</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-14">
              {related.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  )
}
