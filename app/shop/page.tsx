import type { Metadata } from 'next'
import { FeaturedProducts } from '@/components/featured-products'

export const metadata: Metadata = {
  title: 'Shop',
  description: 'Handmade body oils, body butters, washes, beard care and gift boxes from Hubs & Babydoll.',
  alternates: { canonical: '/shop' },
}

export default function ShopPage() {
  return (
    <FeaturedProducts
      heading="Shop everything"
      headingLevel="h1"
      intro="Gift boxes, body oils, butters, washes and beard care in five scents."
    />
  )
}
