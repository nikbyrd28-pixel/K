import Image from 'next/image'
import Link from 'next/link'
import { InstagramIcon, TikTokIcon } from '@/components/social-icons'
import { Newsletter } from '@/components/newsletter'

export function SiteFooter() {
  return (
    <footer className="bg-background border-t border-border">
      <Newsletter />

      <div className="border-t border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-10 flex flex-col items-center gap-6">
          <Link href="/" className="relative w-16 h-16" aria-label="Hubs & Babydoll home">
            <Image src="/logo-transparent.png" alt="Hubs & Babydoll" fill className="object-contain" />
          </Link>

          <nav className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
            {[
              { href: '/shop', label: 'Shop' },
              { href: '/about', label: 'Our story' },
              { href: '/faq', label: 'FAQ' },
              { href: '/affiliates', label: 'Affiliates' },
              { href: '/shipping-policy', label: 'Shipping' },
              { href: '/refund-policy', label: 'Refunds' },
              { href: '/privacy-policy', label: 'Privacy' },
            ].map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-sm text-muted-foreground hover:text-foreground"
              >
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-6">
            <a
              href="https://www.instagram.com/hubs_babydoll"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Hubs & Babydoll on Instagram"
              className="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <InstagramIcon className="w-5 h-5" />
            </a>
            <a
              href="https://www.tiktok.com/@hubs_babydoll"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Hubs & Babydoll on TikTok"
              className="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <TikTokIcon className="w-5 h-5" />
            </a>
            <a
              href="mailto:hubsbabydoll@gmail.com"
              aria-label="Email Hubs & Babydoll"
              className="flex h-11 items-center px-2 text-sm font-medium text-muted-foreground hover:text-foreground"
            >
              Email
            </a>
          </div>
          <p className="text-center text-sm text-muted-foreground">© 2026 Hubs &amp; Babydoll</p>
        </div>
      </div>
    </footer>
  )
}
