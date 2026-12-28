
export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode?: string; // Product barcode: EAN-8 / UPC-A / EAN-13 digits. '' = not registered.
  category: string;
  brand?: string; // items.brand — brand within the category (Phones -> Infinix)
  price: number;
  stock: number;
  lowStockThreshold?: number;
  enableLowStockAlert?: boolean;
  supplier: string;
  description?: string;
  imageUrl?: string;
  stockDate?: string; // ISO datetime when product was stocked
  
  vendorPrice?: number;
  pricePerPack?: number;
  quantityPerPack?: number;

  // --- Web / storefront fields (items.is_published etc.) ---
  // Same row, same stock number; these only decide what the website shows.
  isPublished?: boolean;
  slug?: string;
  webTitle?: string;
  webDescription?: string;
  webImages?: string[];
  compareAtPrice?: number;
  allowOversell?: boolean;
  isFeatured?: boolean;

  // --- Unit tracking (items.track_units) ---
  // When true this product is stocked as individual units (item_units rows),
  // each with its own IMEI/serial and scannable Unit ID. `stock` is then the
  // count of in-stock units, not a hand-typed number.
  trackUnits?: boolean;
}

export type UnitStatus = 'in_stock' | 'sold';

// One physical item. See supabase/migrations/0006_item_units.sql.
export interface ItemUnit {
  id: string;        // Unit ID, system-generated (U-XXXX...). Printed as a QR.
  itemId: string;    // parent product id
  imei1?: string;    // 15 digits, required for phones/some tablets
  imei2?: string;    // optional, dual-SIM
  serial?: string;   // optional, for laptops/printers/power units
  status: UnitStatus;
  saleId?: string;   // the sale this unit went out on
  createdAt?: string;
  soldAt?: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
}

export interface Brand {
  id: string;
  name: string;
  category: string;
}

export interface SupplierBank {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface Supplier {
  id: string;
  name: string;
  contactName?: string;
  phone?: string;
  phone2?: string;
  email?: string;
  taxId?: string;
  address?: string;
  state?: string;
  // A supplier can hold several accounts (one per bank).
  banks?: SupplierBank[];
  createdAt?: string;
}

export interface ReceivingBank {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  createdAt?: string;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  address?: string;
  notes?: string;
  totalSpent: number;
}

export interface SaleItem {
  productId: string;
  productName: string;
  quantity: number;
  priceAtSale: number;
  unitType?: 'piece' | 'pack'; // Track what unit was sold
  // Unit IDs sold on this line, for tracked products. The exact IMEIs behind
  // the quantity, so a receipt or report can name the physical units.
  unitIds?: string[];
  unitLabels?: string[];
  // IMEI numbers (imei1 / imei2) of the units sold on this line. Empty for
  // products that have no IMEI assigned; the receipt skips the line then.
  unitImeis?: string[];
}

export type PaymentStatus = 'PAID' | 'PARTIAL' | 'CREDIT' | 'FAILED';

export interface Sale {
  id: string;
  date: string; // ISO string
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  items: SaleItem[];
  totalAmount: number;
  amountPaid: number;
  balance: number;
  paymentMethod: string;
  // Chosen receiving bank for Transfer payments (0011 adds sales."receivingBank").
  receivingBank?: string;
  status: PaymentStatus;
  dueDate?: string;
  notes?: string;
  staffId: string;
  staffName: string;
}

export interface CartItem extends Product {
  cartQuantity: number;
  unitType: 'piece' | 'pack';
  // For tracked products: the exact units in this cart line. Quantity follows
  // unitIds.length, and confirming the sale marks exactly these units sold.
  unitIds?: string[];
}

export interface AppSettings {
  companyName: string;
  email: string;
  phone: string;
  address: string;
  currencySymbol: string;
  taxRate: number;
  logoUrl?: string;
  receiptPrefix?: string;
  receiptIdDigits?: number;
  // Settings > Daily Summary toggle. Undefined (old rows / un-migrated DB) is
  // treated as "on" so the manual report keeps working. See 0008 migration.
  dailySummaryEnabled?: boolean;
}

export type UserRole = 'ADMIN' | 'SALES_MANAGER' | 'SALES_REP' | 'INVENTORY_REP' | 'SALES_SUPERVISOR' | 'STOCK_MANAGER';

// In-app notification rows (notifications table). Only the stock manager
// dashboard reads these today; the low-stock trigger fills them server-side.
export interface AppNotification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  message: string;
  item_id?: string;
  is_read: boolean;
  created_at: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  password?: string; // In a real app, this would be hashed
  role: UserRole;
  isActive: boolean;
  lastLogin?: string;
  // Small square data URL (256px JPEG). Only the picture is self-service; the
  // rest of the account belongs to the Director. See services/avatars.ts.
  avatarUrl?: string;
}

export interface ActivityLog {
  id: string;
  userId: string;
  userName: string;
  action: string;
  details: string;
  timestamp: string;
}

// Admin <-> user messaging. See supabase/migrations/0007_messages.sql.
export type MessageType = 'direct' | 'broadcast' | 'reply';

export interface Message {
  id: string;
  type: MessageType;
  sender_id: string;
  sender_name: string;
  sender_role: string;
  recipient_id?: string | null; // null for a broadcast
  parent_id?: string | null;    // null for a root message / announcement
  title?: string | null;
  body: string;
  target_roles?: string[] | null; // broadcast audience: ['ALL'] or role names
  body_html?: string | null;      // sanitized rich-text version of body
  font_style?: string | null;     // 'default' | 'serif' | 'mono' | 'hand' | 'round'
  report_requested?: boolean | null;
  report_type?: string | null;    // role key of the template that produced a report
  report_data?: Record<string, any> | null;
  report_request_id?: string | null;
  created_at: string;
  attachments?: MessageAttachment[]; // filled in client-side from message_attachments
}

export interface MessageAttachment {
  id: string;
  message_id: string;
  file_name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by: string;
  created_at: string;
  url?: string;   // public URL, filled in client-side
}

export enum ViewState {
  DASHBOARD = 'DASHBOARD',
  INVENTORY = 'INVENTORY',
  SALES = 'SALES',
  CUSTOMERS = 'CUSTOMERS',
  REPORTS = 'REPORTS',
  SETTINGS = 'SETTINGS',
  STAFF = 'STAFF',
  SUPERVISOR = 'SUPERVISOR',
  STOCK = 'STOCK',
  SUPPLIERS = 'SUPPLIERS',
  WEBSITE = 'WEBSITE',
  MESSAGES = 'MESSAGES',
  PROFILE = 'PROFILE'
}
