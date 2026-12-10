'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ProductCard } from '@/components/product-card'
import { useProducts } from '@/hooks/use-products'

/** Scents in the line. A product belongs to a scent when its name contains it. */
const SCENTS = ['Bay Rum', 'Jasmine & Gardenia', 'Lavender Rose', 'Chocolate', 'Peppermint'] as const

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
}: {
  excludeBoxes?: boolean
  heading?: string
  headingLevel?: 'h1' | 'h2'
}) {
  const { products } = useProducts()
  const [scent, setScent] = useState<string | null>(null)
  const Heading = headingLevel

  const pool = excludeBoxes ? products.filter((p) => !BOX_HANDLES.has(p.handle)) : products
  const shown = scent ? pool.filter((p) => p.title.toLowerCase().includes(scent.toLowerCase())) : pool

  return (
    <section id="products" className="py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="max-w-xl">
            <Heading className="text-4xl leading-[1.05] lg:text-5xl text-balance">{heading}</Heading>
            <p className="mt-3 text-muted-foreground text-pretty">
              Five scents, each in an oil, a butter or a wash.{' '}
              <Link href="/quiz" className="font-medium text-foreground underline underline-offset-4">
                Not sure which? Take the 30-second scent quiz.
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
                  'rounded-full border px-4 py-2 text-sm transition-colors',
                  active ? 'border-foreground bg-foreground text-background' : 'border-input hover:border-foreground',
                ].join(' ')}
              >
                {s ?? 'All scents'}
              </button>
            )
          })}
        </div>

        <div className="mt-10 grid grid-cols-1 gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-4">
          {shown.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>

        {shown.length === 0 && (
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
