import React, { useState, useEffect, useRef, useMemo } from 'react';
import { ViewState, Product, Customer, Sale, CartItem, AppSettings, PaymentStatus, User, UserRole, ActivityLog, Category, Brand, AppNotification, ItemUnit, Supplier } from './types';
import { api, DEFAULTS, logActivity } from './services/storage';
import { IDLE_TIMEOUT_MS, readSessionUser, writeSessionUser, clearSessionUser, purgeLegacyAuth, emitAuthEvent, subscribeAuthEvents } from './services/session';
import { supabase, isSupabaseConfigured } from './services/supabase';
import { dbToProduct, dbToUnit } from './services/storage';
import { Dashboard } from './components/Dashboard';
import { Suppliers } from './components/Suppliers';
import { WebsiteAdmin } from './components/WebsiteAdmin';
import { Inventory } from './components/Inventory';
import { PointOfSale } from './components/PointOfSale';
import { Customers } from './components/Customers';
import { Reports } from './components/Reports';
import { Settings } from './components/Settings';
import { LandingPage } from './components/LandingPage';
import { Staff } from './components/Staff';
import { SalesSupervisorDashboard } from './components/SalesSupervisorDashboard';
import { StockManagerDashboard } from './components/StockManagerDashboard';
import { CustomerDisplayScreen } from './components/CustomerDisplayScreen';
import { Messages } from './components/Messages';
import { Profile } from './components/Profile';
import { Avatar } from './components/Avatar';
import { LayoutDashboard, Package, ShoppingCart, Users, Menu, FileText, Moon, Sun, Settings as SettingsIcon, X, LogOut, User as UserIcon, Shield, Bell, AlertCircle, WifiOff, Loader2, RefreshCw, Database, Copy, Check, TrendingUp, Boxes, MessageSquare, Truck, Globe } from 'lucide-react';
import { SUPABASE_SCHEMA_SQL } from './services/schema';
import { can, roleLabel } from './services/permissions';
import { saveAvatar } from './services/avatars';

// Single source of truth for which views a role may open. Anything not listed
// here is unreachable for that role, including by setting state directly.
// Capability detail (what a role may DO inside a view) lives in
// services/permissions.ts and is passed down as props.
const ROLE_ACCESS: Record<UserRole, ViewState[]> = {
  ADMIN: [ViewState.DASHBOARD, ViewState.STOCK, ViewState.INVENTORY, ViewState.SUPPLIERS, ViewState.WEBSITE, ViewState.SALES, ViewState.CUSTOMERS, ViewState.REPORTS, ViewState.STAFF, ViewState.SETTINGS, ViewState.MESSAGES, ViewState.PROFILE],
  SALES_MANAGER: [ViewState.SALES, ViewState.REPORTS, ViewState.MESSAGES, ViewState.PROFILE],
  SALES_REP: [ViewState.SALES, ViewState.CUSTOMERS, ViewState.MESSAGES, ViewState.PROFILE],
  INVENTORY_REP: [ViewState.INVENTORY, ViewState.SALES, ViewState.MESSAGES, ViewState.PROFILE],
  // No INVENTORY: a supervisor reads the inventory overview from Reports, it
  // never manages stock or product records.
  SALES_SUPERVISOR: [ViewState.SUPERVISOR, ViewState.SALES, ViewState.CUSTOMERS, ViewState.REPORTS, ViewState.MESSAGES, ViewState.PROFILE],
  STOCK_MANAGER: [ViewState.STOCK, ViewState.INVENTORY, ViewState.SUPPLIERS, ViewState.REPORTS, ViewState.MESSAGES, ViewState.PROFILE],
};

const defaultViewFor = (role: UserRole): ViewState => {
  switch (role) {
    case 'SALES_REP': return ViewState.SALES;
    case 'SALES_MANAGER': return ViewState.SALES;
    case 'INVENTORY_REP': return ViewState.INVENTORY;
    case 'SALES_SUPERVISOR': return ViewState.SUPERVISOR;
    case 'STOCK_MANAGER': return ViewState.STOCK;
    default: return ViewState.DASHBOARD;
  }
};

const App = () => {
  const isCustomerDisplayRoute = typeof window !== 'undefined' && window.location.pathname === '/customer-display';
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [view, setView] = useState<ViewState>(ViewState.DASHBOARD);
  // Shown on the login screen after an inactivity logout.
  const [authNotice, setAuthNotice] = useState('');
  
  // Data State
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  // Set when Stock Control asks for the product form; Inventory opens it.
  const [inventoryOpenProductId, setInventoryOpenProductId] = useState<string | null>(null);
  const [sales, setSales] = useState<Sale[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULTS.SETTINGS);
  const [users, setUsers] = useState<User[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  // Unread count for the Messages nav badge. Owned here so the sidebar (and the
  // admin, for unread replies) always shows it; the Messages page reports back.
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [movements, setMovements] = useState<any[]>([]);
  // Individual units for products with unit tracking switched on. Empty and
  // unused for every other product.
  const [units, setUnits] = useState<ItemUnit[]>([]);
  // Read-state for alerts derived from live stock (see derivedStockAlerts).
  // Kept in localStorage so it survives reloads without needing a DB round-trip.
  const [stockReadIds, setStockReadIds] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('abr_stock_notif_read') || '[]'); }
    catch { return []; }
  });

  // Categories load once on mount, and again after a factory reset.
  useEffect(() => { api.getCategories().then(setCategories).catch(() => {}); }, []);
  useEffect(() => { api.getBrands().then(setBrands).catch(() => {}); }, []);
  
  // App State
  const [isLoading, setIsLoading] = useState(true);
  const [dbSetupRequired, setDbSetupRequired] = useState(false);
  const [copied, setCopied] = useState(false);
  
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [networkError, setNetworkError] = useState(() => typeof navigator !== 'undefined' ? !navigator.onLine : false);

  const profileRef = useRef<HTMLDivElement>(null);
  const notificationRef = useRef<HTMLDivElement>(null);
  
  // Theme Management
  // Dark mode only — the light theme had a contrast problem, so the switch is
  // gone and the app always runs dark on every browser and device.
  const [isDarkMode] = useState(true);

  // Load Data Async
  const loadData = async () => {
    try {
      setNetworkError(false);

      if (isSupabaseConfigured() && navigator.onLine) {
          // Check if Schema exists
          const schemaExists = await api.checkDatabaseSchema();
          if (!schemaExists) {
              setDbSetupRequired(true);
              setIsLoading(false);
              return;
          }

          // If schema exists, attempt to seed if empty
          if (navigator.onLine) {
             await api.seedDatabase(); 
          }
      }

      const [prod, cust, sale, sett, usr, lg, unitRows, sup] = await Promise.all([
        api.getProducts(),
        api.getCustomers(),
        api.getSales(),
        api.getSettings(),
        api.getUsers(),
        api.getLogs(),
        api.getUnits(),
        api.getSuppliers()
      ]);
      
      setProducts(prod);
      setCustomers(cust);
      setSales(sale);
      setSettings(sett);
      setUsers(usr);
      setLogs(lg);
      setUnits(unitRows);
      setSuppliers(sup);
      
    } catch (err) {
      console.error("Failed to load data", err);
      setNetworkError(true);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopyScript = () => {
    navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleRetryConnection = () => {
      setDbSetupRequired(false);
      setIsLoading(true);
      loadData();
  };

  // Auth Persistence — session-scoped only (sessionStorage). Closing the
  // browser or shutting down the PC drops it; reopening lands on login.
  useEffect(() => {
    purgeLegacyAuth();
    const storedUser = readSessionUser<User>();
    if (storedUser) {
      setCurrentUser(storedUser);
    }
    loadData();

    // Online/Offline Listeners
      const handleOnline = async () => {
       setNetworkError(false);
       await loadData();
    };
    const handleOffline = () => setNetworkError(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Real-time Subscriptions (Supabase)
  useEffect(() => {
    if (!isSupabaseConfigured() || dbSetupRequired) return;

    const channel = supabase.channel('db-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, (payload) => {
        // payload.new carries DB column names, so it must go through dbToProduct
        // before it can be treated as a Product (quantity != stock).
        if(payload.eventType === 'INSERT') setProducts(prev => [...prev, dbToProduct(payload.new)]);
        if(payload.eventType === 'UPDATE') setProducts(prev => prev.map(p => p.id === payload.new.id ? dbToProduct(payload.new) : p));
        if(payload.eventType === 'DELETE') setProducts(prev => prev.filter(p => p.id !== payload.old.id));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sales' }, (payload) => {
        if(payload.eventType === 'INSERT') setSales(prev => [...prev, payload.new as Sale]);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, (payload) => {
        // profiles is this app's customers table; same mapping as api.getCustomers().
        const toCustomer = (r: any): Customer => ({
          id: r.id,
          name: r.full_name || r.email || 'Unknown',
          email: r.email || '',
          phone: '',
          totalSpent: 0,
        });
        if(payload.eventType === 'INSERT') setCustomers(prev => [...prev, toCustomer(payload.new)]);
        if(payload.eventType === 'UPDATE') setCustomers(prev => prev.map(c => c.id === payload.new.id ? toCustomer(payload.new) : c));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, (payload) => {
        if(payload.eventType === 'UPDATE') setSettings(payload.new as AppSettings);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'item_units' }, (payload) => {
        // A unit added or sold anywhere (this till, another one) lands here, and
        // the derived quantity effect keeps the product's stock in step.
        if(payload.eventType === 'INSERT') setUnits(prev => prev.some(u => u.id === (payload.new as any).id) ? prev : [...prev, dbToUnit(payload.new)]);
        if(payload.eventType === 'UPDATE') setUnits(prev => prev.map(u => u.id === (payload.new as any).id ? dbToUnit(payload.new) : u));
        if(payload.eventType === 'DELETE') setUnits(prev => prev.filter(u => u.id !== (payload.old as any).id));
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [dbSetupRequired]);

  const handleLogin = (user: User) => {
    setCurrentUser(user);
    setAuthNotice('');
    writeSessionUser(user);
    setView(defaultViewFor(user.role));
    // Server-side session (expires after 10 minutes unless pinged).
    void api.startSession(user.id);
  };

  // Keep the Messages nav badge correct for every role even before the Messages
  // page is opened (that page only mounts when the view is active). Polls the
  // same get_inbox() the inbox uses; 20s is the project's polling convention.
  useEffect(() => {
    if (!currentUser) { setUnreadMessages(0); return; }
    let alive = true;
    const tick = () => {
      api.getUnreadCount(currentUser.id, currentUser.role)
        .then(n => { if (alive) setUnreadMessages(n); })
        .catch(() => {});
    };
    tick();
    const t = setInterval(tick, 20000);
    return () => { alive = false; clearInterval(t); };
  }, [currentUser?.id, currentUser?.role]);

  // Load the stock manager's notification feed + the stock ledger once, on
  // login (and again after a stock entry adds a ledger row).
  const loadStockData = async (userId: string) => {
    const [notes, moves] = await Promise.all([
      api.getNotifications(userId),
      api.getStockMovements(),
    ]);
    setNotifications(notes);
    setMovements(moves);
  };

  useEffect(() => {
    if (currentUser?.role === 'STOCK_MANAGER') loadStockData(currentUser.id);
  }, [currentUser]);

  // Access guard: if the signed-in role cannot open the current view (e.g. an
  // admin route reached by a non-admin), bounce it to the role's own landing
  // view. UI hiding is not enough — this closes the render path too.
  useEffect(() => {
    if (currentUser && !ROLE_ACCESS[currentUser.role].includes(view)) {
      setView(defaultViewFor(currentUser.role));
    }
  }, [currentUser, view]);

  // A derived alert's id is prefixed ('low-<productId>' / 'out-<productId>');
  // anything else is a real notifications-table row.
  const isDerivedAlertId = (id: string) => id.startsWith('low-') || id.startsWith('out-');

  const persistStockRead = (ids: string[]) => {
    setStockReadIds(ids);
    try { localStorage.setItem('abr_stock_notif_read', JSON.stringify(ids)); } catch {}
  };

  const handleMarkNotificationRead = async (id: string) => {
    if (isDerivedAlertId(id)) {
      persistStockRead(stockReadIds.includes(id) ? stockReadIds : [...stockReadIds, id]);
      return;
    }
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
    await api.markNotificationRead(id);
  };

  const handleMarkAllNotificationsRead = async () => {
    if (!currentUser) return;
    const ids = products.filter(p => p.stock <= (p.lowStockThreshold ?? 10))
      .map(p => `${p.stock <= 0 ? 'out' : 'low'}-${p.id}`);
    persistStockRead(Array.from(new Set([...stockReadIds, ...ids])));
    setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    await api.markAllNotificationsRead(currentUser.id);
  };

  // Stock entry: bump the product's quantity and write a 'purchase' row into
  // the ledger, in one motion.
  const handleAddStockEntry = async (product: Product, quantity: number, note: string) => {
    if (!currentUser) return;
    const updated = { ...product, stock: product.stock + quantity, stockDate: new Date().toISOString() };
    setProducts(prev => prev.map(p => p.id === product.id ? updated : p));
    await api.upsertProduct(updated);
    await api.recordStockMovements([{
      item_id: product.id, type: 'purchase', quantity,
      balance_after: updated.stock, reference: `stock-entry-${Date.now()}`,
      notes: note || `Stock entry by ${currentUser.name}`,
    }]);
    logActivity(currentUser, 'STOCK_ENTRY', `Added ${quantity} × ${product.name}`);
    await loadStockData(currentUser.id);
  };

  // Sales supervisor creates reps only. api.createSalesRep goes through the
  // create_sales_rep RPC, which forces role='SALES_REP' server-side.
  const handleSupervisorAddRep = async (payload: { name: string; email: string; password: string }) => {
    const rep = await api.createSalesRep(payload);
    setUsers(prev => prev.some(u => u.id === rep.id) ? prev : [...prev, rep]);
    if (currentUser) logActivity(currentUser, 'ADD_USER', `Created sales rep ${rep.name}`);
  };

  const handleLogout = (reason: 'manual' | 'idle' = 'manual') => {
    if (currentUser) {
      logActivity(currentUser, 'LOGOUT', reason === 'idle' ? 'Logged out due to inactivity' : 'User logged out');
    }
    setCurrentUser(null);
    clearSessionUser();
    void api.endSession();
    // Tell every other open tab to drop its session too.
    emitAuthEvent('logout', reason);
    if (reason === 'idle') setAuthNotice('Logged out due to inactivity.');
    setIsProfileMenuOpen(false);
    setView(ViewState.DASHBOARD);
  };

  // Idle logout: 10 minutes without mouse/click/key/scroll/touch activity.
  // Activity resets the timer. The server session is pinged while active and
  // its expiry is enforced in SQL (app_sessions), so tampering with the
  // client timer does not keep the session alive.
  useEffect(() => {
    if (!currentUser) return;
    let idleTimer: number | undefined;
    const resetIdle = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => handleLogout('idle'), IDLE_TIMEOUT_MS);
    };
    const activityEvents = ['mousemove', 'mousedown', 'click', 'keydown', 'scroll', 'touchstart'];
    activityEvents.forEach(ev => window.addEventListener(ev, resetIdle, { passive: true }));
    resetIdle();

    const pingTimer = window.setInterval(async () => {
      const alive = await api.pingSession();
      if (alive === false) handleLogout('idle');
    }, 30000);

    return () => {
      window.clearTimeout(idleTimer);
      window.clearInterval(pingTimer);
      activityEvents.forEach(ev => window.removeEventListener(ev, resetIdle));
    };
  }, [currentUser?.id]);

  // Logging out in one tab must log out the others (localStorage 'storage'
  // events fire in every other tab of this origin).
  useEffect(() => subscribeAuthEvents((reason) => {
    if (reason === 'idle') setAuthNotice('Logged out due to inactivity.');
    clearSessionUser();
    setCurrentUser(null);
    setIsProfileMenuOpen(false);
    setView(ViewState.DASHBOARD);
  }), []);

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDarkMode]);

  // Handle Resize for Mobile Detection
  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 1024;
      setIsMobile(mobile);
      if (mobile) setIsSidebarOpen(false);
      else setIsSidebarOpen(true);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Click Outside Listener
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
      if (notificationRef.current && !notificationRef.current.contains(event.target as Node)) {
        setIsNotificationsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // ── Unit tracking ────────────────────────────────────────────────────
  // A tracked product's quantity IS its in-stock unit count. The database
  // holds the same rule (item_units_sync_quantity trigger); this mirrors it in
  // the UI the instant a unit is added or sold, without a reload.
  useEffect(() => {
    setProducts(prev => {
      let changed = false;
      const next = prev.map(p => {
        if (!p.trackUnits) return p;
        const live = units.filter(u => u.itemId === p.id && u.status === 'in_stock').length;
        if (live === p.stock) return p;
        changed = true;
        return { ...p, stock: live };
      });
      return changed ? next : prev;
    });
  }, [units]);

  // Persist the units the product form is holding, then swap the local cache so
  // validation and the till see them immediately.
  const handleSaveUnits = async (productId: string, next: ItemUnit[]) => {
    await api.saveProductUnits(productId, next);
    setUnits(prev => [...prev.filter(u => u.itemId !== productId), ...next]);
    if (currentUser) logActivity(currentUser, 'UPDATE_UNITS', `${next.length} unit(s) recorded for product ${productId}`);
  };

  // CRUD Operations with Optimistic Updates & API calls
  const handleAddProduct = async (p: Product) => {
    if (currentUser) logActivity(currentUser, 'ADD_PRODUCT', `Added ${p.name}`);
    // Optimistic Update
    setProducts(prev => [...prev, p]);
    try {
      await api.upsertProduct(p);
    } catch (err) {
      setProducts(prev => prev.filter(prod => prod.id !== p.id)); // rollback optimistic
      throw err; // propagate to Inventory form
    }
  };
  
  const handleUpdateProduct = async (p: Product) => {
    if (currentUser) logActivity(currentUser, 'UPDATE_PRODUCT', `Updated ${p.name}`);
    setProducts(prev => prev.map(prod => prod.id === p.id ? p : prod));
    await api.upsertProduct(p);
  };
  
  const handleDeleteProduct = async (id: string) => {
    const p = products.find(prod => prod.id === id);
    if (currentUser && p) logActivity(currentUser, 'DELETE_PRODUCT', `Deleted ${p.name}`);
    setProducts(prev => prev.filter(p => p.id !== id));
    await api.deleteProduct(id);
  };
  
  const handleAddCustomer = async (c: Customer) => {
    // Server-side (api.upsertCustomer) re-checks the same capability.
    if (!currentUser || !can(currentUser.role, 'customers.create')) {
      throw new Error('Your role cannot add customers.');
    }
    setCustomers(prev => [...prev, c]);
    await api.upsertCustomer(c);
  };

  // Inventory Manager (and Director) create suppliers here.
  const handleUpdateSupplier = async (id: string, payload: any) => {
    await api.updateSupplier(id, payload);
    const clean = (payload.banks || []).filter((b: any) => b.bankName && b.accountNumber && b.accountName);
    setSuppliers(prev => prev.map(s => s.id === id ? { ...s, ...payload, banks: clean } : s));
    if (currentUser) logActivity(currentUser, 'UPDATE_SUPPLIER', `Updated supplier ${payload.name}`);
  };

  const handleAddSupplier = async (payload: { name: string; contactName?: string; phone?: string; phone2?: string; email?: string; taxId?: string; address?: string; state?: string; banks?: { bankName: string; accountNumber: string; accountName: string }[] }) => {
    const created = await api.createSupplier(payload);
    setSuppliers(prev => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
    if (currentUser) logActivity(currentUser, 'ADD_SUPPLIER', `Added supplier ${created.name}`);
    return created;
  };
  
  const handleUpdateCustomer = async (c: Customer) => {
    // Same id, same key — linked sales keep pointing at this record.
    setCustomers(prev => prev.map(prevCustomer => prevCustomer.id === c.id ? c : prevCustomer));
    await api.upsertCustomer(c);
  };

  const handleDeleteCustomer = async (id: string) => {
    // Same capability the Customers page and api.deleteCustomer enforce.
    if (!currentUser || !can(currentUser.role, 'customers.delete')) {
      throw new Error('Your role cannot remove customers.');
    }
    setCustomers(prev => prev.filter(c => c.id !== id));
    await api.deleteCustomer(id);
  };

  const handleUpdateSettings = async (newSettings: AppSettings) => {
    if (currentUser) logActivity(currentUser, 'UPDATE_SETTINGS', 'Updated system settings');
    setSettings(newSettings);
    await api.saveSettings(newSettings);
  };

  // User Management
  const handleAddUser = async (u: User) => {
    if (currentUser) logActivity(currentUser, 'ADD_USER', `Created user ${u.name} (${u.role})`);
    setUsers(prev => [...prev, u]);
    await api.upsertUser(u);
  };

  const handleUpdateUser = async (u: User) => {
    if (currentUser) logActivity(currentUser, 'UPDATE_USER', `Updated user ${u.name}`);
    setUsers(prev => prev.map(user => user.id === u.id ? u : user));
    await api.upsertUser(u);
    // Editing yourself (avatar, reset credentials) must refresh the live session
    // or the header keeps showing the old picture until the next sign-in.
    if (currentUser && currentUser.id === u.id) {
      const next = { ...currentUser, ...u };
      setCurrentUser(next);
      writeSessionUser(next);
    }
  };

  // Only the profile PICTURE is self-service: it is written to users."avatarUrl"
  // and mirrored into the local avatar cache so it renders immediately.
  const handleSaveAvatar = async (dataUrl: string | null): Promise<boolean> => {
    if (!currentUser) return false;
    const avatarUrl = dataUrl || undefined;
    const next = { ...currentUser, avatarUrl };
    setCurrentUser(next);
    writeSessionUser(next);
    setUsers(prev => prev.map(u => u.id === next.id ? { ...u, avatarUrl } : u));
    logActivity(currentUser, 'UPDATE_PROFILE', avatarUrl ? 'Updated profile picture' : 'Removed profile picture');
    return saveAvatar(currentUser.id, dataUrl);
  };

  const handleDeleteUser = async (id: string) => {
    const u = users.find(user => user.id === id);
    if (currentUser && u) logActivity(currentUser, 'DELETE_USER', `Deleted user ${u.name}`);
    setUsers(prev => prev.filter(u => u.id !== id));
    await api.deleteUser(id);
  };

  const handleCreateCategory = async (name: string): Promise<Category | null> => {
    const created = await api.upsertCategory(name);
    if (created) {
      setCategories(prev =>
        prev.some(c => c.id === created.id)
          ? prev
          : [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
      );
      if (currentUser) logActivity(currentUser, 'ADD_CATEGORY', `Created category ${created.name}`);
    }
    return created;
  };

  const handleCreateBrand = async (name: string, category: string): Promise<Brand | null> => {
    const created = await api.upsertBrand(name, category);
    if (created) {
      setBrands(prev =>
        prev.some(b => b.id === created.id)
          ? prev
          : [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
      );
      if (currentUser) logActivity(currentUser, 'ADD_BRAND', `Created brand ${created.name} under ${created.category}`);
    }
    return created;
  };

  // Factory reset — clears all transactional data (products, sales, customers,
  // ledger) so the system is clean for production. Settings are kept.
  const handleResetData = async () => {
    if (currentUser) logActivity(currentUser, 'RESET_DATA', 'Factory reset: cleared all transactional data');
    await api.resetAllData();
    setProducts([]); setCustomers([]); setSales([]); setLogs([]); setUnits([]);
    const [u, c] = await Promise.all([api.getUsers(), api.getCategories()]);
    setUsers(u); setCategories(c);
  };

  const handleRecordSale = async (items: CartItem[], saleMeta: any) => {
    if (!currentUser) return;

    const getSaleItemPrice = (item: CartItem) => (
      item.unitType === 'pack' ? (item.pricePerPack || 0) : item.price
    );

    const getConsumedStock = (item: CartItem) => (
      item.unitType === 'pack' ? (item.quantityPerPack || 1) * item.cartQuantity : item.cartQuantity
    );

    const newSale: Sale = {
      id: saleMeta.receiptId || Date.now().toString(),
      date: new Date().toISOString(),
      customerId: saleMeta.customerId,
      customerName: saleMeta.customerId ? customers.find(c => c.id === saleMeta.customerId)?.name : 'Walk-in',
      customerPhone: saleMeta.customerId ? customers.find(c => c.id === saleMeta.customerId)?.phone : undefined,
      customerAddress: saleMeta.customerId ? customers.find(c => c.id === saleMeta.customerId)?.address : undefined,
      items: items.map(i => ({
        productId: i.id,
        productName: i.name,
        quantity: i.cartQuantity,
        priceAtSale: getSaleItemPrice(i),
        unitType: i.unitType,
        // The exact physical units behind a tracked line, so the receipt and
        // any later IMEI lookup can name them.
        unitIds: i.unitIds,
        unitLabels: (i.unitIds || []).map(uid => {
          const u = units.find(x => x.id === uid);
          return u ? (u.imei1 || u.serial || u.id) : uid;
        }),
        // Only real IMEI numbers, so the receipt can print them (or skip).
        unitImeis: (i.unitIds || [])
          .map(uid => units.find(x => x.id === uid))
          .flatMap(u => (u ? ([u.imei1, u.imei2].filter(Boolean) as string[]) : []))
      })),
      totalAmount: saleMeta.total,
      amountPaid: saleMeta.amountPaid,
      balance: saleMeta.balance,
      paymentMethod: saleMeta.paymentMethod,
      receivingBank: saleMeta.receivingBank,
      status: saleMeta.status,
      dueDate: saleMeta.dueDate,
      notes: saleMeta.notes,
      staffId: currentUser.id,
      staffName: currentUser.name
    };
    
    logActivity(currentUser, 'SALE', `Recorded sale #${newSale.id} (${saleMeta.status}) - ₦${saleMeta.total.toLocaleString()}`);
    
    // Update local state first (Optimistic)
    setSales(prev => [...prev, newSale]);

    if (saleMeta.status !== 'FAILED') {
      const updatedProducts = products.map(p => {
        const soldItem = items.find(i => i.id === p.id);
        return soldItem ? { ...p, stock: p.stock - getConsumedStock(soldItem) } : p;
      });
      setProducts(updatedProducts);
      
      // Sync Stock updates to DB
      for (const p of updatedProducts) {
         if (items.some(i => i.id === p.id)) {
            api.upsertProduct(p);
         }
      }
    }

    if (saleMeta.customerId && saleMeta.status !== 'FAILED') {
      const targetCus = customers.find(c => c.id === saleMeta.customerId);
      if (targetCus) {
        const updatedCustomer = { ...targetCus, totalSpent: targetCus.totalSpent + saleMeta.total };
        setCustomers(prev => prev.map(c => c.id === saleMeta.customerId ? updatedCustomer : c));
        api.upsertCustomer(updatedCustomer);
      }
    }

    // Sync Sale to DB
    await api.createSale(newSale);

    // Tracked units leave the shelf with this sale: mark them sold and drop
    // them from the in-stock pool so the product's quantity falls by exactly
    // the units sold.
    const soldUnitIds = items.flatMap(i => i.unitIds || []);
    if (soldUnitIds.length && saleMeta.status !== 'FAILED') {
      await api.markUnitsSold(soldUnitIds, newSale.id);
      setUnits(prev => prev.map(u => soldUnitIds.includes(u.id)
        ? { ...u, status: 'sold' as const, saleId: newSale.id, soldAt: new Date().toISOString() }
        : u));
    }

    // Mirror the sold units into the stock ledger. The storefront's
    // "Best-selling" section reads this table.
    if (saleMeta.status !== 'FAILED') {
      await api.recordStockMovements(
        items.map(i => ({
          item_id: i.id,
          type: 'sale',
          quantity: -getConsumedStock(i),
          balance_after: products.find(p => p.id === i.id)?.stock ?? null,
          reference: newSale.id,
          notes: 'Till sale'
        }))
      );
    }
  };

  const handleExportData = () => {
    const data = {
      timestamp: new Date().toISOString(),
      settings,
      products,
      customers,
      sales,
      users,
      logs
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `abr_inventory_backup_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };
  
  const NavItem = ({ viewTarget, icon: Icon, label, allowedRoles, badge }: { viewTarget: ViewState, icon: any, label: string, allowedRoles: string[], badge?: number }) => {
    if (currentUser && !allowedRoles.includes(currentUser.role)) return null;

    return (
      <button
        onClick={() => {
          setView(viewTarget);
          if (isMobile) setIsSidebarOpen(false);
        }}
        className={`w-full flex items-center space-x-3 px-4 py-3 rounded-xl transition-all duration-200 group ${
          view === viewTarget 
          ? 'bg-brand-gold text-brand-navy shadow-lg shadow-brand-gold/20' 
          : 'text-brand-muted hover:bg-white/5 hover:text-brand-text'
        }`}
      >
        {/* Active item sits on the gold/light pill, so the icon must match the
            label's dark ink — a white icon vanished into it. */}
        <Icon size={20} className={view === viewTarget ? 'text-brand-navy' : 'text-brand-muted group-hover:text-brand-text'} />
        <span className={`font-medium flex-1 text-left ${!isSidebarOpen && !isMobile ? 'hidden' : 'block'}`}>{label}</span>
        {!!badge && badge > 0 && (
          <span className={`min-w-5 h-5 px-1.5 flex items-center justify-center rounded-full text-[10px] font-bold ${
            view === viewTarget ? 'bg-brand-navy text-brand-gold' : 'bg-red-500 text-white'
          }`}>
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </button>
    );
  };

  // ── Mobile bottom tab bar ────────────────────────────────────────
  // App-style navigation for phones: 3 destinations + "More" per role, where
  // "More" opens the existing drawer with every permitted view. Desktop keeps
  // the sidebar untouched.
  const MOBILE_TABS: Record<UserRole, { view: ViewState; label: string; icon: any }[]> = {
    ADMIN: [
      { view: ViewState.DASHBOARD, label: 'Overview', icon: LayoutDashboard },
      { view: ViewState.INVENTORY, label: 'Inventory', icon: Package },
      { view: ViewState.SALES, label: 'Sell', icon: ShoppingCart },
      { view: ViewState.MESSAGES, label: 'Messages', icon: MessageSquare },
    ],
    SALES_MANAGER: [
      { view: ViewState.SALES, label: 'Sell', icon: ShoppingCart },
      { view: ViewState.REPORTS, label: 'Reports', icon: FileText },
      { view: ViewState.MESSAGES, label: 'Messages', icon: MessageSquare },
    ],
    SALES_REP: [
      { view: ViewState.SALES, label: 'Sell', icon: ShoppingCart },
      { view: ViewState.CUSTOMERS, label: 'Customers', icon: Users },
      { view: ViewState.MESSAGES, label: 'Messages', icon: MessageSquare },
    ],
    INVENTORY_REP: [
      { view: ViewState.INVENTORY, label: 'Inventory', icon: Package },
      { view: ViewState.SALES, label: 'Sell', icon: ShoppingCart },
      { view: ViewState.MESSAGES, label: 'Messages', icon: MessageSquare },
    ],
    SALES_SUPERVISOR: [
      { view: ViewState.SUPERVISOR, label: 'Overview', icon: TrendingUp },
      { view: ViewState.SALES, label: 'Sell', icon: ShoppingCart },
      { view: ViewState.REPORTS, label: 'Reports', icon: FileText },
      { view: ViewState.MESSAGES, label: 'Messages', icon: MessageSquare },
    ],
    STOCK_MANAGER: [
      { view: ViewState.STOCK, label: 'Stock', icon: Boxes },
      { view: ViewState.INVENTORY, label: 'Items', icon: Package },
      { view: ViewState.REPORTS, label: 'Reports', icon: FileText },
      { view: ViewState.MESSAGES, label: 'Messages', icon: MessageSquare },
    ],
  };

  const MobileTabBar = () => {
    if (!currentUser) return null;
    const tabs = MOBILE_TABS[currentUser.role] || [];
    return (
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-brand-surface/95 backdrop-blur-md border-t border-gray-700 tabbar-safe"
        aria-label="Primary"
      >
        <div className="flex items-stretch">
          {tabs.map(t => {
            const Icon = t.icon;
            const active = view === t.view;
            return (
              <button
                key={t.view}
                onClick={() => setView(t.view)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex-1 flex flex-col items-center justify-center gap-0.5 py-2 min-h-[56px] no-tap-delay transition-colors active:scale-95 ${
                  active ? 'text-brand-gold' : 'text-brand-muted'
                }`}
              >
                <span className="relative">
                  <Icon size={21} strokeWidth={active ? 2.4 : 1.9} />
                  {t.view === ViewState.MESSAGES && unreadMessages > 0 && (
                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center">
                      {unreadMessages > 99 ? '99+' : unreadMessages}
                    </span>
                  )}
                </span>
                <span className="text-[10px] font-medium leading-none">{t.label}</span>
                {active && <span className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-brand-gold" />}
              </button>
            );
          })}
          <button
            onClick={() => setIsSidebarOpen(true)}
            aria-label="More"
            className="relative flex-1 flex flex-col items-center justify-center gap-0.5 py-2 min-h-[56px] no-tap-delay text-brand-muted active:scale-95"
          >
            <Menu size={21} strokeWidth={1.9} />
            <span className="text-[10px] font-medium leading-none">More</span>
          </button>
        </div>
      </nav>
    );
  };

  const isStockManager = currentUser?.role === 'STOCK_MANAGER';
  const lowStockProducts = products.filter(p => p.enableLowStockAlert && p.stock <= (p.lowStockThreshold || 10));

  // Alerts for the stock manager, derived from LIVE stock so they appear the
  // moment a product sells down or out — no DB trigger or migration required.
  // (The notifications table is still merged in for anything recorded earlier.)
  const stockAlerts: AppNotification[] = useMemo(() => {
    if (!isStockManager || !currentUser) return [];
    return products
      .filter(p => p.stock <= (p.lowStockThreshold ?? 10))
      .map(p => {
        const out = p.stock <= 0;
        const alertId = `${out ? 'out' : 'low'}-${p.id}`;
        return {
          id: alertId,
          user_id: currentUser.id,
          type: out ? 'OUT_OF_STOCK' : 'LOW_STOCK',
          title: out ? `Sold out: ${p.name}` : `Low stock: ${p.name}`,
          message: out
            ? `${p.name} is sold out. Restock it.`
            : `${p.name} has ${p.stock} left (threshold ${p.lowStockThreshold ?? 10}).`,
          item_id: p.id,
          is_read: stockReadIds.includes(alertId),
          created_at: new Date().toISOString(),
        };
      });
  }, [products, isStockManager, currentUser, stockReadIds]);

  const stockNotifications: AppNotification[] = useMemo(() => {
    if (!isStockManager) return [];
    const liveIds = new Set(stockAlerts.map(n => n.item_id));
    // Live alerts first; keep DB rows only for items not currently flagged,
    // so a sold-out item never shows twice.
    const historical = notifications.filter(n => !liveIds.has(n.item_id));
    return [...stockAlerts, ...historical];
  }, [stockAlerts, notifications, isStockManager]);

  const unreadNotifications = stockNotifications.filter(n => !n.is_read).length;
  const bellAlertCount = isStockManager ? unreadNotifications : lowStockProducts.length;

  // --- RENDER DB SETUP SCREEN IF TABLES MISSING ---
  if (dbSetupRequired) {
     return (
        <div className="min-h-screen bg-brand-bg flex items-center justify-center p-6 transition-colors font-sans">
            <div className="max-w-2xl w-full bg-brand-surface rounded-3xl shadow-2xl p-8 border border-gray-800">
               <div className="flex flex-col items-center text-center mb-8">
                  <div className="w-16 h-16 bg-brand-gold/20 text-brand-gold rounded-full flex items-center justify-center mb-4">
                     <Database size={32} />
                  </div>
                  <h1 className="text-2xl font-bold text-brand-text">Database Setup Required</h1>
                  <p className="text-brand-muted mt-2 max-w-md">
                     The application cannot find the necessary tables in your Supabase project. 
                     Please run the SQL script below in your Supabase SQL Editor.
                  </p>
               </div>
               
               <div className="relative mb-6">
                  <div className="absolute top-3 right-3 z-10">
                     <button 
                                          onClick={handleCopyScript}
                                          className="flex items-center gap-2 px-3 py-1.5 bg-brand-gold text-brand-bg text-xs font-bold rounded-lg hover:bg-brand-gold-light transition-colors"
                                       >
                                          {copied ? <Check size={14} /> : <Copy size={14} />}
                                          {copied ? 'Copied' : 'Copy SQL'}
                                       </button>
                                    </div>
                                    <pre className="w-full h-64 overflow-auto bg-gray-900 border border-gray-700 rounded-xl p-4 text-xs font-mono text-brand-muted custom-scrollbar">
                     {SUPABASE_SCHEMA_SQL}
                  </pre>
               </div>
               
               <button 
                  onClick={handleRetryConnection}
                  className="w-full py-4 bg-brand-gold hover:bg-brand-gold-dark text-brand-navy font-bold rounded-xl shadow-lg shadow-brand-gold/20 transition-all flex items-center justify-center gap-2"
               >
                  <RefreshCw size={20} /> Retry Connection
               </button>
            </div>
        </div>
     );
  }

  // --- RENDER LANDING PAGE IF NOT AUTHENTICATED ---
  if (isCustomerDisplayRoute) {
    return <CustomerDisplayScreen settings={settings} />;
  }

  if (!currentUser) {
    return <LandingPage onLogin={handleLogin} notice={authNotice} isDarkMode={isDarkMode} toggleTheme={() => {}} />;
  }

  // --- RENDER MAIN APP ---
  return (
    <div className="flex h-screen-dvh bg-brand-bg overflow-hidden transition-colors duration-300 font-sans">
      
      {/* Mobile Sidebar Backdrop */}
      {isMobile && isSidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/50 backdrop-blur-sm z-30 animate-fade-in"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside 
        className={`
          fixed lg:static inset-y-0 left-0 z-40
          ${isSidebarOpen ? 'w-64 translate-x-0' : isMobile ? 'w-64 -translate-x-full' : 'w-20 translate-x-0'}
          bg-brand-surface h-full border-r border-gray-700 
          transition-all duration-300 ease-in-out flex flex-col no-print shadow-2xl lg:shadow-none
        `}
      >
        <div className="h-20 flex items-center px-6 border-b border-gray-800 justify-between">
          <div className={`flex items-center gap-2 text-brand-text overflow-hidden ${!isSidebarOpen && !isMobile ? 'justify-center w-full' : ''}`}>
            <img
              src="/abrlogo.png"
              alt="ABR Technologies Limited"
              className="h-10 w-10 shrink-0 rounded-lg bg-white object-contain p-0.5 shadow-lg shadow-brand-gold/10"
            />
            {(isSidebarOpen || isMobile) && <span className="font-bold text-lg tracking-tight whitespace-nowrap">ABR Technologies Limited</span>}
          </div>
          {isMobile && (
            <button onClick={() => setIsSidebarOpen(false)} aria-label="Close menu" className="text-brand-muted p-2 -mr-2 min-w-11 min-h-11 inline-flex items-center justify-center">
              <X size={20} />
            </button>
          )}
        </div>

        <nav className="flex-1 px-3 py-6 space-y-2 overflow-y-auto custom-scrollbar">
          <NavItem viewTarget={ViewState.DASHBOARD} icon={LayoutDashboard} label="Overview" allowedRoles={['ADMIN']} />
          <NavItem viewTarget={ViewState.SALES} icon={ShoppingCart} label="Sales / POS" allowedRoles={['ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_REP', 'SALES_SUPERVISOR']} />
          <NavItem viewTarget={ViewState.CUSTOMERS} icon={Users} label="Customers" allowedRoles={['ADMIN', 'SALES_REP', 'SALES_SUPERVISOR']} />
          <NavItem viewTarget={ViewState.INVENTORY} icon={Package} label="Inventory" allowedRoles={['ADMIN', 'INVENTORY_REP', 'STOCK_MANAGER']} />
          <NavItem viewTarget={ViewState.STOCK} icon={Boxes} label="Stock Control" allowedRoles={['ADMIN', 'STOCK_MANAGER']} />
          <NavItem viewTarget={ViewState.SUPPLIERS} icon={Truck} label="Suppliers" allowedRoles={['ADMIN', 'STOCK_MANAGER']} />
          <NavItem viewTarget={ViewState.REPORTS} icon={FileText} label="Reports" allowedRoles={['ADMIN', 'SALES_MANAGER', 'SALES_SUPERVISOR', 'STOCK_MANAGER']} />
          <NavItem viewTarget={ViewState.STAFF} icon={Shield} label="Staff" allowedRoles={['ADMIN']} />
          <NavItem viewTarget={ViewState.SETTINGS} icon={SettingsIcon} label="Settings" allowedRoles={['ADMIN']} />
          <NavItem viewTarget={ViewState.SUPERVISOR} icon={TrendingUp} label="Sales Overview" allowedRoles={['SALES_SUPERVISOR']} />
          <NavItem viewTarget={ViewState.WEBSITE} icon={Globe} label="Website Admin" allowedRoles={['ADMIN']} />
          <NavItem viewTarget={ViewState.MESSAGES} icon={MessageSquare} label="Messages" allowedRoles={['ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_REP', 'SALES_SUPERVISOR', 'STOCK_MANAGER']} badge={unreadMessages} />
          <NavItem viewTarget={ViewState.PROFILE} icon={UserIcon} label="My Profile" allowedRoles={['ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_REP', 'SALES_SUPERVISOR', 'STOCK_MANAGER']} />
        </nav>

        <div className="p-4 border-t border-gray-800 space-y-2 text-[11px] text-brand-muted/70 text-center">
          ABR POS · v2
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        {/* Header */}
        <header className="h-16 lg:h-20 shrink-0 pt-safe bg-brand-surface/80 backdrop-blur-md border-b border-gray-700 flex items-center justify-between px-4 sm:px-8 z-20 no-print transition-colors duration-300 sticky top-0">
          <div className="flex items-center gap-3 lg:gap-4">
             <button 
               onClick={() => setIsSidebarOpen(!isSidebarOpen)} 
               className="p-2 -ml-2 min-w-11 min-h-11 inline-flex items-center justify-center text-brand-text/70 hover:bg-white/5 rounded-lg transition-colors"
             >
               <Menu size={24} />
             </button>
            <h1 className="text-xl lg:text-2xl font-bold text-brand-text capitalize transition-colors truncate">
              {view === ViewState.DASHBOARD && 'Dashboard'}
              {view === ViewState.INVENTORY && 'Inventory'}
              {view === ViewState.SALES && 'Point of Sale'}
              {view === ViewState.CUSTOMERS && 'Customers'}
              {view === ViewState.REPORTS && 'Analytics'}
              {view === ViewState.SETTINGS && 'Settings'}
              {view === ViewState.STAFF && 'Staff Management'}
              {view === ViewState.SUPERVISOR && 'Sales Overview'}
              {view === ViewState.STOCK && 'Stock Control'}
              {view === ViewState.SUPPLIERS && 'Suppliers'}
              {view === ViewState.WEBSITE && 'Website Admin'}
              {view === ViewState.MESSAGES && 'Messages'}
            </h1>
          </div>
          
          <div className="flex items-center space-x-2 sm:space-x-4">
            {networkError && (
              <div className="flex items-center space-x-2 bg-red-900/30 text-red-400 px-3 py-1.5 rounded-full text-xs font-medium animate-pulse">
                <WifiOff size={14} /> <span className="hidden sm:inline">Offline Mode</span>
              </div>
            )}
            
            <div className={`hidden sm:flex items-center space-x-2 bg-brand-surface border border-gray-700 rounded-full px-3 py-1.5 shadow-sm`}>
              <div className={`w-2 h-2 rounded-full ${networkError ? 'bg-gray-400' : 'bg-green-500 animate-pulse'}`}></div>
              <span className="text-xs font-medium text-brand-text/70">{networkError ? 'Connection Lost' : 'System Online'}</span>
            </div>

            {/* Notifications */}
            <div className="relative" ref={notificationRef}>
              <button 
                onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
                className="p-2 min-w-11 min-h-11 inline-flex items-center justify-center text-brand-text/70 hover:bg-white/5 rounded-lg transition-colors relative"
              >
                <Bell size={20} />
                {bellAlertCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 bg-red-500 rounded-full border-2 border-brand-bg"></span>
                )}
              </button>

              {isNotificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-brand-surface rounded-xl shadow-xl border border-gray-800 overflow-hidden animate-fade-in z-50">
                  <div className="px-4 py-3 border-b border-gray-800 flex justify-between items-center bg-brand-surface">
                    <h3 className="font-semibold text-sm text-brand-text">Notifications</h3>
                    <span className="text-xs text-brand-muted">{bellAlertCount} Alerts</span>
                  </div>
                  <div className="max-h-64 overflow-y-auto">
                    {isStockManager && stockNotifications.map(n => (
                      <button key={n.id} onClick={() => handleMarkNotificationRead(n.id)}
                        className={`w-full text-left px-4 py-3 border-b border-gray-700 hover:bg-white/5 transition-colors flex items-start gap-3 ${n.is_read ? '' : 'bg-brand-gold/5'}`}>
                        <div className={`mt-1 shrink-0 ${n.is_read ? 'text-gray-400' : (n.type === 'OUT_OF_STOCK' ? 'text-red-600' : 'text-red-500')}`}><AlertCircle size={16} /></div>
                        <div>
                          <p className="text-sm font-medium text-brand-text/90">{n.title}</p>
                          <p className="text-xs text-brand-muted mt-0.5">{n.message}</p>
                        </div>
                      </button>
                    ))}
                    {!isStockManager && lowStockProducts.length > 0 && (
                      lowStockProducts.map(p => (
                        <div key={p.id} className="px-4 py-3 border-b border-gray-700 hover:bg-white/5 transition-colors flex items-start gap-3">
                           <div className="mt-1 text-red-500 shrink-0"><AlertCircle size={16} /></div>
                           <div>
                             <p className="text-sm font-medium text-brand-text/90">Low Stock Alert</p>
                             <p className="text-xs text-brand-muted mt-0.5">{p.name} is below threshold ({p.stock} remaining).</p>
                           </div>
                        </div>
                      ))
                    )}
                    {(isStockManager ? stockNotifications.length === 0 : lowStockProducts.length === 0) && (
                      <div className="px-4 py-8 text-center text-brand-muted">
                        <p className="text-sm">No new notifications</p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
            
            {/* Profile Dropdown */}
            <div className="relative" ref={profileRef}>
              <button 
                onClick={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
                className="flex items-center gap-3 pl-2 pr-4 py-1.5 rounded-full hover:bg-white/5 transition-colors"
              >
                <Avatar user={currentUser} size={38} ring="border-2 border-white dark:border-gray-600" className="sm:hidden" />
                <Avatar user={currentUser} size={42} ring="border-2 border-white dark:border-gray-600" className="hidden sm:block" />
                <div className="hidden sm:block text-left">
                  <p className="text-sm font-bold text-brand-text leading-none">{currentUser.name}</p>
                  <p className="text-xs text-brand-muted mt-0.5">{roleLabel(currentUser.role)}</p>
                </div>
              </button>
              
              {isProfileMenuOpen && (
                <div className="absolute right-0 mt-2 w-48 bg-brand-surface rounded-xl shadow-xl border border-gray-800 overflow-hidden animate-fade-in z-50">
                  <div className="px-4 py-3 border-b border-gray-800 flex items-center gap-3">
                    <Avatar user={currentUser} size={36} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-brand-text truncate">{currentUser.name}</p>
                      <p className="text-xs text-brand-muted truncate">{currentUser.email}</p>
                    </div>
                  </div>
                  <div className="p-1">
                    <button
                      onClick={() => { setView(ViewState.PROFILE); setIsProfileMenuOpen(false); }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-brand-text/80 hover:bg-white/5 rounded-lg transition-colors"
                    >
                       <UserIcon size={16} /> My Profile
                    </button>
                    <button 
                      onClick={() => handleLogout('manual')}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                    >
                       <LogOut size={16} /> Logout
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 scroll-smooth scroll-touch pb-28 pb-safe lg:pb-8 relative">
          
          {isLoading && (
            <div className="absolute inset-0 z-50 bg-white/50 bg-brand-bg/50 backdrop-blur-sm flex items-center justify-center">
              <div className="bg-brand-surface p-6 rounded-2xl shadow-xl flex flex-col items-center">
                <Loader2 className="w-8 h-8 text-brand-gold animate-spin mb-2" />
                <p className="text-sm font-medium text-brand-text/70">Syncing data...</p>
              </div>
            </div>
          )}

          <div className="max-w-7xl mx-auto w-full">
            {view === ViewState.DASHBOARD && currentUser.role === 'ADMIN' && <Dashboard products={products} sales={sales} isDarkMode={isDarkMode} />}
            
            {view === ViewState.INVENTORY && (currentUser.role === 'ADMIN' || currentUser.role === 'INVENTORY_REP' || currentUser.role === 'STOCK_MANAGER') && 
              <Inventory products={products} categories={categories} brands={brands} onCreateBrand={handleCreateBrand} onAddProduct={handleAddProduct} onUpdateProduct={handleUpdateProduct} onDeleteProduct={handleDeleteProduct} onCreateCategory={handleCreateCategory} units={units} onSaveUnits={handleSaveUnits}
                canAdd={can(currentUser.role, 'products.add')}
                canEdit={can(currentUser.role, 'products.edit')}
                canDelete={can(currentUser.role, 'products.delete')}
                canSeeCost={can(currentUser.role, 'products.cost')}
                suppliers={suppliers}
                onAddSupplier={handleAddSupplier}
                canAddSupplier={can(currentUser.role, 'suppliers.create')}
                openProductId={inventoryOpenProductId}
                onOpenConsumed={() => setInventoryOpenProductId(null)} />}
            
            {view === ViewState.SALES && ROLE_ACCESS[currentUser.role].includes(ViewState.SALES) &&
              <PointOfSale products={products} customers={customers} onRecordSale={handleRecordSale} onAddCustomer={handleAddCustomer} settings={settings} currentUser={currentUser} sales={sales} units={units} />}
            
            {view === ViewState.CUSTOMERS && (currentUser.role === 'ADMIN' || currentUser.role === 'SALES_REP' || currentUser.role === 'SALES_SUPERVISOR') && 
              <Customers customers={customers} onAddCustomer={handleAddCustomer} onUpdateCustomer={handleUpdateCustomer} onDeleteCustomer={handleDeleteCustomer}
                canCreate={can(currentUser.role, 'customers.create')}
                canDelete={can(currentUser.role, 'customers.delete')} />}
            
            {view === ViewState.REPORTS && ROLE_ACCESS[currentUser.role].includes(ViewState.REPORTS) &&
              <Reports sales={sales} products={products} isDarkMode={isDarkMode} settings={settings}
                allowedKinds={[
                  ...(can(currentUser.role, 'reports.sales') ? ['sales' as const] : []),
                  ...(can(currentUser.role, 'reports.daily') ? ['daily' as const] : []),
                  ...(can(currentUser.role, 'reports.inventory') ? ['inventory' as const] : []),
                ]} />}
            
            {view === ViewState.STAFF && currentUser.role === 'ADMIN' && 
              <Staff users={users} logs={logs} onAddUser={handleAddUser} onUpdateUser={handleUpdateUser} onDeleteUser={handleDeleteUser} />}
            
            {view === ViewState.SETTINGS && currentUser.role === 'ADMIN' && (
              <Settings 
                settings={settings} 
                onSaveSettings={handleUpdateSettings} 
                isDarkMode={isDarkMode} 
                onToggleTheme={() => {}}
                onExportData={handleExportData}
                onResetData={handleResetData}
              />
            )}

            {view === ViewState.SUPERVISOR && currentUser.role === 'SALES_SUPERVISOR' && (
              <SalesSupervisorDashboard
                sales={sales}
                users={users}
                products={products}
                settings={settings}
                currentUser={currentUser}
                onAddSalesRep={handleSupervisorAddRep}
                onNewSale={() => setView(ViewState.SALES)}
              />
            )}

            {view === ViewState.STOCK && (currentUser.role === 'STOCK_MANAGER' || currentUser.role === 'ADMIN') && (
              <StockManagerDashboard
                products={products}
                sales={sales}
                notifications={stockNotifications}
                movements={movements}
                currentUser={currentUser}
                onMarkRead={handleMarkNotificationRead}
                onMarkAllRead={handleMarkAllNotificationsRead}
                onAddStockEntry={handleAddStockEntry}
                onOpenProductForm={(prod) => { setInventoryOpenProductId(prod.id); setView(ViewState.INVENTORY); }}
              />
            )}

            {view === ViewState.WEBSITE && currentUser.role === 'ADMIN' && <WebsiteAdmin />}

            {view === ViewState.SUPPLIERS && (currentUser.role === 'ADMIN' || currentUser.role === 'STOCK_MANAGER') && (
              <Suppliers
                suppliers={suppliers}
                onAddSupplier={handleAddSupplier}
                onUpdateSupplier={handleUpdateSupplier}
                canManage={can(currentUser.role, 'suppliers.create')}
              />
            )}

            {view === ViewState.MESSAGES && (
              <Messages currentUser={currentUser} users={users} onUnreadChange={setUnreadMessages} />
            )}

            {view === ViewState.PROFILE && (
              <Profile currentUser={currentUser} onSaveAvatar={handleSaveAvatar} />
            )}
          </div>
        </div>
      </main>

      <MobileTabBar />
    </div>
  );
};

export default App;
