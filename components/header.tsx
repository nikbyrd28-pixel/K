'use client'

import { useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ShoppingCart, Menu, X } from 'lucide-react'
import { useShoppingCart } from './shopping-cart-provider'

const NAV_LINKS = [
  { href: '/shop', label: 'Shop' },
  { href: '/quiz', label: 'Scent quiz' },
  { href: '/about', label: 'Our story' },
  { href: '/faq', label: 'FAQ' },
]

export function Header() {
  const { cartCount, openCart } = useShoppingCart()
  const [menuOpen, setMenuOpen] = useState(false)
  const pathname = usePathname()

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          <Link href="/" className="flex items-center gap-3" aria-label="Hubs & Babydoll home">
            <div className="w-10 h-10 relative">
              <Image
                src="/logo-transparent.png"
                alt="Hubs & Babydoll"
                fill
                priority
                sizes="44px"
                className="object-contain"
              />
            </div>
            <span className="hidden font-heading text-xl font-medium sm:inline">Hubs &amp; Babydoll</span>
          </Link>

          {/* Desktop nav */}
          <nav className="hidden sm:flex items-center gap-7">
            {NAV_LINKS.map((link) => {
              const active = pathname === link.href || pathname.startsWith(link.href + '/')
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? 'page' : undefined}
                  className={`text-sm transition-colors ${
                    active ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {link.label}
                </Link>
              )
            })}
            <button onClick={openCart} className="relative flex h-11 w-11 items-center justify-center rounded-md hover:bg-muted" aria-label="Open shopping cart">
              <ShoppingCart className="w-[18px] h-[18px] text-foreground" />
              {cartCount > 0 && (
                <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-pink px-1 text-[10px] font-bold text-ink">
                  {cartCount}
                </span>
              )}
            </button>
          </nav>

          {/* Mobile controls */}
          <div className="flex items-center gap-1 sm:hidden">
            <button onClick={openCart} className="relative flex h-11 w-11 items-center justify-center rounded-md hover:bg-muted" aria-label="Open shopping cart">
              <ShoppingCart className="w-5 h-5 text-foreground" />
              {cartCount > 0 && (
                <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-pink px-1 text-[10px] font-bold text-ink">
                  {cartCount}
                </span>
              )}
            </button>
            <button
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              className="flex h-11 w-11 items-center justify-center rounded-md hover:bg-muted"
            >
              {menuOpen ? (
                <X className="w-6 h-6 text-foreground" />
              ) : (
                <Menu className="w-6 h-6 text-foreground" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile menu panel */}
      <div
        className={`sm:hidden overflow-hidden border-t border-border transition-[max-height] duration-300 ease-out ${
          menuOpen ? 'max-h-64' : 'max-h-0'
        }`}
      >
        <nav className="flex flex-col px-4 py-2">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setMenuOpen(false)}
              className="py-4 border-b border-border last:border-b-0 text-base text-foreground"
            >
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  )
}
