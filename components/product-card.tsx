'use client'

import { useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useShoppingCart } from '@/components/shopping-cart-provider'
import { getMerch } from '@/lib/merchandising'
import type { Product } from '@/hooks/use-products'
import { cartItemId, cartItemTitle } from '@/lib/cart'

export function ProductCard({ product, disabled = false }: { product: Product; disabled?: boolean }) {
  const { addToCart } = useShoppingCart()
  const { name, description, sizes, badge, allSoldOut } = getMerch(product)

  const firstAvailable = sizes.findIndex((s) => !s.soldOut)
  const [selected, setSelected] = useState(firstAvailable === -1 ? 0 : firstAvailable)
  const sel = sizes[selected]

  const handleAdd = () => {
    if (disabled || !sel || sel.soldOut) return
    addToCart({
      id: cartItemId(product.handle, sel.label),
      variantId: sel.variantId ?? product.variantId,
      title: cartItemTitle(name, sel.label),
      price: sel.price,
      quantity: 1,
      image: product.image,
    })
  }

  return (
    <article className="flex flex-col">
      <Link
        href={`/shop/${product.handle}`}
        className="group relative block aspect-square overflow-hidden rounded-md bg-pink-soft"
        aria-label={`View ${name}`}
      >
        {product.image ? (
          <Image
            src={product.image}
            alt={product.imageAlt || name}
            fill
            className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
          />
        ) : null}
        {badge && !allSoldOut && (
          <span className="absolute top-3 left-3 rounded-full bg-satin px-3 py-1 text-xs font-medium text-ink">
            {badge}
          </span>
        )}
        {allSoldOut && (
          <span className="absolute top-3 left-3 rounded-full bg-ink px-3 py-1 text-xs font-medium text-satin">
            Sold out
          </span>
        )}
      </Link>

      <div className="mt-4 flex items-baseline justify-between gap-3">
        <h3 className="text-lg leading-snug text-balance">
          <Link href={`/shop/${product.handle}`} className="hover:underline underline-offset-4">
            {name}
          </Link>
        </h3>
        {sel && !sel.soldOut && <span className="shrink-0 text-base font-semibold">${sel.price}</span>}
      </div>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground line-clamp-2 text-pretty">
        {description}
      </p>

      <div className="mt-auto pt-4">
        {sizes.length > 1 && (
          <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label={`${name} size`}>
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
                    'min-h-11 rounded-full border px-4 text-sm transition-colors',
                    size.soldOut
                      ? 'cursor-not-allowed border-border text-muted-foreground line-through'
                      : isSelected
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-control hover:border-foreground',
                  ].join(' ')}
                >
                  {size.label} <span className="font-semibold">${size.price}</span>
                </button>
              )
            })}
          </div>
        )}

        <button
          type="button"
          onClick={handleAdd}
          disabled={disabled || allSoldOut || !sel || sel.soldOut}
          className="h-11 w-full rounded-md border border-foreground text-sm font-semibold transition-colors hover:bg-foreground hover:text-background active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-foreground"
        >
          {allSoldOut ? 'Sold out' : 'Add to cart'}
        </button>
      </div>
    </article>
  )
}
