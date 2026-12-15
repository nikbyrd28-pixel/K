/**
 * The owner's start page. Orders, payments and customers live in Square (her
 * built-in CRM); order, signup and affiliate alerts arrive by email.
 */
const TILES = [
  {
    title: 'Orders & payments',
    body: 'Every card payment, with the items, buyer, and shipping address. Refunds happen here too.',
    href: 'https://app.squareup.com/dashboard/sales/transactions',
    cta: 'Open Square sales',
  },
  {
    title: 'Customers (your CRM)',
    body: 'Everyone who has bought from you, with their contact details and purchase history.',
    href: 'https://app.squareup.com/dashboard/customers/directory',
    cta: 'Open Square customers',
  },
  {
    title: 'Pay-in-person orders & signups',
    body: 'These arrive in your email at hubsbabydoll@gmail.com the moment someone places them. Reply to the email to reach the customer.',
    href: 'https://mail.google.com',
    cta: 'Open Gmail',
  },
]

export function OwnerHub({ compact = false }: { compact?: boolean }) {
  return (
    <section>
      {!compact && (
        <p className="text-muted-foreground mb-6 max-w-2xl text-pretty">
          Your orders, payments, and customers are kept safely in your Square account.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        {TILES.map((t) => (
          <div key={t.title} className="flex flex-col rounded-md border border-border bg-card p-6">
            <h2 className="text-xl mb-2">{t.title}</h2>
            <p className="text-sm text-muted-foreground leading-relaxed flex-1">{t.body}</p>
            {t.href && (
            <a
              href={t.href}
              target={t.href.startsWith('http') ? '_blank' : undefined}
              rel="noopener noreferrer"
              className="mt-5 inline-flex h-11 items-center justify-center rounded-md bg-foreground px-5 text-sm font-semibold text-background hover:opacity-90"
            >
              {t.cta}
            </a>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
