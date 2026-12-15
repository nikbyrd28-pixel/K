import useSWR from 'swr'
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

export type ShopSettings = { shippingFlat: number; shippingNote: string }
export const DEFAULT_SHOP_SETTINGS: ShopSettings = { shippingFlat: 12, shippingNote: 'Ships in 2-3 business days.' }
type CatalogResponse = { products: ProductRow[]; settings: ShopSettings }

// The owner's live edits (prices, wording, photos, sold out, hidden, new
// products, shipping) come from /api/catalog, layered over lib/catalog.ts.
// If that can't load, the built-in list shows and SWR keeps retrying.
const fetcher = (url: string) =>
  fetch(url, { signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(8000) : undefined }).then((res) => {
    if (!res.ok) throw new Error(`catalog ${res.status}`)
    return res.json() as Promise<CatalogResponse>
  })

const useCatalog = () => useSWR<CatalogResponse>('/api/catalog', fetcher, { revalidateOnFocus: false })

/** Shipping price and note the owner set. */
export function useShopSettings(): ShopSettings {
  const { data } = useCatalog()
  return data?.settings ?? DEFAULT_SHOP_SETTINGS
}

export function useProducts() {
  const { data, error } = useCatalog()
  const rows = Array.isArray(data?.products) ? data!.products : []
  // Add-to-cart waits for saved edits so hidden items and old prices are never sold.
  const isLoading = !data && !error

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

  return { products, isLoading, error: (error as Error) ?? null }
}
