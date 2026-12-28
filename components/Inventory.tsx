
import React, { useState, useEffect, useRef } from 'react';
import { Product, Category, Brand, ItemUnit, Supplier } from '../types';
import { GoogleGenAI, Type } from "@google/genai";
import { Plus, Search, Edit2, Trash2, X, Upload, AlertTriangle, ScanLine, Loader2, Check, Sparkles, Barcode, Camera, Image as ImageIcon, Bell, QrCode, Download, Printer, Tag, Package as BoxIcon, DollarSign, Lock, Layers, ClipboardPaste } from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import { validateBarcode } from '../services/barcode';
import { generateUnitId, parseUnitLines, unitLabel, validateUnits } from '../services/units';
import QRCode from 'qrcode';
import { formatCurrency } from '../services/format';

interface InventoryProps {
  products: Product[];
  categories: Category[];
  onAddProduct: (p: Product) => void;
  onUpdateProduct: (p: Product) => void;
  onDeleteProduct: (id: string) => void;
  onCreateCategory: (name: string) => Promise<Category | null>;
  brands?: Brand[];
  onCreateBrand: (name: string, category: string) => Promise<Brand | null>;
  // Unit tracking. `units` is every unit in the system, so duplicates across
  // products can be refused here before the save is attempted.
  units: ItemUnit[];
  onSaveUnits: (productId: string, units: ItemUnit[]) => Promise<void>;
  // Stock managers see and edit stock but must never see the cost price.
  canSeeCost?: boolean;
  // Capability gates from services/permissions.ts. UI hiding is only half the
  // rule — the api write paths re-check the same capability before writing.
  canAdd?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  // Suppliers: Inventory Manager can create suppliers (not customers).
  suppliers?: Supplier[];
  // Stock Control reuses THIS form: it sets the id it wants opened.
  openProductId?: string | null;
  onOpenConsumed?: () => void;
  onAddSupplier?: (payload: { name: string; contactName?: string; phone?: string; phone2?: string; email?: string; taxId?: string; address?: string; state?: string; banks?: { bankName: string; accountNumber: string; accountName: string }[] }) => Promise<Supplier>;
  canAddSupplier?: boolean;
}

interface ScannedItem {
  name: string;
  quantity: number;
  price: number;
  category: string;
  supplier: string;
  description?: string;
}

export const Inventory: React.FC<InventoryProps> = ({ products, categories, brands = [], onAddProduct, onUpdateProduct, onDeleteProduct, onCreateCategory, onCreateBrand, units, onSaveUnits, canSeeCost = true, canAdd = true, canEdit = true, canDelete = true, suppliers = [], onAddSupplier, canAddSupplier = false, openProductId = null, onOpenConsumed }) => {
  const [searchTerm, setSearchTerm] = useState('');
  // Suppliers modal (add supplier) — Inventory Manager / Director only.
  const [showSuppliers, setShowSuppliers] = useState(false);
  const emptyBank = { bankName: '', accountNumber: '', accountName: '' };
  const [supplierForm, setSupplierForm] = useState({ name: '', contactName: '', phone: '', phone2: '', email: '', taxId: '', address: '', state: '', banks: [{ ...emptyBank }] });
  const [supplierSaving, setSupplierSaving] = useState(false);
  const [supplierError, setSupplierError] = useState('');

  const handleSaveSupplier = async () => {
    if (!onAddSupplier) return;
    setSupplierError('');
    if (!supplierForm.name.trim()) { setSupplierError('Supplier name is required.'); return; }
    if (!supplierForm.phone.trim()) { setSupplierError('Phone 1 is required.'); return; }
    if (!supplierForm.address.trim()) { setSupplierError('Address is required.'); return; }
    setSupplierSaving(true);
    try {
      await onAddSupplier(supplierForm);
      setSupplierForm({ name: '', contactName: '', phone: '', phone2: '', email: '', taxId: '', address: '', state: '', banks: [{ ...emptyBank }] });
    } catch (e: any) {
      setSupplierError(e?.message || 'Failed to save supplier.');
    } finally {
      setSupplierSaving(false);
    }
  };
  // Inline "create a new category" flow inside the product modal.
  const [showNewCategory, setShowNewCategory] = useState(false);
  const [newCategory, setNewCategory] = useState('');

  const handleCreateCategory = async () => {
    const created = await onCreateCategory(newCategory);
    if (created) setFormData(prev => ({ ...prev, category: created.name, brand: '' }));
    setNewCategory('');
    setShowNewCategory(false);
  };

  // Inline "create a new brand" flow — a brand lives under the chosen category.
  const [showNewBrand, setShowNewBrand] = useState(false);
  const [newBrand, setNewBrand] = useState('');
  const handleCreateBrand = async () => {
    if (!formData.category) { setShowNewBrand(false); return; }
    const created = await onCreateBrand(newBrand, formData.category);
    if (created) setFormData(prev => ({ ...prev, brand: created.name }));
    setNewBrand('');
    setShowNewBrand(false);
  };
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Scan Receipt State
  const [isScanModalOpen, setIsScanModalOpen] = useState(false);
  const [scanImage, setScanImage] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [scannedItems, setScannedItems] = useState<ScannedItem[]>([]);
  const [scanStep, setScanStep] = useState<'upload' | 'review'>('upload');

  // Barcode Scanner State
  const [isBarcodeScannerOpen, setIsBarcodeScannerOpen] = useState(false);
  const [scannerTarget, setScannerTarget] = useState<'search' | 'sku' | 'barcode' | 'unit'>('search');
  // The hardware scanner types its digits and then presses Enter. While the
  // product form is open that Enter submitted the whole form and saved it, so
  // barcode capture now happens in its own dialog: the scan lands in the box,
  // nothing is written to the product until the barcode is committed there.
  const [isBarcodeDialogOpen, setIsBarcodeDialogOpen] = useState(false);
  const [barcodeDraft, setBarcodeDraft] = useState('');
  const [barcodeError, setBarcodeError] = useState('');
  const barcodeDialogRef = useRef<HTMLInputElement | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);

  // QR Code Generator State
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrProduct, setQrProduct] = useState<Product | null>(null);
  const [qrCodeUrl, setQrCodeUrl] = useState('');

  // ── Unit tracking (IMEI / serial / per-unit scan code) ───────────────
  // draftUnits holds the units the open form is editing. For a saved product
  // it starts from that product's real units; for a new one it starts empty.
  const [draftUnits, setDraftUnits] = useState<ItemUnit[]>([]);
  const [unitDraft, setUnitDraft] = useState({ imei1: '', imei2: '', serial: '' });
  const [unitProblems, setUnitProblems] = useState<string[]>([]);
  const [showBulkPaste, setShowBulkPaste] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkNote, setBulkNote] = useState('');
  const unitImeiRef = useRef<HTMLInputElement | null>(null);

  // Unit list for a saved product.
  const [unitsModalProduct, setUnitsModalProduct] = useState<Product | null>(null);
  const [unitSearch, setUnitSearch] = useState('');

  // Dedicated dialog for scanning units. Scanning happens HERE, never inline in
  // the product <form>: a USB scanner types its code and presses Enter, and
  // Enter inside a <form> activates the first submit button and saves the whole
  // product. A dialog rendered as a SIBLING of the form cannot submit it.
  const [isUnitScanOpen, setIsUnitScanOpen] = useState(false);

  // Form State
  const [formData, setFormData] = useState<Partial<Product>>({
    name: '', sku: '', category: '', price: 0, stock: 0, lowStockThreshold: 10, enableLowStockAlert: true, supplier: '', description: '',
    vendorPrice: 0,
    isPublished: false, slug: '', webTitle: '', webDescription: '', webImages: [], compareAtPrice: undefined, allowOversell: false, isFeatured: false
  });

  // Derived from formData, so it must be declared AFTER it — referencing
  // formData at the top of the component body throws a TDZ error at render and
  // blanks the whole Inventory page.
  const brandsForCategory = brands.filter(b => !formData.category || b.category === formData.category);

  // Stock Control's "Add stock" lands here: open the same add/edit form.
  React.useEffect(() => {
    if (!openProductId) return;
    const target = products.find(pr => pr.id === openProductId);
    if (target) handleOpenModal(target);
    onOpenConsumed && onOpenConsumed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openProductId]);

  // A saved unit is findable from the main search box too, by its IMEI,
  // serial or Unit ID - scanning a phone's IMEI at the counter should land on
  // the product it belongs to.
  const filteredProducts = products.filter(p => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return true;
    if (p.name.toLowerCase().includes(term) || p.sku.toLowerCase().includes(term)) return true;
    // Scanning a product's own barcode must land on the product too.
    if (p.barcode && p.barcode.toLowerCase() === term) return true;
    return units.some(u => u.itemId === p.id && [
      u.id, u.imei1, u.imei2, u.serial
    ].some(v => (v || '').toLowerCase() === term));
  });

  // When the search box holds exactly one unit's code (i.e. it was scanned),
  // say which unit it is and whether it is still in stock, so a single scan
  // answers "do we still have this one?" without opening anything.
  const scannedUnit: ItemUnit | null = (() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return null;
    return units.find(u => [u.id, u.imei1, u.imei2, u.serial]
      .some(v => (v || '').toLowerCase() === term)) || null;
  })();

  const unitsOf = (productId: string) => units.filter(u => u.itemId === productId);
  const inStockDraftCount = draftUnits.filter(u => u.status !== 'sold').length;
  const soldDraftCount = draftUnits.filter(u => u.status === 'sold').length;

  // Units belonging to OTHER products are the ones a new value must not clash
  // with; this product's own units are being replaced by the draft.
  const foreignUnits = units.filter(u => u.itemId !== editingProduct?.id);

  const setTrackUnits = (on: boolean) => {
    if (!on && soldDraftCount === 0 && draftUnits.length > 0 &&
        !confirm(`Turn unit tracking off?\n\nThe ${inStockDraftCount} in-stock unit(s) recorded here will be removed. Sold units are kept as history.`)) {
      return;
    }
    if (!on && soldDraftCount > 0) {
      alert(`This product has ${soldDraftCount} sold unit(s). Unit tracking cannot be switched off while sold units exist, so their IMEI history is not lost.`);
      return;
    }
    setDraftUnits(on ? draftUnits : []);
    setUnitProblems([]);
    setFormData(prev => ({ ...prev, trackUnits: on, stock: on ? inStockDraftCount : prev.stock }));
    // Putting the cursor on IMEI 1 means opening the scan dialog, since that is
    // where the field lives now.
    setIsUnitScanOpen(on);
    if (on) setTimeout(() => unitImeiRef.current?.focus(), 50);
  };

  // Robust Barcode Scanner Handling
  useEffect(() => {
    let isMounted = true;

    // Internal helper to safely clear the scanner instance
    const cleanupScanner = () => {
      const scanner = scannerRef.current;
      if (!scanner) return Promise.resolve();

      // We immediately decouple the ref to prevent re-entry
      scannerRef.current = null;

      // Attempt to stop and clear
      return scanner.stop()
        .catch(err => {
           // It's normal to fail stop() if it wasn't running. Ignore.
           // console.warn('Scanner stop warning:', err);
        })
        .finally(() => {
           // Always try to clear the UI element (clear() is typed void but returns a promise)
           return Promise.resolve(scanner.clear()).catch(err => {
             // console.warn('Scanner clear warning:', err);
           });
        });
    };

    if (isBarcodeScannerOpen) {
      const startScanner = async () => {
        // Delay to allow Modal DOM to paint
        await new Promise(resolve => setTimeout(resolve, 300));
        
        if (!isMounted) return;

        const element = document.getElementById("reader");
        // If element doesn't exist (modal closed too fast), abort
        if (!element) return;

        // Cleanup any stale instance (just in case)
        if (scannerRef.current) {
            await cleanupScanner();
        }

        try {
          if (!isMounted) return;
          
          const html5QrCode = new Html5Qrcode("reader");
          scannerRef.current = html5QrCode;

          await html5QrCode.start(
            { facingMode: "environment" },
            {
              fps: 10,
              qrbox: { width: 250, height: 250 },
              aspectRatio: 1.0,
            },
            (decodedText) => {
              if (isMounted) {
                if (scannerTarget === 'search') {
                  setSearchTerm(decodedText);
                  setIsBarcodeScannerOpen(false);
                } else if (scannerTarget === 'sku') {
                  setFormData(prev => ({ ...prev, sku: decodedText }));
                  setIsBarcodeScannerOpen(false);
                } else if (scannerTarget === 'barcode') {
                  const check = validateBarcode(decodedText);
                  if (check.ok) setFormData(prev => ({ ...prev, barcode: check.code }));
                  else alert(check.error);
                  setIsBarcodeScannerOpen(false);
                } else if (scannerTarget === 'unit') {
                  // Stocking a tray of phones: scan the code printed on each
                  // product itself and it becomes that unit's scan code. A
                  // 15-digit value is an IMEI; anything else is the unit's scan
                  // code. The camera stays open for the next item.
                  const code = decodedText.trim();
                  addUnitEntries([/^\d{15}$/.test(code) ? { imei1: code } : { serial: code }]);
                }
              }
            },
            () => {} // Ignore frame read errors
          );
        } catch (err) {
          console.error("Failed to start scanner:", err);
          if (isMounted) {
             // Optional: display error to user
          }
        }
      };

      startScanner();
    }

    return () => {
      isMounted = false;
      // Cleanup when unmounting or when isBarcodeScannerOpen changes to false
      cleanupScanner();
    };
  }, [isBarcodeScannerOpen, scannerTarget]);

  // ── Unit entry ───────────────────────────────────────────────────────
  // One shared path for the quick-add row, the camera scanner and the bulk
  // paste, so format and duplicate rules behave identically everywhere. The
  // problem list is returned BEFORE anything is added: a bad row never gets in.
  const addUnitEntries = (
    entries: { imei1?: string; imei2?: string; serial?: string }[]
  ): boolean => {
    const incoming: ItemUnit[] = entries.map(e => ({
      id: generateUnitId(),
      itemId: editingProduct?.id || '',
      imei1: (e.imei1 || '').trim() || undefined,
      imei2: (e.imei2 || '').trim() || undefined,
      serial: (e.serial || '').trim() || undefined,
      status: 'in_stock',
    }));

    const problems = validateUnits([...draftUnits, ...incoming], foreignUnits)
      .map(p => `Unit ${p.index + 1}: ${p.message}`);
    if (problems.length) {
      setUnitProblems(problems);
      return false;
    }

    const next = [...draftUnits, ...incoming];
    setDraftUnits(next);
    setUnitProblems([]);
    setFormData(prev => ({ ...prev, stock: next.filter(u => u.status !== 'sold').length }));
    return true;
  };

  // The USB scanner types into whichever field happens to have focus, so the
  // value is routed by what it actually is - never rejected for landing in the
  // wrong box. A 15-digit value is an IMEI; an 8/12/13-digit value is a product
  // code; anything with letters is a scan code. A digits-only value of some
  // other length stays in IMEI 1 so the "must be 15 digits" error names the
  // typo instead of quietly storing it as a scan code.
  const routeUnitDraft = (draft: { imei1: string; imei2: string; serial: string }) => {
    let { imei1, imei2, serial } = draft;
    imei1 = imei1.trim(); imei2 = imei2.trim(); serial = serial.trim();

    const isDigits = (v: string) => /^\d+$/.test(v);
    const isImei = (v: string) => /^\d{15}$/.test(v);
    const isProductCode = (v: string) => /^\d{8}$|^\d{12}$|^\d{13}$/.test(v);

    if (imei1 && !isImei(imei1) && (!isDigits(imei1) || isProductCode(imei1))) {
      if (!serial) { serial = imei1; imei1 = ''; }
    }
    if (imei2 && !isImei(imei2)) {
      if (!serial) { serial = imei2; imei2 = ''; }
    }
    return { imei1, imei2, serial };
  };

  const addUnitFromDraft = () => {
    const routed = routeUnitDraft(unitDraft);
    if (!routed.imei1 && !routed.serial) {
      setUnitProblems(['Scan or type the code on the product first.']);
      return;
    }
    if (addUnitEntries([{ imei1: routed.imei1 || undefined, imei2: routed.imei2 || undefined, serial: routed.serial || undefined }])) {
      setUnitDraft({ imei1: '', imei2: '', serial: '' });
      unitImeiRef.current?.focus();
    }
  };

  // The USB scanner types the digits then Enter, so Enter adds the unit and
  // drops the cursor back on IMEI 1 for the next one.
  const onUnitKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      addUnitFromDraft();
    }
  };

  const updateUnitField = (id: string, field: 'imei1' | 'imei2' | 'serial', value: string) =>
    setDraftUnits(prev => prev.map(u => (u.id === id ? { ...u, [field]: value } : u)));

  const removeUnit = (id: string) => {
    const next = draftUnits.filter(u => u.id !== id);
    setDraftUnits(next);
    setUnitProblems([]);
    setFormData(prev => ({ ...prev, stock: next.filter(u => u.status !== 'sold').length }));
  };

  const applyBulkPaste = () => {
    const { units: parsed, skipped } = parseUnitLines(bulkText);
    if (!parsed.length) {
      setBulkNote(skipped.length
        ? `Skipped ${skipped.length} line(s) - no IMEI or serial found: ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''}`
        : 'Paste one IMEI or serial per line first.');
      return;
    }
    if (addUnitEntries(parsed)) {
      setBulkText('');
      setBulkNote(`${parsed.length} unit(s) added.${skipped.length ? ` ${skipped.length} line(s) skipped.` : ''}`);
    } else {
      setBulkNote('Fix the problems above, then paste again.');
    }
  };

  const handleOpenModal = (product?: Product) => {
    // Second layer behind the hidden button: a role without the capability
    // cannot open the form even by re-triggering it from the console.
    if (!product && !canAdd) { alert('Your role cannot add products.'); return; }
    if (product && !canEdit) { alert('Your role cannot edit product details or pricing.'); return; }
    setUnitProblems([]);
    setBulkNote('');
    setBulkText('');
    setShowBulkPaste(false);
    setUnitDraft({ imei1: '', imei2: '', serial: '' });
    if (product) {
      setEditingProduct(product);
      // Existing units load into the form untouched: turning the toggle on for
      // an already-saved product adds to them, it never wipes them.
      setDraftUnits(unitsOf(product.id));
      setFormData({
        ...product,
        enableLowStockAlert: product.enableLowStockAlert ?? true,
        vendorPrice: product.vendorPrice || 0,
        stockDate: product.stockDate ? product.stockDate.slice(0, 16) : new Date().toISOString().slice(0, 16)
      });
    } else {
      setEditingProduct(null);
      setDraftUnits([]);
      setFormData({ 
        name: '', sku: '', category: '', price: 0, stock: 0, lowStockThreshold: 10, enableLowStockAlert: true, supplier: '', description: '',
        imageUrl: `https://picsum.photos/200/200?random=${Math.floor(Math.random()*100)}`,
        vendorPrice: 0,
        stockDate: new Date().toISOString().slice(0, 16),
        trackUnits: false,
        isPublished: false, slug: '', webTitle: '', webDescription: '', webImages: [], compareAtPrice: undefined, allowOversell: false, isFeatured: false
      });
    }
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingProduct(null);
    setDraftUnits([]);
    setUnitProblems([]);
    setBulkNote('');
    // Never leave a scan dialog or the camera overlay behind: that stale
    // overlay sat on top of the app and swallowed every click.
    closeBarcodeDialog();
    setIsBarcodeScannerOpen(false);
    setIsUnitScanOpen(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Barcode is optional, but if one was scanned it must be a real product
    // barcode and must not already belong to a different product.
    const barcodeRaw = (formData.barcode || '').trim();
    let barcode: string | undefined;
    if (barcodeRaw) {
      const check = validateBarcode(barcodeRaw);
      if (!check.ok) {
        alert(check.error);
        return;
      }
      barcode = check.code;
      const owner = products.find(p => p.barcode === barcode && p.id !== editingProduct?.id);
      if (owner) {
        alert(`Barcode ${barcode} is already registered to "${owner.name}". Clear it on that product first.`);
        return;
      }
    }

    // Unit tracking: a tracked product must carry at least one unit, and every
    // unit must be identifiable and unique. Nothing is written until this passes.
    const tracked = !!formData.trackUnits;
    if (tracked) {
      if (draftUnits.length === 0) {
        alert('This product is set to track individual units, but no units have been added yet. Add at least one unit, or turn the toggle off.');
        return;
      }
      const problems = validateUnits(draftUnits, foreignUnits).map(p => `Unit ${p.index + 1}: ${p.message}`);
      if (problems.length) {
        setUnitProblems(problems);
        alert(`Fix these before saving:\n\n${problems.slice(0, 6).join('\n')}${problems.length > 6 ? `\n…and ${problems.length - 6} more.` : ''}`);
        return;
      }
    }

    setIsSaving(true);
    try {
      const product = {
        ...formData,
        barcode: barcode || '',
        trackUnits: tracked,
        // For a tracked product the stock number is the in-stock unit count,
        // never a hand-typed value.
        stock: tracked ? inStockDraftCount : formData.stock,
        id: editingProduct ? editingProduct.id : crypto.randomUUID(),
        // Timestamp comes from the machine clock at submit time, never from the
        // form. Editing an existing product preserves the time it was stocked.
        stockDate: editingProduct
          ? (editingProduct.stockDate || new Date().toISOString())
          : new Date().toISOString()
      } as Product;
      if (editingProduct) await onUpdateProduct(product);
      else await onAddProduct(product);

      if (tracked) {
        await onSaveUnits(product.id, draftUnits.map(u => ({
          ...u,
          itemId: product.id,
          imei1: (u.imei1 || '').trim() || undefined,
          imei2: (u.imei2 || '').trim() || undefined,
          serial: (u.serial || '').trim() || undefined,
        })));
      } else if (editingProduct) {
        // Tracking switched off: drop the in-stock units for this product.
        // (Sold units are refused earlier, so their history is never lost.)
        await onSaveUnits(product.id, []);
      }

      handleCloseModal();
    } catch (err: any) {
      // 23505 = unique violation. The partial unique index on items.barcode is
      // the last line of defence when two tills register the same code at once.
      const message = String(err?.message || '');
      if (err?.code === '23505' && message.includes('barcode')) {
        alert('That barcode is already registered to another product.');
      } else if (err?.code === '23505' && message.includes('slug')) {
        alert('Another product already uses this name for its storefront URL. Rename it slightly, or change the Slug under "Published to website", then save again.');
      } else if (err?.code === '23505' && /imei|serial/.test(message)) {
        const detail = message.match(/Key \(([^)]+)\)=\(([^)]+)\)/);
        alert(detail
          ? `Duplicate ${detail[1]}: ${detail[2]} is already registered to another unit.`
          : 'One of those IMEI or serial numbers is already registered to another unit.');
        setUnitProblems([detail ? `${detail[1]} ${detail[2]} already exists on another unit.` : 'A duplicate IMEI or serial was rejected by the database.']);
      } else {
        alert('Failed to save to database. Check console for details.');
      }
      console.error('Product save failed:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // Escape must always be able to leave a scan surface, whatever has focus.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (unitsModalProduct) setUnitsModalProduct(null);
      else if (isBarcodeDialogOpen) closeBarcodeDialog();
      else if (isUnitScanOpen) setIsUnitScanOpen(false);
      else if (isBarcodeScannerOpen) setIsBarcodeScannerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isBarcodeDialogOpen, isBarcodeScannerOpen, unitsModalProduct, isUnitScanOpen]);

  const openBarcodeScanner = (target: 'search' | 'sku' | 'barcode' | 'unit') => {
    setScannerTarget(target);
    setIsBarcodeScannerOpen(true);
  };

  // USB scanner support. A scanner is just a keyboard: it types the code and
  // presses Enter into whatever has focus, so if focus has drifted onto a
  // button (or nothing at all) the next scan silently vanishes. While the unit
  // section is open, put the cursor back on the first unit field - the same
  // trick the till uses. Never steals focus from a field the user is typing in,
  // and stands down while another dialog is open.
  useEffect(() => {
    if (!isModalOpen || !formData.trackUnits) return;
    // Never refocus the product-form field while another scan surface is on
    // top of it, or a scan lands in the hidden field behind the modal.
    if (isBarcodeDialogOpen || isBarcodeScannerOpen || unitsModalProduct || isUnitScanOpen) return;
    const refocus = () => {
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active?.isContentEditable) return;
      unitImeiRef.current?.focus();
    };
    document.addEventListener('click', refocus);
    refocus();
    return () => document.removeEventListener('click', refocus);
  }, [isModalOpen, formData.trackUnits, isBarcodeDialogOpen, isBarcodeScannerOpen, unitsModalProduct, isUnitScanOpen]);

  const openBarcodeDialog = () => {
    setBarcodeDraft(formData.barcode || '');
    setBarcodeError('');
    setIsBarcodeScannerOpen(false);
    setIsBarcodeDialogOpen(true);
  };

  const closeBarcodeDialog = () => {
    setIsBarcodeDialogOpen(false);
    setBarcodeDraft('');
    setBarcodeError('');
  };

  // Writes the scanned code onto the product being edited. It does NOT save the
  // product - that is still the form's own Save button.
  const commitBarcode = () => {
    const check = validateBarcode(barcodeDraft);
    if (!check.ok) {
      setBarcodeError(check.error);
      return;
    }
    const owner = products.find(p => p.barcode === check.code && p.id !== editingProduct?.id);
    if (owner) {
      setBarcodeError(`Already registered to "${owner.name}". Clear it on that product first.`);
      return;
    }
    setFormData(prev => ({ ...prev, barcode: check.code }));
    closeBarcodeDialog();
  };

  const handleBarcodeDialogKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      // The scanner's own Enter must never reach the product form.
      e.preventDefault();
      e.stopPropagation();
      commitBarcode();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeBarcodeDialog();
    }
  };

  const handleScanImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => setScanImage(reader.result as string);
      reader.readAsDataURL(file);
    }
  };

  const handleProductImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 500 * 1024) { // 500KB Limit
        alert("File size too large. Please upload an image under 500KB.");
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData(prev => ({ ...prev, imageUrl: reader.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };

  const handleAnalyzeReceipt = async () => {
    if (!scanImage) return;
    setIsAnalyzing(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const base64Data = scanImage.split(',')[1];
      const mimeType = scanImage.substring(scanImage.indexOf(':') + 1, scanImage.indexOf(';'));

      const response = await ai.models.generateContent({
        model: 'gemini-3-pro-preview',
        contents: {
          parts: [
            { inlineData: { mimeType, data: base64Data } },
            { text: "Analyze this receipt or invoice image. Extract all listed items as a JSON array named 'items'. For each item, extract the name, quantity (default to 1 if not specified), unit price, category (infer from name), supplier (if visible on receipt header), and a brief description." }
          ]
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    quantity: { type: Type.NUMBER },
                    price: { type: Type.NUMBER },
                    category: { type: Type.STRING },
                    supplier: { type: Type.STRING },
                    description: { type: Type.STRING }
                  }
                }
              }
            }
          }
        }
      });

      if (response.text) {
        const result = JSON.parse(response.text);
        if (result.items && Array.isArray(result.items)) {
          setScannedItems(result.items);
          setScanStep('review');
        }
      }
    } catch (error) {
      console.error("Analysis failed:", error);
      alert("Failed to analyze image. Please try again.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleImportScannedItems = () => {
    scannedItems.forEach(item => {
      const existingProduct = products.find(p => p.name.toLowerCase() === item.name.toLowerCase());
      if (existingProduct) {
        onUpdateProduct({
          ...existingProduct,
          stock: existingProduct.stock + item.quantity,
          price: item.price > 0 ? item.price : existingProduct.price
        });
      } else {
        onAddProduct({
          id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
          name: item.name,
          sku: `SKU-${Math.floor(Math.random() * 10000)}`,
          category: item.category || 'Uncategorized',
          price: item.price,
          stock: item.quantity,
          lowStockThreshold: 10,
          enableLowStockAlert: true,
          supplier: item.supplier || 'Unknown Supplier',
          description: item.description,
          imageUrl: `https://picsum.photos/200/200?random=${Math.floor(Math.random()*100)}`
        });
      }
    });
    setIsScanModalOpen(false);
    setScanImage(null);
    setScannedItems([]);
    setScanStep('upload');
  };

  const handleGenerateQR = async (product: Product) => {
    try {
      const url = await QRCode.toDataURL(product.sku, { width: 400, margin: 2, errorCorrectionLevel: 'H' });
      setQrCodeUrl(url);
      setQrProduct(product);
      setQrModalOpen(true);
    } catch (err) {
      console.error('Failed to generate QR code', err);
      alert('Failed to generate QR code.');
    }
  };

  const handleDownloadQR = () => {
    if (!qrCodeUrl || !qrProduct) return;
    const link = document.createElement('a');
    link.download = `QR-${qrProduct.sku}.png`;
    link.href = qrCodeUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrintQR = () => {
    const printWindow = window.open('', '', 'width=600,height=600');
    if (printWindow) {
       printWindow.document.write(`
           <html>
               <head>
                   <title>Print Label - ${qrProduct?.name}</title>
                   <style>
                       body { font-family: sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; margin: 0; }
                       .label { text-align: center; border: 2px solid #000; padding: 20px; border-radius: 10px; max-width: 300px; }
                       h2 { margin: 0 0 10px; font-size: 18px; line-height: 1.2; }
                       p { margin: 5px 0; font-size: 14px; }
                       img { max-width: 100%; height: auto; display: block; margin: 0 auto; }
                       .sku { font-family: monospace; font-size: 16px; font-weight: bold; letter-spacing: 1px; }
                   </style>
               </head>
               <body>
                   <div class="label">
                       <h2>${qrProduct?.name}</h2>
                       <img src="${qrCodeUrl}" />
                       <p class="sku">${qrProduct?.sku}</p>
                       <p>${qrProduct?.category}</p>
                       <p style="font-size: 20px; font-weight: bold;">${formatCurrency(qrProduct?.price)}</p>
                   </div>
                   <script>
                       window.onload = function() { window.print(); window.close(); }
                   </script>
               </body>
           </html>
       `);
       printWindow.document.close();
    }
  };

  return (
    <div className="space-y-6 relative">
      {/* Mobile-Friendly Header */}
      <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-4">
        <div className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto">
          <div className="relative flex-1 lg:w-80">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
            <input 
              type="text" 
              placeholder="Search or scan SKU, barcode, IMEI or unit code..." 
              className="w-full pl-10 pr-4 py-3 bg-brand-surface border border-gray-700 text-brand-text rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-gold/20 focus:border-brand-gold transition-all shadow-sm"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <button
            onClick={() => openBarcodeScanner('search')}
            className="p-3 bg-brand-surface border border-gray-700 rounded-xl text-brand-text/70 hover:bg-white/5 transition-colors shadow-sm flex items-center justify-center sm:w-auto"
            title="Scan Barcode/QR to Search"
          >
            <Barcode size={20} />
            <span className="sm:hidden ml-2 font-medium">Scan Barcode</span>
          </button>
        </div>
        
        <div className="grid grid-cols-2 sm:flex sm:w-auto gap-3">
          {canAddSupplier && (
            <button
              onClick={() => { setShowSuppliers(true); setSupplierError(''); }}
              className="flex items-center justify-center space-x-2 bg-brand-surface border border-gray-700 text-brand-text px-4 py-3 rounded-xl hover:bg-white/5 transition-colors shadow-sm"
            >
              <Tag size={18} />
              <span className="font-medium whitespace-nowrap">Suppliers</span>
            </button>
          )}
          <button 
            onClick={() => setIsScanModalOpen(true)}
            className="flex items-center justify-center space-x-2 bg-gradient-to-r from-brand-gold/5 to-brand-gold-dark/5 from-brand-gold-dark/20 to-brand-gold-dark/20 text-brand-gold-dark text-brand-gold border border-white/15 dark:border-white/15 px-4 py-3 rounded-xl hover:shadow-md transition-all shadow-sm"
          >
            <Sparkles size={18} className="text-brand-gold text-brand-gold" />
            <span className="font-bold whitespace-nowrap">AI Receipt Scan</span>
          </button>
          {canAdd && (
          <button 
            onClick={() => handleOpenModal()}
            className="flex items-center justify-center space-x-2 bg-gray-900 dark:bg-brand-gold text-white dark:text-brand-navy px-4 py-3 rounded-xl hover:bg-brand-gold-dark dark:hover:bg-brand-gold-dark transition-colors shadow-lg shadow-gray-900/10 shadow-brand-gold/15"
          >
            <Plus size={18} />
            <span className="font-medium whitespace-nowrap">Add Product</span>
          </button>
          )}
        </div>
      </div>

      {/* Floating Action Button for Mobile AI Scan */}
      <button 
        onClick={() => setIsScanModalOpen(true)}
        className="fixed bottom-24 right-6 lg:hidden w-14 h-14 bg-gradient-to-r from-brand-gold to-brand-gold-dark text-white rounded-full shadow-xl shadow-brand-gold/30 flex items-center justify-center hover:scale-105 active:scale-95 transition-all z-40"
        title="AI Receipt Scan"
      >
        <Sparkles size={24} />
      </button>

      {/* Scanned unit result: which unit, whose product, still in stock? */}
      {scannedUnit && (() => {
        const owner = products.find(p => p.id === scannedUnit.itemId);
        const sold = scannedUnit.status === 'sold';
        return (
          <div className={`flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 ${sold ? 'border-gray-700 bg-gray-500/10' : 'border-emerald-500/40 bg-emerald-500/10'}`}>
            <Layers size={18} className={sold ? 'text-gray-400' : 'text-emerald-400'} />
            <div className="min-w-0">
              <p className="font-mono text-sm font-bold text-brand-text">{unitLabel(scannedUnit)}</p>
              <p className="text-xs text-brand-muted">
                {owner ? owner.name : 'Product deleted'} · Unit ID {scannedUnit.id}
                {scannedUnit.imei2 ? ` · IMEI2 ${scannedUnit.imei2}` : ''}
              </p>
            </div>
            <span className={`ml-auto rounded-md px-2.5 py-1 text-xs font-bold ${sold ? 'bg-gray-500/20 text-gray-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
              {sold ? `Sold${scannedUnit.saleId ? ` · ${scannedUnit.saleId}` : ''}` : 'In stock'}
            </span>
          </div>
        );
      })()}

      {/* Product Grid - Responsive Columns */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6">
        {filteredProducts.map((product) => {
          const isLowStock = product.enableLowStockAlert && product.stock <= (product.lowStockThreshold || 10);
          return (
            <div key={product.id} className={`group bg-brand-surface rounded-2xl p-4 shadow-sm border hover:shadow-md transition-all duration-300 flex flex-col ${isLowStock ? 'border-red-200 dark:border-red-900/30' : 'border-gray-800'}`}>
              <div className="relative aspect-square rounded-xl overflow-hidden bg-gray-50 dark:bg-gray-700 mb-4">
                <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                <div className={`absolute top-2 right-2 backdrop-blur-sm px-2 py-1 rounded-lg text-xs font-bold shadow-sm flex items-center gap-1 ${isLowStock ? 'bg-red-500 text-white' : 'bg-white/90 bg-brand-surface/90 text-brand-text/80'}`}>
                  {isLowStock && <AlertTriangle size={10} />}
                  Qty: {product.stock}
                </div>
                {product.trackUnits && (
                  <div className="absolute top-2 left-2 backdrop-blur-sm px-2 py-1 rounded-lg text-[10px] font-bold shadow-sm bg-brand-gold/90 text-brand-navy flex items-center gap-1">
                    <Layers size={10} /> {unitsOf(product.id).length} units
                  </div>
                )}
              </div>
              <div className="flex-1">
                <div className="flex justify-between items-start">
                  <div>
                    <h3 className="font-semibold text-brand-text line-clamp-1 text-sm sm:text-base" title={product.name}>{product.name}</h3>
                    <p className="text-xs text-brand-muted uppercase tracking-wide mt-1">{product.category}</p>
                    <span className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${product.isPublished ? 'bg-emerald-500/15 text-emerald-400' : 'bg-gray-500/15 text-gray-400'}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${product.isPublished ? 'bg-emerald-400' : 'bg-gray-500'}`} />
                      {product.isPublished ? 'On website' : 'Not on website'}
                    </span>
                    {product.isFeatured && (
                      <span className="ml-1 inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-brand-gold/15 text-brand-gold">★ Featured</span>
                    )}
                  </div>
                  <div className="text-right">
                    <span className="block font-bold text-brand-text text-sm sm:text-base">{formatCurrency(product.price)}</span>
                  </div>
                </div>
                {product.description && <p className="text-xs text-gray-400 mt-2 line-clamp-2">{product.description}</p>}
                <div className="flex justify-between items-center mt-2">
                  <p className="text-xs text-gray-400">SKU: {product.sku}</p>
                  {isLowStock && <span className="text-[10px] text-red-500 font-medium">Low Stock</span>}
                </div>
                {product.stockDate && (
                  <p className="text-[10px] text-brand-muted mt-1">Stocked: {new Date(product.stockDate).toLocaleDateString()} {new Date(product.stockDate).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</p>
                )}
              </div>
              <div className="mt-4 pt-4 border-t border-gray-50 dark:border-gray-700 flex justify-between items-center lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                <div className="flex gap-1">
                  {product.trackUnits && (
                    <button
                      onClick={() => { setUnitsModalProduct(product); setUnitSearch(''); }}
                      className="p-2 text-brand-muted hover:text-brand-gold hover:bg-brand-gold/10 dark:hover:bg-white/10 rounded-lg transition-colors"
                      title="View / print unit codes"
                    >
                      <Layers size={16} />
                    </button>
                  )}
                  <button onClick={() => handleGenerateQR(product)} className="p-2 text-brand-muted hover:text-brand-gold hover:text-brand-gold hover:bg-brand-gold/10 dark:hover:bg-white/10 rounded-lg transition-colors" title="Generate QR Code"><QrCode size={16} /></button>
                </div>
                <div className="flex gap-1">
                    {canEdit && (
                    <button onClick={() => handleOpenModal(product)} className="p-2 text-brand-muted hover:text-brand-gold hover:text-brand-gold hover:bg-brand-gold/5 hover:bg-brand-gold-dark/20 rounded-lg transition-colors"><Edit2 size={16} /></button>
                    )}
                    {canDelete && (
                    <button onClick={() => onDeleteProduct(product.id)} className="p-2 text-brand-muted hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"><Trash2 size={16} /></button>
                    )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Responsive Modals */}
      {(isModalOpen || isScanModalOpen || isBarcodeScannerOpen || isBarcodeDialogOpen || qrModalOpen || !!unitsModalProduct || isUnitScanOpen) && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
          onClick={e => { if (e.target === e.currentTarget) { closeBarcodeDialog(); setIsBarcodeScannerOpen(false); } }}
        >
          
          {/* Add/Edit Product Modal */}
          {isModalOpen && (
            <div className="bg-brand-surface w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-xl sm:rounded-2xl shadow-2xl animate-fade-in-up flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-800 flex justify-between items-center bg-gray-50/50 dark:bg-gray-700/50 sticky top-0 z-10 backdrop-blur-md flex-none">
                <h3 className="text-lg font-bold text-brand-text">{editingProduct ? 'Edit Product' : 'New Product'}</h3>
                <button onClick={handleCloseModal} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><X size={24} /></button>
              </div>
              
              <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
                <div className="p-6 space-y-5 flex-1 overflow-y-auto custom-scrollbar">
                  
                  {/* Image Upload Section */}
                  <div className="flex items-start gap-4">
                    <div className="w-24 h-24 rounded-xl bg-gray-50 dark:bg-gray-700 border border-gray-700 flex items-center justify-center overflow-hidden relative shrink-0 group">
                      {formData.imageUrl ? (
                        <img src={formData.imageUrl} alt="Preview" className="w-full h-full object-cover" />
                      ) : (
                        <ImageIcon className="text-gray-300 dark:text-gray-500" size={32} />
                      )}
                      {formData.imageUrl && (
                          <button 
                            type="button"
                            onClick={() => setFormData(prev => ({ ...prev, imageUrl: '' }))}
                            className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-white"
                          >
                            <X size={20} />
                          </button>
                      )}
                    </div>
                    <div className="flex-1 h-24">
                      <label className="flex flex-col items-center justify-center w-full h-full border-2 border-gray-300 dark:border-gray-600 border-dashed rounded-xl cursor-pointer bg-gray-50 dark:bg-gray-700/30 hover:bg-brand-gold/5 dark:hover:bg-white/5 hover:border-white/30 dark:hover:border-white/25 transition-all group">
                        <div className="flex flex-col items-center justify-center pt-2 pb-3 text-gray-400 group-hover:text-brand-gold transition-colors">
                          <Upload className="w-6 h-6 mb-1" />
                          <p className="text-xs text-center"><span className="font-semibold">Click to upload</span> or drag and drop</p>
                          <p className="text-[10px] opacity-70 mt-1">PNG, JPG up to 500KB</p>
                        </div>
                        <input type="file" className="hidden" accept="image/*" onChange={handleProductImageUpload} />
                      </label>
                    </div>
                  </div>

                  {/* Basic Info */}
                  <div className="grid grid-cols-2 gap-4">
                    <div className="col-span-2">
                      <label className="block text-sm font-medium text-brand-text/80 mb-1">Product Name</label>
                      <input required type="text" className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl focus:ring-2 focus:ring-brand-gold/20 focus:border-brand-gold outline-none transition-all" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <label className="block text-sm font-medium text-brand-text/80 mb-1">Category</label>
                      {showNewCategory ? (
                        <div className="flex gap-2">
                          <input
                            autoFocus
                            type="text"
                            placeholder="New category name"
                            className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none"
                            value={newCategory}
                            onChange={e => setNewCategory(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleCreateCategory(); } }}
                          />
                          <button type="button" onClick={handleCreateCategory} className="px-4 rounded-xl bg-brand-gold text-brand-navy font-bold whitespace-nowrap">Add</button>
                          <button type="button" onClick={() => { setShowNewCategory(false); setNewCategory(''); }} className="px-3 rounded-xl border border-gray-700 text-brand-text/70">×</button>
                        </div>
                      ) : (
                        <select
                          required
                          value={formData.category || ''}
                          onChange={e => {
                            if (e.target.value === '__new__') setShowNewCategory(true);
                            else setFormData({ ...formData, category: e.target.value, brand: '' });
                          }}
                          className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none"
                        >
                          <option value="">Select a category…</option>
                          {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                          {/* Keep an unknown/legacy value selectable so editing never blanks it. */}
                          {formData.category && !categories.some(c => c.name === formData.category) && (
                            <option value={formData.category}>{formData.category} (current)</option>
                          )}
                          <option value="__new__">＋ New category…</option>
                        </select>
                      )}
                    </div>
                    {/* Brand sits beside the category and is scoped to it. */}
                    <div className="col-span-2 sm:col-span-1">
                      <label className="block text-sm font-medium text-brand-text/80 mb-1">Brand</label>
                      {!formData.category ? (
                        <input disabled placeholder="Pick a category first" className="w-full px-3 py-3 border border-gray-700 bg-brand-bg/40 text-brand-muted rounded-xl outline-none cursor-not-allowed" />
                      ) : showNewBrand ? (
                        <div className="flex gap-2">
                          <input
                            autoFocus
                            type="text"
                            placeholder={`New brand in ${formData.category}`}
                            className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none"
                            value={newBrand}
                            onChange={e => setNewBrand(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleCreateBrand(); } }}
                          />
                          <button type="button" onClick={handleCreateBrand} className="px-4 rounded-xl bg-brand-gold text-brand-navy font-bold whitespace-nowrap">Add</button>
                          <button type="button" onClick={() => { setShowNewBrand(false); setNewBrand(''); }} className="px-3 rounded-xl border border-gray-700 text-brand-text/70">×</button>
                        </div>
                      ) : (
                        <select
                          value={formData.brand || ''}
                          onChange={e => {
                            if (e.target.value === '__new__') setShowNewBrand(true);
                            else setFormData({ ...formData, brand: e.target.value });
                          }}
                          className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none"
                        >
                          <option value="">No brand</option>
                          {brandsForCategory.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                          {formData.brand && !brandsForCategory.some(b => b.name === formData.brand) && (
                            <option value={formData.brand}>{formData.brand} (current)</option>
                          )}
                          <option value="__new__">＋ New brand…</option>
                        </select>
                      )}
                    </div>
                  </div>

                  {/* Pricing Section */}
                  <div className="bg-gray-50 dark:bg-gray-700/30 p-4 rounded-xl border border-gray-800 space-y-4">
                     <div className="flex items-center gap-2 mb-2 text-sm font-bold text-brand-text">
                        <DollarSign size={16} className="text-brand-gold" />
                        Pricing
                     </div>
                     
                     <div className="grid grid-cols-2 gap-4">
                        {canSeeCost && (
                        <div className="col-span-2 sm:col-span-1 relative">
                           <label className="flex items-center gap-1 text-sm font-medium text-brand-text/80 mb-1">
                              Vendor Price (Cost)
                              <Lock size={12} className="text-gray-400" />
                           </label>
                           <input type="number" className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={formData.vendorPrice} onChange={e => setFormData({...formData, vendorPrice: parseFloat(e.target.value)})} placeholder="0.00" />
                           <p className="text-[10px] text-gray-400 mt-1">Not visible on receipts</p>
                        </div>
                        )}
                        <div className="col-span-2 sm:col-span-1">
                          <label className="flex items-center gap-1 text-sm font-medium text-brand-text/80 mb-1">
                             Selling Price
                             <Tag size={12} className="text-gray-400" />
                          </label>
                          <input required type="number" className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={formData.price} onChange={e => setFormData({...formData, price: parseFloat(e.target.value)})} placeholder="0.00" />
                        </div>
                     </div>
                  </div>

                  {/* Inventory & Stock */}
                  <div className="grid grid-cols-2 gap-4">
                     <div className="col-span-1">
                      <label className="block text-sm font-medium text-brand-text/80 mb-1">
                        {formData.trackUnits ? 'Available Units' : 'Current Stock (Units)'}
                      </label>
                      {formData.trackUnits ? (
                        <div className="w-full px-3 py-3 border border-gray-700 bg-gray-50 dark:bg-gray-700/40 text-brand-text rounded-xl">
                          <span className="font-bold">{inStockDraftCount}</span> in stock
                          {soldDraftCount > 0 && <span className="ml-2 text-xs text-brand-muted">{soldDraftCount} sold</span>}
                        </div>
                      ) : (
                        <input required type="number" className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={formData.stock} onChange={e => setFormData({...formData, stock: parseInt(e.target.value)})} />
                      )}
                    </div>
                     <div className="col-span-2 flex gap-4">
                      <div className="flex-1">
                        <label className="block text-sm font-medium text-brand-text/80 mb-1">Low Stock Threshold</label>
                        <input required type="number" className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={formData.lowStockThreshold} onChange={e => setFormData({...formData, lowStockThreshold: parseInt(e.target.value)})} />
                      </div>
                      <div className="flex-1 flex flex-col justify-end pb-2">
                         <button type="button" onClick={() => setFormData(prev => ({...prev, enableLowStockAlert: !prev.enableLowStockAlert}))} className="flex items-center gap-3 p-1 cursor-pointer">
                            <div className={`w-12 h-6 rounded-full transition-colors relative ${formData.enableLowStockAlert ? 'bg-brand-gold/50' : 'bg-gray-300 dark:bg-gray-600'}`}>
                              <div className={`w-4 h-4 rounded-full bg-white absolute top-1 transition-transform ${formData.enableLowStockAlert ? 'left-7' : 'left-1'}`}></div>
                            </div>
                            <span className="text-sm font-medium text-brand-text/80">Alert me</span>
                         </button>
                      </div>
                    </div>
                  </div>

                  {/* ── Track individual units (IMEI / Scan ID) ─────────────── */}
                  <div className="rounded-xl border border-gray-800 bg-gray-50 dark:bg-gray-700/30 p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="flex items-center gap-2 text-sm font-semibold text-brand-text">
                          <ScanLine size={16} className="text-brand-gold" />
                          Track individual units (IMEI / Scan ID)
                        </p>
                        <p className="mt-0.5 text-xs text-brand-muted">
                          For phones, laptops, tablets, printers and power devices. Every unit gets its own IMEI or serial and its own scannable code. Leave this off for accessories — the form then works exactly as before.
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-pressed={!!formData.trackUnits}
                        onClick={() => setTrackUnits(!formData.trackUnits)}
                        className={`relative flex-none w-12 h-7 rounded-full transition-colors ${formData.trackUnits ? 'bg-brand-gold' : 'bg-gray-600'}`}
                      >
                        <span className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${formData.trackUnits ? 'left-6' : 'left-1'}`} />
                      </button>
                    </div>

                    {formData.trackUnits && (
                      <div className="mt-4 space-y-4 border-t border-gray-800 pt-4">

                        {/* Scanning never happens inline in this <form>: the
                            scanner's Enter would activate the Save button. It
                            opens a dedicated dialog instead. */}
                        <button
                          type="button"
                          onClick={() => setIsUnitScanOpen(true)}
                          className="w-full flex items-center justify-center gap-2 rounded-xl bg-brand-gold px-4 py-3 font-bold text-brand-navy transition-colors hover:bg-brand-gold-dark"
                        >
                          <ScanLine size={16} /> Scan Units
                        </button>
                        <p className="text-xs text-brand-muted">
                          Opens its own window: scan the code already printed on each product (its own QR or barcode) and it lands in the right box by itself — 15 digits becomes the IMEI, anything else becomes the scan code. Enter adds the unit and returns the cursor for the next one, and never saves this product. You can also type units by hand there.
                        </p>
                        {unitProblems.length > 0 && (
                          <div className="space-y-1 rounded-xl border border-red-500/40 bg-red-500/10 p-3">
                            {unitProblems.slice(0, 8).map((p, i) => (
                              <p key={i} className="text-xs text-red-400">{p}</p>
                            ))}
                            {unitProblems.length > 8 && <p className="text-xs text-red-400">…and {unitProblems.length - 8} more.</p>}
                          </div>
                        )}

                        {/* The units themselves */}
                        <div>
                          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-brand-muted">
                            {draftUnits.length} unit{draftUnits.length === 1 ? '' : 's'} on this product
                          </p>
                          {draftUnits.length === 0 ? (
                            <p className="rounded-xl border border-dashed border-gray-700 px-4 py-6 text-center text-xs text-brand-muted">
                              No units yet. Add the first one above.
                            </p>
                          ) : (
                            <div className="max-h-72 space-y-2 overflow-y-auto custom-scrollbar pr-1">
                              {draftUnits.map((unit, index) => {
                                const sold = unit.status === 'sold';
                                return (
                                  <div key={unit.id} className={`rounded-xl border p-3 ${sold ? 'border-gray-800 bg-gray-900/30 opacity-70' : 'border-gray-700 bg-brand-surface'}`}>
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-mono text-[11px] text-brand-muted">{index + 1}. {unit.id}</span>
                                      <div className="flex items-center gap-1">
                                        <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${sold ? 'bg-gray-500/20 text-gray-400' : 'bg-emerald-500/15 text-emerald-400'}`}>
                                          {sold ? (unit.saleId ? `Sold · ${unit.saleId}` : 'Sold') : 'In stock'}
                                        </span>
                                        {!sold && (
                                          <button type="button" onClick={() => removeUnit(unit.id)} className="rounded-lg p-1 text-brand-muted hover:text-red-500" title="Remove unit">
                                            <Trash2 size={14} />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    {sold ? (
                                      <p className="mt-1 font-mono text-xs text-brand-text/70">
                                        {unit.imei1 || unit.serial || '—'}{unit.imei2 ? ` · ${unit.imei2}` : ''}
                                      </p>
                                    ) : (
                                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                                        <input type="text" autoComplete="off" placeholder="IMEI 1" className="rounded-lg border border-gray-700 bg-brand-surface px-2 py-2 font-mono text-xs text-brand-text outline-none" value={unit.imei1 || ''} onChange={e => updateUnitField(unit.id, 'imei1', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } }} />
                                        <input type="text" autoComplete="off" placeholder="IMEI 2" className="rounded-lg border border-gray-700 bg-brand-surface px-2 py-2 font-mono text-xs text-brand-text outline-none" value={unit.imei2 || ''} onChange={e => updateUnitField(unit.id, 'imei2', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } }} />
                                        <input type="text" placeholder="Scan code" className="rounded-lg border border-gray-700 bg-brand-surface px-2 py-2 font-mono text-xs text-brand-text outline-none" value={unit.serial || ''} onChange={e => updateUnitField(unit.id, 'serial', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } }} />
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                     <div className="col-span-2">
                      <label className="block text-sm font-medium text-brand-text/80 mb-1">Product barcode</label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="Nothing registered yet"
                          className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none font-mono"
                          value={formData.barcode || ''}
                          onChange={e => setFormData({ ...formData, barcode: e.target.value })}
                          onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
                        />
                        <button type="button" onClick={openBarcodeDialog} className="flex items-center gap-2 px-4 rounded-xl bg-brand-gold text-brand-navy font-bold whitespace-nowrap">
                          <Barcode size={18} /> Scan
                        </button>
                        {formData.barcode ? (
                          <button type="button" onClick={() => setFormData({ ...formData, barcode: '' })} className="px-3 rounded-xl border border-gray-700 text-brand-text/70" title="Clear barcode">×</button>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs text-brand-muted">EAN-8, UPC-A or EAN-13 digits. Scanning it at the till adds this product to the sale.</p>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-sm font-medium text-brand-text/80 mb-1">Supplier</label>
                      <select
                        value={formData.supplier || ''}
                        onChange={e => setFormData({ ...formData, supplier: e.target.value })}
                        className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none"
                      >
                        <option value="">No supplier</option>
                        {suppliers.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
                        {/* Keep a legacy free-text supplier selectable so editing never blanks it. */}
                        {formData.supplier && !suppliers.some(s => s.name === formData.supplier) && (
                          <option value={formData.supplier}>{formData.supplier} (current)</option>
                        )}
                      </select>
                      {suppliers.length === 0 && (
                        <p className="mt-1 text-xs text-brand-muted">No suppliers saved yet — add one from the Suppliers button.</p>
                      )}
                    </div>
                     <div className="col-span-2 sm:col-span-1">
                      <label className="block text-sm font-medium text-brand-text/80 mb-1">Stock Date &amp; Time</label>
                      {/* Automatic, read-only: the stocking timestamp is the
                          computer's clock at the moment of the save, never a
                          hand-picked value. An existing product keeps the time
                          it was actually stocked. */}
                      <input type="datetime-local" readOnly disabled className="w-full px-3 py-3 border border-gray-700 bg-brand-bg/40 text-brand-muted rounded-xl outline-none cursor-not-allowed" value={formData.stockDate || ''} />
                    </div>
                     <div className="col-span-2">
                      <label className="block text-sm font-medium text-brand-text/80 mb-1">Description</label>
                      <textarea rows={3} className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none resize-none" value={formData.description || ''} onChange={e => setFormData({...formData, description: e.target.value})} placeholder="Optional details..." />
                    </div>
                  </div>
                {/* ===== Website / storefront ===== */}
                <div className="mt-6 p-4 rounded-xl border border-gray-800 bg-brand-bg/40">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-brand-text">Publish to website</p>
                      <p className="text-xs text-brand-muted mt-0.5">
                        Same row, same stock number the storefront reads. Cost price and supplier are never exposed to the website.
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-pressed={!!formData.isPublished}
                      onClick={() => setFormData(prev => ({ ...prev, isPublished: !prev.isPublished }))}
                      className={`relative flex-none w-12 h-7 rounded-full transition-colors ${formData.isPublished ? 'bg-brand-gold' : 'bg-gray-600'}`}
                    >
                      <span className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${formData.isPublished ? 'left-6' : 'left-1'}`} />
                    </button>
                  </div>

                  {/* Feature on the storefront's homepage — independent of publishing. */}
                  <div className="mt-4 flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-brand-text">Feature on homepage</p>
                      <p className="text-xs text-brand-muted mt-0.5">
                        Pins this product to the storefront's “Featured” section.
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-pressed={!!formData.isFeatured}
                      onClick={() => setFormData(prev => ({ ...prev, isFeatured: !prev.isFeatured }))}
                      className={`relative flex-none w-12 h-7 rounded-full transition-colors ${formData.isFeatured ? 'bg-brand-gold' : 'bg-gray-600'}`}
                    >
                      <span className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${formData.isFeatured ? 'left-6' : 'left-1'}`} />
                    </button>
                  </div>

                  {formData.isPublished && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4 pt-4 border-t border-gray-800">
                      <div>
                        <label className="block text-sm font-medium text-brand-text/80 mb-1">Slug (URL)</label>
                        <input type="text" className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={formData.slug || ''} onChange={e => setFormData({ ...formData, slug: e.target.value })} placeholder={formData.name ? formData.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : 'auto from product name'} />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-brand-text/80 mb-1">Compare-at price (₦)</label>
                        <input type="number" className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={formData.compareAtPrice ?? ''} onChange={e => setFormData({ ...formData, compareAtPrice: e.target.value === '' ? undefined : parseFloat(e.target.value) })} placeholder="Optional, shows a strike-through" />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-sm font-medium text-brand-text/80 mb-1">Web title</label>
                        <input type="text" className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={formData.webTitle || ''} onChange={e => setFormData({ ...formData, webTitle: e.target.value })} placeholder="Falls back to the product name" />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-sm font-medium text-brand-text/80 mb-1">Web description</label>
                        <textarea rows={3} className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none resize-none" value={formData.webDescription || ''} onChange={e => setFormData({ ...formData, webDescription: e.target.value })} placeholder="Customer-facing copy. Falls back to the internal description." />
                      </div>
                      <div className="sm:col-span-2">
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-sm font-medium text-brand-text/80">Web images (one URL per line)</label>
                          <button type="button" onClick={() => setFormData(prev => ({ ...prev, webImages: Array.from(new Set([...(prev.webImages || []), prev.imageUrl || ''].filter(Boolean))) }))} className="text-xs font-bold text-brand-gold hover:text-brand-gold-dark">
                            + Use main image
                          </button>
                        </div>
                        <textarea rows={3} className="w-full px-3 py-3 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none resize-none font-mono text-xs" value={(formData.webImages || []).join('\n')} onChange={e => setFormData({ ...formData, webImages: e.target.value.split('\n').map(s => s.trim()).filter(Boolean) })} placeholder={'https://.../front.jpg\nhttps://.../side.jpg'} />
                        {!(formData.webImages || []).length && formData.imageUrl && (
                          <p className="text-xs text-brand-muted mt-1">Empty = the website uses the product image.</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <input type="checkbox" id="allowOversell" className="w-4 h-4 accent-amber-500" checked={!!formData.allowOversell} onChange={e => setFormData({ ...formData, allowOversell: e.target.checked })} />
                        <label htmlFor="allowOversell" className="text-sm font-medium text-brand-text/80">Allow oversell (backorder when sold out)</label>
                      </div>
                    </div>
                  )}
                </div>
                </div>

                {/* Sticky Footer for Buttons */}
                <div className="flex-none pt-4 flex justify-end space-x-3 p-6 border-t border-gray-800 bg-brand-surface rounded-b-2xl z-10">
                  <button type="button" onClick={handleCloseModal} className="flex-1 sm:flex-none px-6 py-3 text-brand-text/70 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 rounded-xl font-medium">Cancel</button>
                  <button type="submit" disabled={isSaving} className="flex-1 sm:flex-none px-6 py-3 text-brand-navy bg-brand-gold hover:bg-brand-gold-dark disabled:opacity-50 disabled:cursor-not-allowed rounded-xl font-medium shadow-lg shadow-brand-gold/20 flex items-center justify-center gap-2">
                  {isSaving && <Loader2 size={16} className="animate-spin" />}
                  {isSaving ? 'Saving...' : 'Save'}
                </button>
                </div>
              </form>
            </div>
          )}

          {/* Camera scan - phone/laptop camera fallback for the USB scanner. */}
          {isBarcodeScannerOpen && (
            <div className="bg-brand-surface w-full max-w-sm rounded-2xl shadow-2xl p-6 animate-scale-in">
              <div className="w-full flex justify-between items-start mb-4">
                <div>
                  <h3 className="text-lg font-bold text-brand-text">Camera scan</h3>
                  <p className="text-xs text-brand-muted mt-0.5">Use this when the USB scanner is not at hand.</p>
                </div>
                <button type="button" onClick={() => setIsBarcodeScannerOpen(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><X size={24} /></button>
              </div>
              <div id="reader" className="min-h-[240px] overflow-hidden rounded-xl border border-gray-700 bg-black/30" />
            </div>
          )}

          {/* Register a barcode onto the product currently open in the form. */}
          {isBarcodeDialogOpen && (
            <div className="bg-brand-surface w-full max-w-md rounded-2xl shadow-2xl p-6 animate-scale-in">
              <div className="flex justify-between items-start mb-4">
                <div>
                  <h3 className="text-lg font-bold text-brand-text">Scan product barcode</h3>
                  <p className="text-xs text-brand-muted mt-0.5">
                    Attaching to: <span className="font-semibold">{formData.name || 'this product'}</span>
                  </p>
                </div>
                <button type="button" onClick={closeBarcodeDialog} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><X size={24} /></button>
              </div>

              <label className="block text-sm font-medium text-brand-text/80 mb-1">Barcode</label>
              <input
                ref={barcodeDialogRef}
                type="text"
                inputMode="numeric"
                autoFocus
                placeholder="Waiting for scan..."
                className="w-full px-3 py-4 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none font-mono text-center text-lg tracking-[0.2em]"
                value={barcodeDraft}
                onChange={e => { setBarcodeDraft(e.target.value); setBarcodeError(''); }}
                onKeyDown={handleBarcodeDialogKeyDown}
              />
              {barcodeError
                ? <p className="mt-2 text-sm text-red-500">{barcodeError}</p>
                : <p className="mt-2 text-xs text-brand-muted">Point the scanner here - Enter saves the barcode. EAN-8, UPC-A or EAN-13 only.</p>}

              {formData.barcode && (
                <p className="mt-3 text-xs text-brand-muted">
                  Currently on this product: <span className="font-mono text-brand-text">{formData.barcode}</span>
                </p>
              )}

              <div className="mt-5 flex flex-wrap gap-3">
                <button type="button" onClick={commitBarcode} className="flex-1 px-4 py-3 bg-brand-gold text-brand-navy rounded-xl font-bold hover:bg-brand-gold-dark transition-all">
                  Save barcode
                </button>
                <button type="button" onClick={() => openBarcodeScanner('barcode')} className="px-4 py-3 border border-gray-700 text-brand-text rounded-xl font-medium hover:bg-white/5 transition-all flex items-center gap-2">
                  <Camera size={18} /> Camera
                </button>
                <button type="button" onClick={() => { setBarcodeDraft(''); setBarcodeError(''); }} className="px-4 py-3 border border-gray-700 text-brand-text rounded-xl font-medium hover:bg-white/5 transition-all">
                  Clear
                </button>
              </div>
              <p className="mt-3 text-xs text-brand-muted">The product itself is only saved with the form's Save button.</p>
            </div>
          )}

          {/* Scan Units dialog — the ONLY place units are scanned or typed while
              the product form is open. It is a sibling of the <form>, so the
              scanner's Enter can never press the form's Save button. Committing
              a unit touches local state only; nothing is written until the form
              itself is saved. */}
          {isUnitScanOpen && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/40 backdrop-blur-sm p-0 sm:p-4">
            <div className="bg-brand-surface w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-xl sm:rounded-2xl shadow-2xl animate-scale-in flex flex-col overflow-hidden">
              <div className="flex items-center justify-between border-b border-gray-800 px-6 py-4 flex-none">
                <div>
                  <h3 className="text-lg font-bold text-brand-text">Scan Units</h3>
                  <p className="text-xs text-brand-muted mt-0.5">
                    Adding to: <span className="font-semibold">{formData.name || 'this product'}</span>
                  </p>
                </div>
                <button type="button" onClick={() => setIsUnitScanOpen(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><X size={24} /></button>
              </div>

              <div className="p-6 space-y-4 flex-1 overflow-y-auto custom-scrollbar">

                {/* Type or scan one unit — Enter adds it and returns the cursor. */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    ref={unitImeiRef}
                    type="text"
                    autoComplete="off"
                    placeholder="IMEI 1 — 15 digits"
                    className="w-full rounded-xl border border-gray-700 bg-brand-surface px-3 py-3 font-mono text-brand-text outline-none focus:border-brand-gold"
                    value={unitDraft.imei1}
                    onChange={e => setUnitDraft({ ...unitDraft, imei1: e.target.value })}
                    onKeyDown={onUnitKeyDown}
                  />
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder="IMEI 2 — optional (dual SIM)"
                    className="w-full rounded-xl border border-gray-700 bg-brand-surface px-3 py-3 font-mono text-brand-text outline-none focus:border-brand-gold"
                    value={unitDraft.imei2}
                    onChange={e => setUnitDraft({ ...unitDraft, imei2: e.target.value })}
                    onKeyDown={onUnitKeyDown}
                  />
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder="Scan code — the code on the product itself (laptops, printers, power units)"
                    className="w-full rounded-xl border border-gray-700 bg-brand-surface px-3 py-3 font-mono text-brand-text outline-none focus:border-brand-gold sm:col-span-2"
                    value={unitDraft.serial}
                    onChange={e => setUnitDraft({ ...unitDraft, serial: e.target.value })}
                    onKeyDown={onUnitKeyDown}
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={addUnitFromDraft} className="flex-1 rounded-xl bg-brand-gold px-4 py-3 font-bold text-brand-navy transition-colors hover:bg-brand-gold-dark sm:flex-none">
                    <span className="inline-flex items-center gap-2"><Plus size={16} /> Add unit</span>
                  </button>
                  <button type="button" onClick={() => openBarcodeScanner('unit')} className="flex items-center gap-2 rounded-xl border border-gray-700 px-4 py-3 text-brand-text transition-colors hover:bg-white/5">
                    <Camera size={16} /> Scan with camera
                  </button>
                  <button type="button" onClick={() => setShowBulkPaste(v => !v)} className="flex items-center gap-2 rounded-xl border border-gray-700 px-4 py-3 text-brand-text transition-colors hover:bg-white/5">
                    <ClipboardPaste size={16} /> Paste a list
                  </button>
                </div>

                {showBulkPaste && (
                  <div className="space-y-2">
                    <textarea
                      rows={5}
                      className="w-full resize-none rounded-xl border border-gray-700 bg-brand-surface px-3 py-3 font-mono text-xs text-brand-text outline-none focus:border-brand-gold"
                      placeholder={'353967111234561\n353967111234562\n353967111234563, 353967111234599, S/N-001'}
                      value={bulkText}
                      onChange={e => setBulkText(e.target.value)}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" onClick={applyBulkPaste} className="rounded-xl bg-brand-gold px-4 py-2 text-sm font-bold text-brand-navy hover:bg-brand-gold-dark">
                        Add all lines
                      </button>
                      <button type="button" onClick={() => { setBulkText(''); setBulkNote(''); }} className="rounded-xl border border-gray-700 px-4 py-2 text-sm text-brand-text/70">
                        Clear
                      </button>
                      {bulkNote && <span className="text-xs text-brand-muted">{bulkNote}</span>}
                    </div>
                  </div>
                )}

                {unitProblems.length > 0 && (
                  <div className="space-y-1 rounded-xl border border-red-500/40 bg-red-500/10 p-3">
                    {unitProblems.slice(0, 8).map((p, i) => (
                      <p key={i} className="text-xs text-red-400">{p}</p>
                    ))}
                    {unitProblems.length > 8 && <p className="text-xs text-red-400">…and {unitProblems.length - 8} more.</p>}
                  </div>
                )}

                <div>
                  <p className="mb-2 text-xs font-bold uppercase tracking-wide text-brand-muted">
                    {draftUnits.length} unit{draftUnits.length === 1 ? '' : 's'} on this product
                  </p>
                  {draftUnits.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-gray-700 px-4 py-6 text-center text-xs text-brand-muted">
                      No units yet. Scan or type the first one above.
                    </p>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto custom-scrollbar pr-1">
                      {draftUnits.map((unit, index) => {
                        const sold = unit.status === 'sold';
                        return (
                          <div key={unit.id} className={`rounded-xl border p-3 ${sold ? 'border-gray-800 bg-gray-900/30 opacity-70' : 'border-gray-700 bg-brand-surface'}`}>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[11px] text-brand-muted">{index + 1}. {unit.id}</span>
                              <div className="flex items-center gap-1">
                                <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${sold ? 'bg-gray-500/20 text-gray-400' : 'bg-emerald-500/15 text-emerald-400'}`}>
                                  {sold ? (unit.saleId ? `Sold · ${unit.saleId}` : 'Sold') : 'In stock'}
                                </span>
                                {!sold && (
                                  <button type="button" onClick={() => removeUnit(unit.id)} className="rounded-lg p-1 text-brand-muted hover:text-red-500" title="Remove unit">
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                            {sold ? (
                              <p className="mt-1 font-mono text-xs text-brand-text/70">
                                {unit.imei1 || unit.serial || '—'}{unit.imei2 ? ` · ${unit.imei2}` : ''}
                              </p>
                            ) : (
                              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                                <input type="text" autoComplete="off" placeholder="IMEI 1" className="rounded-lg border border-gray-700 bg-brand-surface px-2 py-2 font-mono text-xs text-brand-text outline-none" value={unit.imei1 || ''} onChange={e => updateUnitField(unit.id, 'imei1', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } }} />
                                <input type="text" autoComplete="off" placeholder="IMEI 2" className="rounded-lg border border-gray-700 bg-brand-surface px-2 py-2 font-mono text-xs text-brand-text outline-none" value={unit.imei2 || ''} onChange={e => updateUnitField(unit.id, 'imei2', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } }} />
                                <input type="text" placeholder="Scan code" className="rounded-lg border border-gray-700 bg-brand-surface px-2 py-2 font-mono text-xs text-brand-text outline-none" value={unit.serial || ''} onChange={e => updateUnitField(unit.id, 'serial', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } }} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex-none border-t border-gray-800 p-6">
                <button type="button" onClick={() => setIsUnitScanOpen(false)} className="w-full rounded-xl bg-brand-gold px-4 py-3 font-bold text-brand-navy transition-colors hover:bg-brand-gold-dark">
                  Done
                </button>
                <p className="mt-3 text-xs text-brand-muted text-center">Nothing here is saved yet. Close this, review the product, then press Save on the product form.</p>
              </div>
            </div>
            </div>
          )}

          {/* QR Code Modal */}
          {qrModalOpen && qrProduct && (
             <div className="bg-brand-surface w-full max-w-sm rounded-2xl shadow-2xl p-6 animate-scale-in flex flex-col items-center">
                 <div className="w-full flex justify-between items-center mb-4">
                     <h3 className="text-lg font-bold text-brand-text">QR Code</h3>
                     <button onClick={() => setQrModalOpen(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><X size={24} /></button>
                 </div>
                 <div className="bg-white p-4 rounded-xl shadow-inner border border-gray-100 mb-4 w-full flex justify-center">
                     <img src={qrCodeUrl} alt="QR Code" className="max-w-full h-auto" />
                 </div>
                 <div className="text-center mb-6">
                     <h4 className="font-bold text-brand-text">{qrProduct.name}</h4>
                     <p className="font-mono text-sm text-brand-muted mt-1">{qrProduct.sku}</p>
                 </div>
                 <div className="flex w-full gap-3">
                     <button onClick={handleDownloadQR} className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-brand-gold text-brand-navy rounded-xl font-medium hover:bg-brand-gold-dark transition-all"><Download size={18} /> Download</button>
                     <button onClick={handlePrintQR} className="flex-1 flex items-center justify-center gap-2 px-4 py-3 border border-gray-700 text-brand-text rounded-xl font-medium hover:bg-white/5 transition-all"><Printer size={18} /> Print</button>
                 </div>
             </div>
          )}

          {/* Unit list + printable per-unit codes for a tracked product. */}
          {unitsModalProduct && (
             <div className="bg-brand-surface w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-2xl sm:rounded-2xl shadow-2xl animate-scale-in flex flex-col overflow-hidden">
                 <div className="flex items-center justify-between border-b border-gray-800 px-6 py-4 flex-none">
                     <div>
                       <h3 className="text-lg font-bold text-brand-text">Units</h3>
                       <p className="text-xs text-brand-muted mt-0.5">{unitsModalProduct.name}</p>
                     </div>
                     <button onClick={() => setUnitsModalProduct(null)} className="text-gray-400 hover:text-gray-200"><X size={24} /></button>
                 </div>

                 <div className="p-6 space-y-4 flex-1 overflow-y-auto custom-scrollbar">
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                      <input
                        type="text"
                        autoFocus
                        placeholder="Search this product's units by IMEI, serial or Unit ID…"
                        className="w-full rounded-xl border border-gray-700 bg-brand-surface pl-10 pr-3 py-3 font-mono text-sm text-brand-text outline-none focus:border-brand-gold"
                        value={unitSearch}
                        onChange={e => setUnitSearch(e.target.value)}
                      />
                    </div>

                    {(() => {
                      const all = unitsOf(unitsModalProduct.id);
                      const needle = unitSearch.trim().toLowerCase();
                      const list = needle
                        ? all.filter(u => [u.id, u.imei1, u.imei2, u.serial].some(v => (v || '').toLowerCase().includes(needle)))
                        : all;
                      if (!list.length) {
                        return (
                          <p className="rounded-xl border border-dashed border-gray-700 px-4 py-10 text-center text-sm text-brand-muted">
                            {all.length ? 'No unit matches that IMEI, serial or Unit ID.' : 'This product has no units recorded.'}
                          </p>
                        );
                      }
                      return (
                        <div className="space-y-2">
                          {list.map(unit => (
                            <div key={unit.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-700 bg-brand-surface p-3">
                              <div className="min-w-0">
                                <p className="font-mono text-xs text-brand-text">{unitLabel(unit)}</p>
                                <p className="mt-0.5 font-mono text-[11px] text-brand-muted">
                                  {unit.id}
                                  {unit.imei1 && unit.serial ? ` · S/N ${unit.serial}` : ''}
                                  {unit.imei2 ? ` · IMEI2 ${unit.imei2}` : ''}
                                </p>
                              </div>
                              <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${unit.status === 'sold' ? 'bg-gray-500/20 text-gray-400' : 'bg-emerald-500/15 text-emerald-400'}`}>
                                {unit.status === 'sold' ? 'Sold' : 'In stock'}
                              </span>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                 </div>
             </div>
          )}

          {/* Scan Modals... */}
        </div>
      )}

      {/* Suppliers modal — create suppliers (Inventory Manager / Director). */}
      {showSuppliers && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4">
          <div className="bg-brand-surface w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-bold text-brand-text">Suppliers</h2>
              <button onClick={() => setShowSuppliers(false)} className="text-gray-400 hover:text-gray-200" aria-label="Close suppliers"><X size={22} /></button>
            </div>

            <div className="space-y-2 mb-6 max-h-56 overflow-y-auto">
              {suppliers.length === 0 && (
                <p className="text-sm text-brand-muted">No suppliers saved yet.</p>
              )}
              {suppliers.map(s => (
                <div key={s.id} className="rounded-xl border border-gray-700 bg-brand-bg/40 px-4 py-3">
                  <p className="font-medium text-brand-text">{s.name}</p>
                  <p className="text-xs text-brand-muted">
                    {[s.contactName, s.phone, s.phone2, s.email, s.taxId, s.address, s.state].filter(Boolean).join(' · ') || 'No contact details'}
                    {(s.banks || []).length > 0 && ` · ${(s.banks || []).length} bank acct${(s.banks || []).length > 1 ? 's' : ''}`}
                  </p>
                </div>
              ))}
            </div>

            <div className="space-y-3 border-t border-gray-700 pt-4">
              <p className="text-sm font-semibold text-brand-text">Add supplier</p>
              <div>
                <label className="block text-xs font-medium text-brand-text/80 mb-1">Name <span className="text-red-400">*</span></label>
                <input type="text" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={supplierForm.name} onChange={e => setSupplierForm({ ...supplierForm, name: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-brand-text/80 mb-1">Contact person</label>
                <input type="text" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={supplierForm.contactName} onChange={e => setSupplierForm({ ...supplierForm, contactName: e.target.value })} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Phone 1 <span className="text-red-400">*</span></label>
                  <input type="tel" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={supplierForm.phone} onChange={e => setSupplierForm({ ...supplierForm, phone: e.target.value })} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Phone 2</label>
                  <input type="tel" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={supplierForm.phone2} onChange={e => setSupplierForm({ ...supplierForm, phone2: e.target.value })} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Email</label>
                  <input type="email" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={supplierForm.email} onChange={e => setSupplierForm({ ...supplierForm, email: e.target.value })} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Tax ID</label>
                  <input type="text" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={supplierForm.taxId} onChange={e => setSupplierForm({ ...supplierForm, taxId: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-brand-text/80 mb-1">Address <span className="text-red-400">*</span></label>
                <input type="text" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={supplierForm.address} onChange={e => setSupplierForm({ ...supplierForm, address: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-brand-text/80 mb-1">State</label>
                <input type="text" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={supplierForm.state} onChange={e => setSupplierForm({ ...supplierForm, state: e.target.value })} />
              </div>

              {/* Bank accounts — a supplier can pay/receive through several banks. */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-brand-text/80">Bank accounts</p>
                  <button type="button" onClick={() => setSupplierForm({ ...supplierForm, banks: [...supplierForm.banks, { ...emptyBank }] })}
                    className="text-xs font-bold text-brand-gold hover:text-brand-gold-dark">+ Add bank</button>
                </div>
                {supplierForm.banks.map((b, i) => (
                  <div key={i} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end bg-brand-navy/40 border border-gray-700 rounded-xl p-2">
                    <div>
                      <label className="block text-[11px] font-medium text-brand-text/70 mb-1">Bank name</label>
                      <input type="text" className="w-full px-3 py-2 border border-gray-700 bg-brand-surface text-brand-text rounded-lg outline-none"
                        value={b.bankName} onChange={e => setSupplierForm({ ...supplierForm, banks: supplierForm.banks.map((x, j) => j === i ? { ...x, bankName: e.target.value } : x) })} />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-brand-text/70 mb-1">Account number</label>
                      <input type="text" inputMode="numeric" className="w-full px-3 py-2 border border-gray-700 bg-brand-surface text-brand-text rounded-lg outline-none"
                        value={b.accountNumber} onChange={e => setSupplierForm({ ...supplierForm, banks: supplierForm.banks.map((x, j) => j === i ? { ...x, accountNumber: e.target.value } : x) })} />
                    </div>
                    <div className="flex gap-2">
                      <div className="flex-1">
                        <label className="block text-[11px] font-medium text-brand-text/70 mb-1">Account name</label>
                        <input type="text" className="w-full px-3 py-2 border border-gray-700 bg-brand-surface text-brand-text rounded-lg outline-none"
                          value={b.accountName} onChange={e => setSupplierForm({ ...supplierForm, banks: supplierForm.banks.map((x, j) => j === i ? { ...x, accountName: e.target.value } : x) })} />
                      </div>
                      {supplierForm.banks.length > 1 && (
                        <button type="button" title="Remove bank" onClick={() => setSupplierForm({ ...supplierForm, banks: supplierForm.banks.filter((_, j) => j !== i) })}
                          className="p-2 mb-0.5 text-gray-400 hover:text-red-400"><Trash2 size={16} /></button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {supplierError && <p className="text-xs text-red-500">{supplierError}</p>}
              <div className="flex gap-3 pt-1">
                <button type="button" onClick={() => setShowSuppliers(false)} className="flex-1 py-2.5 text-brand-text/70 bg-gray-100 dark:bg-gray-700 rounded-xl font-medium">Close</button>
                <button type="button" onClick={handleSaveSupplier} disabled={supplierSaving} className="flex-1 py-2.5 text-brand-navy bg-brand-gold rounded-xl font-medium disabled:opacity-60">
                  {supplierSaving ? 'Saving…' : 'Save supplier'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
