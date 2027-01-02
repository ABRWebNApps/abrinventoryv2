# ABR Storefront — integration draft (5-min scoped plan)

Reference UIs: jumia.com.ng (category rail + dropdown, dense product grid, discount
badges, account/wishlist/cart header) and temu.com (hero carousel, deal rails).
Gadgets only (phones, laptops, audio, accessories, power). Brand colours stay
(`brand-gold`, `brand-surface`, dark ink). No new deps except `react-router-dom`.

## Where the code goes

Today one Vite SPA serves both the public landing page and the POS
(`components/LandingPage.tsx` + `App.tsx` view switch), with `WebsiteAdmin.tsx`
(210 lines) as the only web tooling. That cannot carry a real storefront: no
routes, no SEO, no cart, no customer accounts.

Two surfaces, one repo, one Supabase project, one deploy:

    /            storefront entry   (new, own bundle, indexable)
    /admin       existing POS app   (unchanged views, gains website module)

Implementation: second Vite entry (`shop.html` -> `shop.tsx`) with
`react-router-dom`, `base: '/'`, and a Vercel rewrite that splits `/admin/*`
from everything else. Marketing pages (categories, products) get prerendered at
build so Google sees real HTML — a pure client SPA will not rank against Jumia.

## Schema — migration `0017_storefront.sql`

    store_categories  id, name, slug, parent_id, sort, image_url, is_visible
    store_products    id, item_id -> items, slug, title, description, images[],
                      web_price, compare_at_price, category_id, specs jsonb,
                      is_published, sort
    customers         id -> auth.users, phone, default_address jsonb, is_blocked
    wishlist_items    user_id, product_id, created_at        (unique pair)
    cart_items        user_id (nullable), anon_id, product_id, qty
    orders            id, user_id (nullable = guest), status, subtotal,
                      delivery_fee, total, address jsonb, payment_method,
                      reference, created_at
    order_items       order_id, product_id, title_snapshot, unit_price, qty
    site_settings     single row: brand tokens, hero slides jsonb,
                      homepage blocks jsonb, contact, seo defaults

Stock is never duplicated: `store_products.item_id` points at the existing
`items` table, so POS sales and web orders draw the same quantity.

RLS: anon reads published products/categories/settings only; customers read and
write their own wishlist, cart and orders; staff tables untouched. Order status
transitions (`pending -> paid -> packed -> delivered`) are enforced server-side
in a Postgres function, not the client.

## Storefront UI (Jumia-referenced, ABR-branded)

- Sticky header: logo, search, account, wishlist, cart count. Under it a
  category rail with hover/tap dropdowns that link to `/c/:slug` pages — the
  rail order is admin-controlled, exactly like Jumia's "All categories".
- Hero: full-width carousel (3-5 slides, admin-editable image + link + caption).
- Home sections: Today's deals (compare_at_price badge), New arrivals, category
  tiles, brand strip.
- Category page: filter sidebar (price, brand, condition), grid of cards with
  price, strike-through old price, discount %, stock state.
- Product page: gallery, specs table, price block, add to cart / wishlist,
  delivery note, related items, JSON-LD `Product`.
- Cart + checkout: guest cart in localStorage, merged on login; delivery
  address form; Paystack later — v1 is bank transfer + pay on delivery with a
  manual confirm in admin.
- Account: signup/login (Supabase auth, separate `customers` row), orders,
  wishlist, addresses.
- Mobile-first 375/414. No carousels that hijack scroll; no autoplay video.

Anti-slop rules: real product photography only (no gradient blobs, no glass
cards, no emoji icons), one accent colour per surface, 8px spacing scale,
nothing animating on scroll, no lorem, prices always visible.

## Admin (in the existing POS app, under Website Admin)

Replace the current 210-line page with tabs:

1. Dashboard — visits, orders today, low stock on published items.
2. Hero & homepage — slides, section order/visibility, announcement bar.
3. Categories — CRUD, drag order, visibility, images (drives the top rail).
4. Products — publish/unpublish from `items`, set slug, web price, compare-at,
   images, specs, category.
5. Orders — list, detail, status transitions, refund flag.
6. Customers — list, block/unblock, order history, manual account creation.
7. Theme & content — brand tokens, about/contact/policy text, SEO defaults.

Every write goes through an authenticated API route or an RLS-protected
PostgREST call; the browser never holds the service-role key.

## Phases (each one shippable)

1. `0017` migration + seed categories from `brands`/`items`, publish a first
   batch of gadgets.
2. Storefront shell: routes, header + category rail/dropdown, hero, grid,
   product page (read-only, no cart).
3. Customer auth + wishlist + cart persistence.
4. Checkout + orders + admin Orders tab.
5. Admin: hero/categories/products/customers management.
6. SEO + perf: slugs, sitemap, JSON-LD, image sizes, prerender, Lighthouse pass.

## Constraints

- Do not touch POS views (Sales, Stock Control, Reports) beyond the menu order
  already shipped.
- Keep the USB scanner flows keyboard-first; they live in POS only.
- No dependency beyond `react-router-dom`; no component library swap.
- Deploy stays push-to-main -> Vercel; store at the root domain, POS at `/admin`.
