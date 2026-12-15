import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import '@fontsource-variable/bodoni-moda'
import '@fontsource-variable/figtree'
import { SiteShell } from '@/components/site-shell'
import { AnalyticsTracker } from '@/components/analytics-tracker'
import './globals.css'


const siteUrl = 'https://hubsandbabydoll.com'
const siteName = 'Hubs & Babydoll'
const title = 'Hubs & Babydoll — Body Care & Wellness Essentials'
const description =
  'Handcrafted body care and wellness essentials, thoughtfully curated to help the people who care for everyone else feel seen, heard, and appreciated.'

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: title,
    template: `%s | ${siteName}`,
  },
  description,
  applicationName: siteName,
  keywords: [
    'body care',
    'wellness essentials',
    'handcrafted body care',
    'self care',
    'bath and body',
    'natural skincare',
    'wellness gifts',
    'caregiver gifts',
    'Hubs & Babydoll',
  ],
  authors: [{ name: siteName }],
  creator: siteName,
  publisher: siteName,
  alternates: {
    canonical: '/',
  },
  category: 'shopping',
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: siteUrl,
    siteName,
    title,
    description,
    images: [
      {
        url: '/og.png',
        width: 1200,
        height: 630,
        alt: 'Hubs & Babydoll body care and wellness essentials',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: ['/og.png'],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
  icons: {
    icon: [
      {
        url: '/icon-light-32x32.png',
        media: '(prefers-color-scheme: light)',
      },
      {
        url: '/icon-dark-32x32.png',
        media: '(prefers-color-scheme: dark)',
      },
      {
        url: '/icon.svg',
        type: 'image/svg+xml',
      },
    ],
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FFFAFB' },
    { media: '(prefers-color-scheme: dark)', color: '#160F12' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${siteUrl}/#organization`,
        name: siteName,
        url: siteUrl,
        description,
        logo: `${siteUrl}/logo.png`,
        image: `${siteUrl}/hero.png`,
        slogan: 'Those who pour into others deserve to be poured into',
        sameAs: ['https://www.instagram.com/hubs_babydoll'],
      },
      {
        '@type': 'WebSite',
        '@id': `${siteUrl}/#website`,
        name: siteName,
        url: siteUrl,
        description,
        publisher: { '@id': `${siteUrl}/#organization` },
        inLanguage: 'en-US',
      },
      {
        '@type': 'OnlineStore',
        name: siteName,
        url: `${siteUrl}/shop`,
        image: `${siteUrl}/hero.png`,
        parentOrganization: { '@id': `${siteUrl}/#organization` },
      },
    ],
  }

  return (
    <html lang="en" className="bg-background">
      <body className="font-sans antialiased">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
        />
        <SiteShell>{children}</SiteShell>
        <AnalyticsTracker />
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
