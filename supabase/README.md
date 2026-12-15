# Hubs & Babydoll backend

Everything the website and dashboard need: the database (tables, security
rules, storage) and eight server functions. It lives in its own Supabase
project under the brand's own email.

## What's here

| Piece | What it does |
|---|---|
| `migrations/0001_init.sql` | Tables, row-level security on every table, rate limits on public forms, storage buckets |
| `seed.sql` | The full product list with real prices (generated from `lib/catalog.ts`) and the WELCOME10 code |
| `functions/hb-order` | The only way an order is created. Prices the cart on the server, applies the code, records the order, emails the owner, makes the Square payment link |
| `functions/hb-square-webhook` | Square tells it when a card payment completes. The only thing that marks an order paid |
| `functions/hb-admin` | The /admin dashboard: orders, customers, products, photos, codes, team logins, stats |
| `functions/hb-studio` | The /studio content pipeline (private video storage, signed links) |
| `functions/hb-affiliates` | Affiliates tab in the dashboard |
| `functions/hb-discount` | Code check at checkout, refer-a-friend codes, affiliate sign-up |
| `functions/hb-optin` | Marketing consent from the newsletter form |
| `functions/tests` | Automated tests for passwords, sessions, pricing, discounts, Square signatures |

## Security in one page

- **Public key can only:** read products, add a newsletter signup / lead, add a pageview. Each of those is size-checked and limited per IP inside the database. Orders, customers, codes, logins and videos are invisible to it.
- **Prices are never trusted from the browser.** The cart sends item ids and quantities; the server looks up prices.
- **Codes** are checked and claimed on the server, atomically, so a one-use code can't be used twice.
- **Card payments** happen on Square's own page. Orders become "paid" only from Square's signed webhook.
- **Dashboard sign-in:** passwords are stored as PBKDF2 hashes (210,000 rounds). After sign-in the browser keeps a 12-hour session token, never the password. Changing a password, role or deactivating a login signs that person out everywhere. Wrong passwords are limited to 8 per 15 minutes per address.
- **Roles** are enforced on the server for every action, not just hidden in the screen.
- **Secrets** live only in Supabase secrets. Nothing secret is in this repo.

## Set it up (about 20 minutes)

You need the Supabase CLI (`npm i -g supabase`) and a Supabase account under the brand's backup email.

1. **Create the project.** In Supabase, sign in with the backup email, make a new project (name it `hubs-and-babydoll`), pick region US East, and save the database password somewhere safe.
2. **Link this folder to it.** From the repo root:
   ```
   supabase login
   supabase link --project-ref <your-project-ref>
   ```
3. **Create the database.**
   ```
   supabase db push --include-seed
   ```
   (Or run `migrations/0001_init.sql`, then `seed.sql`, in the dashboard's SQL editor.)
4. **Set the secrets.** Make two long random values first (`openssl rand -base64 48`).
   ```
   supabase secrets set \
     SESSION_SECRET='<random 48+ characters>' \
     BOOTSTRAP_OWNER_PASSWORD='<the owner's first password, 10+ characters>' \
     SITE_URL='https://hubsandbabydoll.com' \
     ALLOWED_ORIGINS='https://hubsandbabydoll.com,https://www.hubsandbabydoll.com' \
     SQUARE_ENV='production' \
     SQUARE_ACCESS_TOKEN='<from Square Developer > Credentials>' \
     SQUARE_LOCATION_ID='<from Square Developer > Locations>' \
     SQUARE_WEBHOOK_URL='https://<project-ref>.supabase.co/functions/v1/hb-square-webhook' \
     SQUARE_WEBHOOK_SIGNATURE_KEY='<from Square Developer > Webhooks>' \
     RESEND_API_KEY='<optional, for order emails>' \
     NOTIFY_EMAIL='<where order alerts go>' \
     NOTIFY_FROM='Hubs & Babydoll <orders@hubsandbabydoll.com>' \
     SHIPPING_FLAT='12'
   ```
   Use `SQUARE_ENV='sandbox'` with sandbox credentials to test first.
5. **Deploy the functions.**
   ```
   supabase functions deploy hb-order hb-square-webhook hb-admin hb-studio hb-affiliates hb-discount hb-optin
   ```
6. **Point Square at the webhook.** Square Developer > your app > Webhooks > add subscription: URL from step 4, events `payment.created`, `payment.updated`, `refund.created`, `refund.updated`. Copy its signature key into `SQUARE_WEBHOOK_SIGNATURE_KEY` (step 4) if you haven't.
7. **Point the website at it.** In Vercel > the site's project > Settings > Environment Variables:
   - `NEXT_PUBLIC_SUPABASE_URL` = `https://<project-ref>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = the project's **anon public** key (Settings > API)

   Redeploy the site. Never put the service-role key anywhere in Vercel or the repo.
8. **First sign-in.** Go to `/admin` and sign in with the `BOOTSTRAP_OWNER_PASSWORD`. That creates the Owner login. Then, in the Team tab, change the Owner password and add other logins. The bootstrap password stops working once a login exists; you can delete that secret.

## Test checklist (do these once, in sandbox first)

- [ ] `/admin` sign-in works; refreshing the page keeps you signed in; a wrong password is refused
- [ ] Edit a price in Products; the shop shows it and checkout charges it
- [ ] Hide a product; it disappears from the shop and can't be ordered
- [ ] Place a "pay later" order with WELCOME10; it shows in Orders with the right total and the owner email arrives
- [ ] Place a card order; Square's page shows the same total; after paying, the order shows **paid**
- [ ] Studio: upload a video, attach an edit, schedule it
- [ ] Affiliates: apply on `/affiliates`, then see them in the dashboard and pause them

## Run the tests

```
cd supabase/functions
deno test --config deno.json --allow-env tests/
```

## Not done yet

- Customer-facing order confirmation emails (only the owner is emailed).
- The tests cover the security logic; the full flows above need a real project to run (step "Test checklist").
