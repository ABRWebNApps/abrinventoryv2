import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  StoreProduct, StoreCategory, fetchProducts, groupCategories, money, discountPct,
  getCart, setCart, addToCart, cartCount, getWishlist, toggleWishlist, placeStoreOrder,
  currentUser, signInCustomer, signUpCustomer, signOutCustomer, myOrders,
} from './catalog';

/* ── routing: pathname based, no dependency ─────────────────────────── */
const usePath = () => {
  const [path, setPath] = useState(() => window.location.pathname.replace(/\/+$/, '') || '/');
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname.replace(/\/+$/, '') || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return path;
};

export const navigate = (to: string) => {
  if (to === window.location.pathname) return;
  window.history.pushState({}, '', to);
  window.scrollTo({ top: 0 });
  window.dispatchEvent(new PopStateEvent('popstate'));
};

const Link: React.FC<{ to: string; className?: string; children: React.ReactNode; onClick?: () => void }> =
  ({ to, className, children, onClick }) => (
    <a href={to} className={className}
      onClick={(e) => { e.preventDefault(); onClick?.(); navigate(to); }}>
      {children}
    </a>
  );

/* ── header ─────────────────────────────────────────────────────────── */
const Header: React.FC<{
  categories: StoreCategory[]; cartQty: number; wishQty: number;
  query: string; onQuery: (q: string) => void; signedIn: boolean;
}> = ({ categories, cartQty, wishQty, query, onQuery, signedIn }) => {
  const [open, setOpen] = useState(false);
  return (
    <header className="shop-header">
      <div className="shop-bar">
        <Link to="/" className="shop-brand">
          <img src="/abrlogo.png" alt="ABR Technologies" width={34} height={34} />
          <span>ABR<i>Store</i></span>
        </Link>

        <form className="shop-search" onSubmit={(e) => { e.preventDefault(); navigate('/search'); }}>
          <input value={query} onChange={(e) => onQuery(e.target.value)}
            placeholder="Search phones, laptops, audio…" aria-label="Search products" />
          <button type="submit" aria-label="Search">Search</button>
        </form>

        <div className="shop-actions">
          <Link to={signedIn ? '/account' : '/signin'} className="shop-action">
            <span className="shop-action-label">Account</span>
            <small>{signedIn ? 'My orders' : 'Sign in'}</small>
          </Link>
          <Link to="/wishlist" className="shop-action">
            <span className="shop-action-label">Wishlist</span>
            <small>{wishQty} saved</small>
          </Link>
          <Link to="/cart" className="shop-action shop-cart">
            <span className="shop-action-label">Cart</span>
            <small>{cartQty} item{cartQty === 1 ? '' : 's'}</small>
            {cartQty > 0 && <b className="shop-badge">{cartQty}</b>}
          </Link>
        </div>

        <button className="shop-burger" onClick={() => setOpen(!open)} aria-label="Categories">
          {open ? '✕' : '☰'}
        </button>
      </div>

      <nav className={'shop-rail' + (open ? ' is-open' : '')} aria-label="Categories">
        <Link to="/search" className="shop-rail-all" onClick={() => setOpen(false)}>All gadgets</Link>
        {categories.map(c => (
          <div className="shop-rail-item" key={c.slug}>
            <Link to={'/c/' + c.slug} onClick={() => setOpen(false)}>{c.name}</Link>
            <div className="shop-drop">
              <p className="shop-drop-head">{c.name} <span>{c.count}</span></p>
              <Link to={'/c/' + c.slug} className="shop-drop-link" onClick={() => setOpen(false)}>
                Shop all {c.name.toLowerCase()}
              </Link>
              <Link to={'/search?q=' + encodeURIComponent(c.name)} className="shop-drop-link" onClick={() => setOpen(false)}>
                Deals in {c.name.toLowerCase()}
              </Link>
            </div>
          </div>
        ))}
      </nav>
    </header>
  );
};

/* ── product card ───────────────────────────────────────────────────── */
const Card: React.FC<{ p: StoreProduct; wished: boolean; onWish: (id: string) => void; onAdd: (id: string) => void }> =
  ({ p, wished, onWish, onAdd }) => {
    const off = discountPct(p);
    const out = p.available <= 0 && !p.allowOversell;
    return (
      <article className="shop-card">
        <Link to={'/p/' + p.slug} className="shop-card-media">
          {p.images[0]
            ? <img src={p.images[0]} alt={p.title} loading="lazy" />
            : <span className="shop-card-noimg">ABR</span>}
          {off > 0 && <b className="shop-off">-{off}%</b>}
          {out && <b className="shop-out">Sold out</b>}
        </Link>
        <div className="shop-card-body">
          <p className="shop-card-cat">{p.category}</p>
          <Link to={'/p/' + p.slug} className="shop-card-title">{p.title}</Link>
          <div className="shop-price">
            <strong>{money(p.price)}</strong>
            {p.compareAtPrice && p.compareAtPrice > p.price && <s>{money(p.compareAtPrice)}</s>}
          </div>
          <div className="shop-card-btns">
            <button onClick={() => onAdd(p.id)} disabled={out} className="shop-btn shop-btn-primary">
              {out ? 'Out of stock' : 'Add to cart'}
            </button>
            <button onClick={() => onWish(p.id)} className={'shop-btn shop-btn-ghost' + (wished ? ' is-on' : '')}
              aria-label={wished ? 'Remove from wishlist' : 'Save to wishlist'}>
              {wished ? '♥' : '♡'}
            </button>
          </div>
        </div>
      </article>
    );
  };

const Grid: React.FC<{
  products: StoreProduct[]; wishlist: string[];
  onWish: (id: string) => void; onAdd: (id: string) => void;
}> = ({ products, wishlist, onWish, onAdd }) => (
  <div className="shop-grid">
    {products.map(p => (
      <Card key={p.id} p={p} wished={wishlist.includes(p.id)} onWish={onWish} onAdd={onAdd} />
    ))}
  </div>
);

/* ── app ────────────────────────────────────────────────────────────── */
const App: React.FC = () => {
  const path = usePath();
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [cart, setLocalCart] = useState(getCart());
  const [wishlist, setWishlist] = useState<string[]>(getWishlist());
  const [user, setUser] = useState<any>(null);
  const [toast, setToast] = useState('');

  useEffect(() => {
    fetchProducts().then(list => { setProducts(list); setLoading(false); });
    currentUser().then(setUser);
    const params = new URLSearchParams(window.location.search);
    if (params.get('q')) setQuery(params.get('q') || '');
  }, []);

  const categories = useMemo(() => groupCategories(products), [products]);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  }, []);

  const handleAdd = useCallback((id: string) => {
    setLocalCart(addToCart(id));
    flash('Added to cart');
  }, [flash]);

  const handleWish = useCallback((id: string) => {
    const next = toggleWishlist(id);
    setWishlist(next);
    flash(next.includes(id) ? 'Saved to wishlist' : 'Removed from wishlist');
  }, [flash]);

  /* page resolution */
  const [, first, slug] = path.split('/');
  const product = useMemo(
    () => products.find(p => p.slug === slug || p.id === slug) || null,
    [products, slug],
  );
  const category = useMemo(
    () => categories.find(c => c.slug === slug) || null,
    [categories, slug],
  );

  const searchQ = (query || new URLSearchParams(window.location.search).get('q') || '').trim().toLowerCase();
  const searchResults = useMemo(() => {
    if (!searchQ) return products;
    return products.filter(p =>
      (p.title + ' ' + p.category + ' ' + (p.description || '')).toLowerCase().includes(searchQ));
  }, [products, searchQ]);

  const cartProducts = cart
    .map(l => ({ line: l, p: products.find(p => p.id === l.id) }))
    .filter(x => x.p) as { line: { id: string; qty: number }; p: StoreProduct }[];
  const cartTotal = cartProducts.reduce((n, x) => n + x.p.price * x.line.qty, 0);

  let page: React.ReactNode = null;

  if (loading) {
    page = <div className="shop-empty">Loading the store…</div>;
  } else if (first === 'c' && category) {
    page = (
      <>
        <Breadcrumb trail={[{ label: 'Home', to: '/' }, { label: category.name }]} />
        <section className="shop-section">
          <div className="shop-section-head">
            <h1>{category.name}</h1>
            <p>{category.count} gadget{category.count === 1 ? '' : 's'} in stock and ready to ship</p>
          </div>
          <Grid products={products.filter(p => p.category === category.name)}
            wishlist={wishlist} onWish={handleWish} onAdd={handleAdd} />
        </section>
      </>
    );
  } else if (first === 'p' && product) {
    page = (
      <>
        <Breadcrumb trail={[
          { label: 'Home', to: '/' },
          { label: product.category, to: '/c/' + (category?.slug || '') },
          { label: product.title },
        ]} />
        <section className="shop-pdp">
          <div className="shop-pdp-media">
            {product.images.length
              ? <img src={product.images[0]} alt={product.title} />
              : <span className="shop-card-noimg">ABR</span>}
            {product.images.length > 1 && (
              <div className="shop-thumbs">
                {product.images.slice(0, 4).map(src => <img key={src} src={src} alt="" />)}
              </div>
            )}
          </div>
          <div className="shop-pdp-info">
            <p className="shop-card-cat">{product.category}</p>
            <h1>{product.title}</h1>
            <div className="shop-price shop-price-lg">
              <strong>{money(product.price)}</strong>
              {product.compareAtPrice && product.compareAtPrice > product.price && (
                <><s>{money(product.compareAtPrice)}</s><b className="shop-off">-{discountPct(product)}%</b></>
              )}
            </div>
            <p className="shop-stock">
              {product.available > 0 ? `In stock — ${product.available} available` : 'Currently out of stock'}
            </p>
            <div className="shop-pdp-btns">
              <button className="shop-btn shop-btn-primary shop-btn-lg"
                disabled={product.available <= 0 && !product.allowOversell}
                onClick={() => handleAdd(product.id)}>Add to cart</button>
              <button className={'shop-btn shop-btn-ghost shop-btn-lg' + (wishlist.includes(product.id) ? ' is-on' : '')}
                onClick={() => handleWish(product.id)}>
                {wishlist.includes(product.id) ? '♥ Saved' : '♡ Save'}
              </button>
            </div>
            <ul className="shop-pdp-notes">
              <li>Pickup at ABR Technologies, or delivery nationwide.</li>
              <li>Every device checked and tested before it leaves the shop.</li>
              <li>Pay on delivery or bank transfer — we confirm before dispatch.</li>
            </ul>
            {product.description && (
              <div className="shop-pdp-desc">
                <h2>About this product</h2>
                <p>{product.description}</p>
              </div>
            )}
          </div>
        </section>
        {products.filter(p => p.category === product.category && p.id !== product.id).length > 0 && (
          <section className="shop-section">
            <div className="shop-section-head"><h2>More in {product.category}</h2></div>
            <Grid products={products.filter(p => p.category === product.category && p.id !== product.id).slice(0, 8)}
              wishlist={wishlist} onWish={handleWish} onAdd={handleAdd} />
          </section>
        )}
      </>
    );
  } else if (first === 'cart') {
    page = (
      <CartPage items={cartProducts} total={cartTotal}
        onQty={(id, qty) => {
          const next = getCart().map(l => l.id === id ? { ...l, qty } : l).filter(l => l.qty > 0);
          setCart(next); setLocalCart(next);
        }}
        onRemove={(id) => {
          const next = getCart().filter(l => l.id !== id);
          setCart(next); setLocalCart(next);
        }} />
    );
  } else if (first === 'checkout') {
    page = <CheckoutPage items={cartProducts} total={cartTotal} user={user}
      onDone={() => { setLocalCart([]); flash('Order placed'); }} />;
  } else if (first === 'wishlist') {
    const saved = products.filter(p => wishlist.includes(p.id));
    page = (
      <section className="shop-section">
        <div className="shop-section-head"><h1>Your wishlist</h1><p>{saved.length} saved item{saved.length === 1 ? '' : 's'}</p></div>
        {saved.length
          ? <Grid products={saved} wishlist={wishlist} onWish={handleWish} onAdd={handleAdd} />
          : <div className="shop-empty">Nothing saved yet. Tap ♡ on any gadget to keep it here.</div>}
      </section>
    );
  } else if (first === 'signin' || first === 'account') {
    page = <AccountPage user={user} setUser={setUser} mode={first} />;
  } else if (first === 'search') {
    page = (
      <section className="shop-section">
        <div className="shop-section-head">
          <h1>{searchQ ? `Results for “${searchQ}”` : 'All gadgets'}</h1>
          <p>{searchResults.length} item{searchResults.length === 1 ? '' : 's'}</p>
        </div>
        {searchResults.length
          ? <Grid products={searchResults} wishlist={wishlist} onWish={handleWish} onAdd={handleAdd} />
          : <div className="shop-empty">No match. Try a brand or a category name.</div>}
      </section>
    );
  } else {
    const deals = products.filter(p => discountPct(p) > 0).slice(0, 8);
    const featured = products.slice(0, 12);
    page = (
      <>
        <section className="shop-hero">
          <div className="shop-hero-copy">
            <p className="shop-eyebrow">ABR Technologies · Gadgets</p>
            <h1>Phones, laptops and audio that actually work.</h1>
            <p className="shop-hero-sub">
              Real stock, tested before dispatch, delivered nationwide or picked up at the shop.
            </p>
            <div className="shop-hero-btns">
              <Link to="/search" className="shop-btn shop-btn-primary shop-btn-lg">Shop all gadgets</Link>
              <Link to="/c/phones" className="shop-btn shop-btn-ghost shop-btn-lg">Browse phones</Link>
            </div>
          </div>
          <div className="shop-hero-art">
            {(deals[0] || featured[0])?.images[0]
              ? <img src={(deals[0] || featured[0]).images[0]} alt="" />
              : <span className="shop-card-noimg">ABR</span>}
          </div>
        </section>

        <section className="shop-promises">
          <div><b>Tested stock</b><span>Checked in the shop before it ships</span></div>
          <div><b>Nationwide delivery</b><span>Lagos to anywhere in Nigeria</span></div>
          <div><b>Warranty support</b><span>We stand behind what we sell</span></div>
        </section>

        {categories.length > 0 && (
          <section className="shop-section">
            <div className="shop-section-head"><h2>Shop by category</h2></div>
            <div className="shop-cats">
              {categories.slice(0, 8).map(c => (
                <Link key={c.slug} to={'/c/' + c.slug} className="shop-cat">
                  {c.sample[0] && <img src={c.sample[0]} alt="" loading="lazy" />}
                  <span>{c.name}</span><small>{c.count} items</small>
                </Link>
              ))}
            </div>
          </section>
        )}

        {deals.length > 0 && (
          <section className="shop-section">
            <div className="shop-section-head"><h2>Today’s deals</h2><p>Price cuts on stock we already hold</p></div>
            <Grid products={deals} wishlist={wishlist} onWish={handleWish} onAdd={handleAdd} />
          </section>
        )}

        <section className="shop-section">
          <div className="shop-section-head"><h2>{deals.length ? 'New arrivals' : 'In stock now'}</h2></div>
          {featured.length
            ? <Grid products={featured} wishlist={wishlist} onWish={handleWish} onAdd={handleAdd} />
            : <div className="shop-empty">
                The storefront is ready — publish gadgets from the POS under Website Admin to fill it.
              </div>}
        </section>
      </>
    );
  }

  return (
    <div className="shop-root">
      <div className="shop-topstrip">
        <span>Nationwide delivery across Nigeria</span>
        <span>Pay on delivery available</span>
        <span>Support: hello@abrtechnologies.com</span>
      </div>
      <Header categories={categories} cartQty={cartCount()} wishQty={wishlist.length}
        query={query} onQuery={setQuery} signedIn={!!user} />
      <main className="shop-main">{page}</main>
      <footer className="shop-foot">
        <div>
          <b>ABR Technologies Limited</b>
          <p>Gadgets, tested and backed. Shop online or visit us in person.</p>
        </div>
        <div>
          <b>Shop</b>
          {categories.slice(0, 5).map(c => <Link key={c.slug} to={'/c/' + c.slug}>{c.name}</Link>)}
        </div>
        <div>
          <b>Help</b>
          <Link to="/account">My orders</Link>
          <Link to="/wishlist">Wishlist</Link>
          <Link to="/admin">Staff login</Link>
        </div>
      </footer>
      {toast && <div className="shop-toast">{toast}</div>}
    </div>
  );
};

/* ── smaller pages ──────────────────────────────────────────────────── */
const Breadcrumb: React.FC<{ trail: { label: string; to?: string }[] }> = ({ trail }) => (
  <nav className="shop-crumbs" aria-label="Breadcrumb">
    {trail.map((t, i) => (
      <span key={t.label + i}>
        {t.to ? <Link to={t.to}>{t.label}</Link> : <em>{t.label}</em>}
        {i < trail.length - 1 && <i>/</i>}
      </span>
    ))}
  </nav>
);

const CartPage: React.FC<{
  items: { line: { id: string; qty: number }; p: StoreProduct }[]; total: number;
  onQty: (id: string, qty: number) => void; onRemove: (id: string) => void;
}> = ({ items, total, onQty, onRemove }) => (
  <section className="shop-section">
    <div className="shop-section-head"><h1>Your cart</h1></div>
    {items.length === 0
      ? <div className="shop-empty">Your cart is empty. <Link to="/search">Start shopping →</Link></div>
      : <div className="shop-cart-wrap">
          <div className="shop-cart-lines">
            {items.map(({ line, p }) => (
              <div className="shop-cart-line" key={line.id}>
                <div className="shop-cart-thumb">
                  {p.images[0] ? <img src={p.images[0]} alt="" /> : <span className="shop-card-noimg">ABR</span>}
                </div>
                <div className="shop-cart-info">
                  <Link to={'/p/' + p.slug}>{p.title}</Link>
                  <small>{p.category}</small>
                  <div className="shop-qty">
                    <button onClick={() => onQty(line.id, line.qty - 1)} aria-label="Decrease">−</button>
                    <span>{line.qty}</span>
                    <button onClick={() => onQty(line.id, line.qty + 1)} aria-label="Increase">+</button>
                  </div>
                </div>
                <div className="shop-cart-side">
                  <strong>{money(p.price * line.qty)}</strong>
                  <button className="shop-link-danger" onClick={() => onRemove(line.id)}>Remove</button>
                </div>
              </div>
            ))}
          </div>
          <aside className="shop-summary">
            <b>Order summary</b>
            <div><span>Subtotal</span><span>{money(total)}</span></div>
            <div><span>Delivery</span><span>Quoted on confirmation</span></div>
            <div className="shop-summary-total"><span>Total</span><span>{money(total)}</span></div>
            <Link to="/checkout" className="shop-btn shop-btn-primary shop-btn-lg">Checkout</Link>
            <p className="shop-fine">Stock is reserved for 15 minutes when you place the order.</p>
          </aside>
        </div>}
  </section>
);

const CheckoutPage: React.FC<{
  items: { line: { id: string; qty: number }; p: StoreProduct }[]; total: number; user: any;
  onDone: () => void;
}> = ({ items, total, user, onDone }) => {
  const [name, setName] = useState(user?.user_metadata?.full_name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; reference?: string; error?: string } | null>(null);

  if (result?.ok) {
    return (
      <section className="shop-section shop-done">
        <h1>Order placed</h1>
        <p>Reference <b>{result.reference}</b>. We hold your stock for 15 minutes — an ABR staff member will confirm payment and delivery.</p>
        <div className="shop-hero-btns">
          <Link to="/" className="shop-btn shop-btn-primary" onClick={onDone}>Keep shopping</Link>
          <Link to="/account" className="shop-btn shop-btn-ghost" onClick={onDone}>My orders</Link>
        </div>
      </section>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const res = await placeStoreOrder({ name, email, phone, address, lines: items.map(i => i.line) });
    setBusy(false);
    setResult(res);
  };

  return (
    <section className="shop-section">
      <div className="shop-section-head"><h1>Checkout</h1><p>{items.length} item(s) · {money(total)}</p></div>
      {items.length === 0
        ? <div className="shop-empty">Nothing to check out. <Link to="/search">Browse gadgets →</Link></div>
        : <form className="shop-form" onSubmit={submit}>
            <label>Full name<input required value={name} onChange={e => setName(e.target.value)} /></label>
            <label>Email<input required type="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
            <label>Phone<input required inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} /></label>
            <label>Delivery address<textarea required rows={3} value={address} onChange={e => setAddress(e.target.value)} /></label>
            {result && !result.ok && <p className="shop-error">{result.error}</p>}
            <button className="shop-btn shop-btn-primary shop-btn-lg" disabled={busy}>
              {busy ? 'Placing order…' : `Place order · ${money(total)}`}
            </button>
            <p className="shop-fine">Pay on delivery or bank transfer. Nothing is charged online yet.</p>
          </form>}
    </section>
  );
};

const AccountPage: React.FC<{ user: any; setUser: (u: any) => void; mode: string }> = ({ user, setUser, mode }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [isSignUp, setIsSignUp] = useState(mode === 'signin' ? false : false);
  const [error, setError] = useState('');
  const [orders, setOrders] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (user) myOrders().then(setOrders); }, [user]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    const res = isSignUp
      ? await signUpCustomer(email.trim(), password, fullName.trim())
      : await signInCustomer(email.trim(), password);
    setBusy(false);
    if (res.error) { setError(res.error.message); return; }
    const u = await currentUser();
    setUser(u);
    if (!u && isSignUp) setError('Check your email to confirm the account, then sign in.');
  };

  if (user) {
    return (
      <section className="shop-section">
        <div className="shop-section-head"><h1>My account</h1><p>{user.email}</p></div>
        <div className="shop-account">
          <div className="shop-orders">
            <b>Recent orders</b>
            {orders.length === 0 && <p className="shop-fine">No orders yet.</p>}
            {orders.map(o => (
              <div className="shop-order-row" key={o.id}>
                <span>{o.reference}</span>
                <span className={'shop-status is-' + o.status}>{o.status}</span>
                <span>{money(Number(o.total) || 0)}</span>
                <small>{new Date(o.created_at).toLocaleDateString('en-NG')}</small>
              </div>
            ))}
          </div>
          <button className="shop-btn shop-btn-ghost" onClick={async () => { await signOutCustomer(); setUser(null); }}>
            Sign out
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="shop-section shop-auth">
      <div className="shop-section-head"><h1>{isSignUp ? 'Create your account' : 'Sign in'}</h1>
        <p>Save gadgets to your wishlist and track orders.</p></div>
      <form className="shop-form" onSubmit={submit}>
        {isSignUp && (
          <label>Full name<input required value={fullName} onChange={e => setFullName(e.target.value)} /></label>
        )}
        <label>Email<input required type="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>Password<input required type="password" minLength={6} value={password} onChange={e => setPassword(e.target.value)} /></label>
        {error && <p className="shop-error">{error}</p>}
        <button className="shop-btn shop-btn-primary shop-btn-lg" disabled={busy}>
          {busy ? 'Please wait…' : isSignUp ? 'Create account' : 'Sign in'}
        </button>
        <button type="button" className="shop-link" onClick={() => { setIsSignUp(!isSignUp); setError(''); }}>
          {isSignUp ? 'I already have an account' : 'Create a new account'}
        </button>
      </form>
    </section>
  );
};

export default App;
