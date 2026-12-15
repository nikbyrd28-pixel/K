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

// The owner's live edits (prices, photos, hidden products, new products) are
// saved in the Supabase table `hb_products` from the Studio page (/admin).
// This anon key is public and read-only for that table.
import { SUPA_URL, SUPA_KEY } from '@/lib/supabase'

const fetcher = (url: string) =>
  fetch(url, {
    headers: { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` },
    // A hung backend must never leave shoppers on a skeleton: after 8s the
    // request fails, the built-in catalog shows, and SWR retries in the
    // background so the owner's saved prices and stock still arrive.
    signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(8000) : undefined,
  }).then((res) => {
    if (!res.ok) throw new Error(`hb_products ${res.status}`)
    return res.json()
  })

export function useProducts() {
  // Load the owner's saved edits; the built-in catalog is the fallback, so the
  // shop is never empty even before any edits (or if the backend is unreachable).
  const { data, error } = useSWR<ProductRow[]>(
    `${SUPA_URL}/rest/v1/hb_products?select=*`,
    fetcher,
    { revalidateOnFocus: false },
  )
  const rows = Array.isArray(data) ? data : []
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

  return { products, isLoading, error: error as Error | null }
}
