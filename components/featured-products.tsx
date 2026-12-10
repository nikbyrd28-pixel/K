'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ProductCard } from '@/components/product-card'
import { useProducts } from '@/hooks/use-products'
import { getMerch } from '@/lib/merchandising'

/** Scents in the line. A product belongs to a scent when its name contains it. */
const SCENTS = ['Bay Rum', 'Jasmine & Gardenia', 'Lavender Rose', 'Chocolate', 'Peppermint'] as const

/** Products whose name doesn't spell out their scent. */
const SCENT_BY_HANDLE: Record<string, string> = {
  'seen-lavender-box': 'Lavender Rose',
  'heard-bay-rum-box': 'Bay Rum',
}

const matchesScent = (handle: string, name: string, scent: string) =>
  (SCENT_BY_HANDLE[handle] ?? name).toLowerCase().includes(scent.toLowerCase())

/** The two signature boxes get their own section on the home page. */
const BOX_HANDLES = new Set(['seen-lavender-box', 'heard-bay-rum-box'])

/**
 * Product grid with a scent filter. Renders the built-in catalog straight away
 * (use-products falls back to it), so shoppers never wait on a spinner.
 */
export function FeaturedProducts({
  excludeBoxes = false,
  heading = 'Shop by scent',
  headingLevel = 'h2',
  intro = 'Five scents across oils, butters, washes and beard care.',
}: {
  excludeBoxes?: boolean
  heading?: string
  headingLevel?: 'h1' | 'h2'
  intro?: string
}) {
  const { products, isLoading } = useProducts()
  const [scent, setScent] = useState<string | null>(null)
  const Heading = headingLevel

  const pool = excludeBoxes ? products.filter((p) => !BOX_HANDLES.has(p.handle)) : products
  const shown = scent ? pool.filter((p) => matchesScent(p.handle, getMerch(p).name, scent)) : pool

  return (
    <section id="products" className="py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="max-w-xl">
            <Heading className="text-4xl leading-[1.05] lg:text-5xl text-balance">{heading}</Heading>
            <p className="mt-3 text-muted-foreground text-pretty">
              {intro}{' '}
              <Link href="/quiz" className="font-medium text-foreground underline underline-offset-4">
                Not sure which? Take the scent quiz.
              </Link>
            </p>
          </div>
        </div>

        <div className="mt-8 flex flex-wrap gap-2" role="group" aria-label="Filter by scent">
          {[null, ...SCENTS].map((s) => {
            const active = scent === s
            return (
              <button
                key={s ?? 'all'}
                type="button"
                aria-pressed={active}
                onClick={() => setScent(s)}
                className={[
                  'min-h-11 rounded-full border px-4 text-sm transition-colors',
                  active ? 'border-foreground bg-foreground text-background' : 'border-control hover:border-foreground',
                ].join(' ')}
              >
                {s ?? 'All scents'}
              </button>
            )
          })}
        </div>

        {/* Skeleton until the owner's saved edits load (max 4s), so hidden
            products and old prices are never shown or sold. */}
        <div
          className="mt-10 grid grid-cols-1 gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-4"
          aria-busy={isLoading}
        >
          {isLoading
            ? Array.from({ length: 8 }, (_, i) => (
                <div key={i} aria-hidden="true">
                  <div className="aspect-square animate-pulse rounded-md bg-muted" />
                  <div className="mt-4 h-5 w-2/3 animate-pulse rounded bg-muted" />
                  <div className="mt-2 h-4 w-full animate-pulse rounded bg-muted" />
                  <div className="mt-5 h-11 w-full animate-pulse rounded-md bg-muted" />
                </div>
              ))
            : shown.map((product) => <ProductCard key={product.id} product={product} />)}
        </div>

        {!isLoading && shown.length === 0 && (
          <p className="mt-10 text-muted-foreground">
            Nothing in this scent right now.{' '}
            <button type="button" onClick={() => setScent(null)} className="font-medium text-foreground underline underline-offset-4">
              Show all scents
            </button>
          </p>
        )}
      </div>
    </section>
  )
}
