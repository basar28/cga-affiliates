# CGA Partner Tracker

Free affiliate/partner tracker for Curly Girl Accessories. Every partner has a Shopify discount code (e.g. `lana10`). Once an hour a GitHub Action reads new Shopify orders, works out each partner's commission and publishes two pages on GitHub Pages:

- **Partner page** – `https://basar28.github.io/cga-affiliates/` – each partner signs in with their code + PIN and sees only their own orders and earnings.
- **Admin page** – `https://basar28.github.io/cga-affiliates/admin.html` – you sign in with your admin password and see everyone, their PINs, invite messages, and what you owe.

All numbers are encrypted before they are published (AES-256, each partner with their own PIN, the admin view with your password), so the public site shows nothing without the right PIN or password.

## Rules
- Commission: `rate` in `affiliates.json` (10% default) × order subtotal after discount, excluding delivery.
- **Earned** when the order is paid (COD orders count once marked paid). **Pending** until then. Cancelled, voided or refunded orders are excluded; partial refunds reduce the amount.
- Counting starts at `start` in `config.json`.

## Everyday use
| Task | How |
|---|---|
| Record a payment | Add a line to `payouts.csv`: `code,date,amount,note` |
| Add / remove a partner, change % | Edit `affiliates.json` |
| Refresh now | Actions tab → *Update affiliate dashboard* → *Run workflow* |

## Secrets (Settings → Secrets and variables → Actions)
| Name | What |
|---|---|
| `SHOPIFY_CLIENT_ID` | Client ID of the custom app from the Shopify Dev Dashboard |
| `SHOPIFY_CLIENT_SECRET` | Its client secret |
| `ADMIN_PASSWORD` | Password for admin.html (choose your own) |
| `PIN_SECRET` | Optional. Partner PINs are made from it (falls back to the Shopify client secret). Changing it changes every PIN. |

Optional: `SHOPIFY_ADMIN_TOKEN` (a `shpat_…` Admin API token) can be used instead of the client ID/secret.

The Shopify app only needs the `read_orders` scope.
