# CGA Partner Tracker

Free affiliate/partner tracker for Curly Girl Accessories. Every partner has a Shopify discount code (e.g. `lana10`). Once an hour a GitHub Action reads new Shopify orders, works out each partner's commission and publishes two pages on GitHub Pages:

- **Partner sign-in (main)** – `https://curlygirlaccessories.com/pages/affiliates#login` – each partner uses her code as username and her own password. The first time (or after forgetting it) she creates the password with the PIN from her invite.
- **Backup partner page** – `https://basar28.github.io/cga-affiliates/` – code + PIN only.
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
| Add a partner | Just create her discount code in Shopify ending in 10 (e.g. `maya10`). Within the hour she appears on the admin page, marked *new*, at 10%. |
| Change a name or %, or stop counting someone | Add/edit her line in `affiliates.json` (it overrides the automatic values) |
| Refresh now | Actions tab → *Update affiliate dashboard* → *Run workflow* |

## Secrets (Settings → Secrets and variables → Actions)
| Name | What |
|---|---|
| `SHOPIFY_CLIENT_ID` | Client ID of the custom app from the Shopify Dev Dashboard |
| `SHOPIFY_CLIENT_SECRET` | Its client secret |
| `ADMIN_PASSWORD` | Password for admin.html (choose your own) |
| `PIN_SECRET` | Optional. Partner PINs are made from it (falls back to the Shopify client secret). Changing it changes every PIN. |

Optional: `SHOPIFY_ADMIN_TOKEN` (a `shpat_…` Admin API token) can be used instead of the client ID/secret.

The Shopify app needs the `read_orders` and `read_discounts` scopes. Automatic adding is set in `config.json` (`autoAdd`, `autoAddPattern`, `defaultRate`).

## Sign-in server (Cloudflare Worker)
`worker/worker.js` runs on Cloudflare's free plan as `cga-partners` (https://cga-partners.nayefalturjuman.workers.dev) with a KV namespace bound as `PARTNERS`. It stores each partner's password (hashed) and hands the browser her PIN after a correct sign-in. To change it: Cloudflare dashboard → Workers → cga-partners → Edit code, paste the file, Deploy. The Shopify section `sections/cga-partners.liquid` has theme settings for the server URL and the data folder.

## App
Main address: **https://cga-partners.pages.dev** (Cloudflare Pages project `cga-partners`, `cloudflare/` folder, which serves this GitHub Pages site).
- Web app: open the dashboard in Chrome and tap *Install app* (or browser menu → Install / Add to home screen).
- Android: https://github.com/basar28/cga-affiliates/releases/latest/download/cga-partners.apk (built by `.github/workflows/apk.yml` from `android/`).
- The old backup partner page (code + PIN) is now `partner.html`.
