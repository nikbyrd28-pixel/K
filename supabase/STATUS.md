# Backend rebuild: work in progress

Written but NOT yet tested or deployed:
- migrations/0001_init.sql (tables, RLS, storage buckets)
- functions/_shared (http, db, auth helpers)
- functions/hb-admin (every action the /admin dashboard calls)

Still to write: hb-discount, hb-notify, hb-optin, hb-square-checkout,
hb-affiliates, hb-studio, config.toml, seed data, deploy README.

Do not deploy until each function has been checked against the front-end
calls in app/admin, app/checkout, app/affiliates and app/studio.
