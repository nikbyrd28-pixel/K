import { mergeCatalog, type ProductRow, type CatalogSize } from '@/lib/catalog'

export interface Product {
  id: string
  handle: string
  title: string
  description: string
  image: string
  image2: string
  imageAlt: string
  price: string
  variantId: string
  variants: ProductVariant[]
  /** Live sizes from the DB (via mergeCatalog). getMerch reads these so price
   *  changes in the admin panel are immediately reflected on the storefront. */
  liveSizes: CatalogSize[]
}

export interface ProductVariant {
  id: string
  title: string
  price: string
  currencyCode: string
  availableForSale: boolean
  selectedOptions: Array<{ name: string; value: string }>
}

// Products come straight from lib/catalog.ts: the one file to edit for
// prices, wording, sizes, photos, and sold-out flags. Nothing to load, so the
// shop never waits on a backend.
export function useProducts() {
  const rows: ProductRow[] = []
  const isLoading = false

  const products: Product[] = mergeCatalog(rows)
    .filter((item) => item.active !== false)
    .map((item) => ({
      id: `hb-${item.handle}`,
      handle: item.handle,
      title: item.name,
      description: item.description,
      image: item.image,
      image2: item.image2 || '',
      imageAlt: item.imageAlt,
      price: item.sizes[0]?.price?.toFixed(2) ?? '0',
      variantId: `hb-${item.handle}-v`,
      variants: [],
      liveSizes: item.sizes,
    }))

  return { products, isLoading, error: null as Error | null }
}
