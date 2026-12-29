import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Link2,
  Minus,
  Pencil,
  Plus,
  ShoppingBag,
  Store,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { BillLineItem, StoreMenuItem } from '../types/civic';
import {
  convertPriceEmrToIon,
  convertPriceIonToEmr,
  formatPriceValue,
  roundEmrPrice,
  roundIonPrice,
} from '../lib/currency';
import {
  CUSTOM_OPTION_VALUE,
  collectMenuCategoryOptions,
  collectMenuSizeOptions,
  collectMenuSubGroupOptions,
  groupMenuItemsByCategoryAndSubGroup,
} from '../lib/menuCategories';

export interface BillItemsEditorProps {
  items: BillLineItem[];
  onChange: (next: BillLineItem[]) => void;
  menuItems?: StoreMenuItem[];
  emrPerIon?: number;
  title?: string;
  compact?: boolean;
  showStorePicker?: boolean;
}

export function BillItemsEditor({
  items,
  onChange,
  menuItems = [],
  emrPerIon = 1,
  title = 'Bill Line Items',
  compact = false,
  showStorePicker,
}: BillItemsEditorProps) {
  const { mapFeatures, registry } = useCivic();
  const safeRate = Math.max(0.0001, Number(emrPerIon || registry?.emrPerIon) || 1);

  const shouldShowStorePicker = showStorePicker ?? menuItems.length === 0;
  const storesWithMenus = useMemo(
    () =>
      mapFeatures
        .filter((f) => Array.isArray(f.menuItems) && f.menuItems.length > 0)
        .sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [mapFeatures]
  );
  const [selectedStoreId, setSelectedStoreId] = useState('');

  const effectiveMenuItems = useMemo(() => {
    if (menuItems.length > 0) return menuItems;
    if (!selectedStoreId) return [];
    const store = storesWithMenus.find((s) => s.id === selectedStoreId);
    return store?.menuItems || [];
  }, [menuItems, selectedStoreId, storesWithMenus]);

  const [name, setName] = useState('');
  const [qty, setQty] = useState('1');
  const [unitPriceEmr, setUnitPriceEmr] = useState('');
  const [unitPriceIon, setUnitPriceIon] = useState('');
  const [linkPrices, setLinkPrices] = useState(true);
  const [categorySelect, setCategorySelect] = useState('');
  const [customCategory, setCustomCategory] = useState('');
  const [subGroup, setSubGroup] = useState('');
  const [sizeSelect, setSizeSelect] = useState('');
  const [customSize, setCustomSize] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [openCats, setOpenCats] = useState<Record<string, boolean>>({});
  const [openSubs, setOpenSubs] = useState<Record<string, boolean>>({});

  const availableMenu = useMemo(
    () => effectiveMenuItems.filter((m) => m.available !== false),
    [effectiveMenuItems]
  );

  const groupedMenu = useMemo(
    () => groupMenuItemsByCategoryAndSubGroup(availableMenu),
    [availableMenu]
  );

  const categoryOptions = useMemo(
    () => collectMenuCategoryOptions(effectiveMenuItems),
    [effectiveMenuItems]
  );

  const resolvedCategory =
    categorySelect === CUSTOM_OPTION_VALUE ? customCategory.trim() : categorySelect.trim();

  const subGroupOptions = useMemo(
    () => collectMenuSubGroupOptions(effectiveMenuItems, resolvedCategory || undefined),
    [effectiveMenuItems, resolvedCategory]
  );

  const sizeOptions = useMemo(
    () => collectMenuSizeOptions(effectiveMenuItems),
    [effectiveMenuItems]
  );

  const resolvedSize =
    sizeSelect === CUSTOM_OPTION_VALUE ? customSize.trim() : sizeSelect.trim();

  const resetForm = () => {
    setEditingItemId(null);
    setName('');
    setQty('1');
    setUnitPriceEmr('');
    setUnitPriceIon('');
    setSubGroup('');
    setCategorySelect('');
    setCustomCategory('');
    setSizeSelect('');
    setCustomSize('');
  };

  const handleEmrChange = (raw: string) => {
    setUnitPriceEmr(raw);
    if (!linkPrices) return;
    if (raw.trim() === '') {
      setUnitPriceIon('');
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setUnitPriceIon(String(convertPriceEmrToIon(parsed, safeRate)));
  };

  const handleIonChange = (raw: string) => {
    setUnitPriceIon(raw);
    if (!linkPrices) return;
    if (raw.trim() === '') {
      setUnitPriceEmr('');
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setUnitPriceEmr(String(convertPriceIonToEmr(parsed, safeRate)));
  };

  const handleToggleLink = () => {
    const nextLinked = !linkPrices;
    setLinkPrices(nextLinked);
    if (!nextLinked) return;

    // Sync active form inputs
    if (unitPriceEmr.trim() !== '' && Number.isFinite(Number(unitPriceEmr))) {
      setUnitPriceIon(String(convertPriceEmrToIon(Number(unitPriceEmr), safeRate)));
    } else if (unitPriceIon.trim() !== '' && Number.isFinite(Number(unitPriceIon))) {
      setUnitPriceEmr(String(convertPriceIonToEmr(Number(unitPriceIon), safeRate)));
    }

    // Sync all existing line items to the exchange rate
    if (items.length > 0) {
      onChange(
        items.map((it) => {
          const syncedUnitIon = convertPriceEmrToIon(it.unitPriceEmr, safeRate);
          return {
            ...it,
            unitPriceIon: syncedUnitIon,
            totalIon: roundIonPrice(syncedUnitIon * it.qty),
          };
        })
      );
    }
  };

  const startEditItem = (it: BillLineItem) => {
    setEditingItemId(it.id);
    setName(it.name);
    setQty(String(it.qty));
    setUnitPriceEmr(String(roundEmrPrice(it.unitPriceEmr)));
    setUnitPriceIon(
      it.unitPriceIon !== undefined
        ? String(roundIonPrice(it.unitPriceIon))
        : linkPrices
        ? String(convertPriceEmrToIon(it.unitPriceEmr, safeRate))
        : ''
    );
    setSubGroup(it.subGroup || '');
    if (!it.category) {
      setCategorySelect('');
      setCustomCategory('');
    } else if (categoryOptions.includes(it.category)) {
      setCategorySelect(it.category);
      setCustomCategory('');
    } else {
      setCategorySelect(CUSTOM_OPTION_VALUE);
      setCustomCategory(it.category);
    }
    if (!it.sizeOption) {
      setSizeSelect('');
      setCustomSize('');
    } else if (sizeOptions.includes(it.sizeOption)) {
      setSizeSelect(it.sizeOption);
      setCustomSize('');
    } else {
      setSizeSelect(CUSTOM_OPTION_VALUE);
      setCustomSize(it.sizeOption);
    }
  };

  const saveItem = () => {
    const cleanName = name.trim();
    const safeQty = Math.max(1, Math.round(Number(qty) || 1));
    const parsedEmr = unitPriceEmr.trim() !== '' ? Number(unitPriceEmr) : NaN;
    const parsedIon = unitPriceIon.trim() !== '' ? Number(unitPriceIon) : NaN;

    let finalEmr = Number.isFinite(parsedEmr) && parsedEmr >= 0 ? roundEmrPrice(parsedEmr) : NaN;
    let finalIon = Number.isFinite(parsedIon) && parsedIon >= 0 ? roundIonPrice(parsedIon) : undefined;

    if (!Number.isFinite(finalEmr) && finalIon !== undefined && finalIon > 0) {
      finalEmr = convertPriceIonToEmr(finalIon, safeRate);
    }
    if (!cleanName || !Number.isFinite(finalEmr) || finalEmr <= 0) return;

    if (linkPrices && finalIon === undefined) {
      finalIon = convertPriceEmrToIon(finalEmr, safeRate);
    }

    const updatedItem: BillLineItem = {
      id: editingItemId || `li_${Date.now()}_${Math.floor(Math.random() * 999)}`,
      name: cleanName.slice(0, 80),
      category: resolvedCategory ? resolvedCategory.slice(0, 40) : undefined,
      subGroup: subGroup.trim() ? subGroup.trim().slice(0, 40) : undefined,
      sizeOption: resolvedSize ? resolvedSize.slice(0, 40) : undefined,
      qty: safeQty,
      unitPriceEmr: finalEmr,
      unitPriceIon: finalIon,
      totalEmr: roundEmrPrice(finalEmr * safeQty),
      totalIon: finalIon !== undefined ? roundIonPrice(finalIon * safeQty) : undefined,
    };

    if (editingItemId) {
      onChange(items.map((it) => (it.id === editingItemId ? updatedItem : it)));
    } else {
      onChange([...items, updatedItem].slice(0, 80));
    }
    resetForm();
  };

  const resolveMenuEmr = (m: StoreMenuItem): number => {
    if (typeof m.priceEmr === 'number' && m.priceEmr > 0) {
      return roundEmrPrice(m.priceEmr);
    }
    if (typeof m.priceIon === 'number' && m.priceIon > 0) {
      return convertPriceIonToEmr(m.priceIon, safeRate);
    }
    return 0;
  };

  const addFromMenu = (m: StoreMenuItem) => {
    const unitEmr = resolveMenuEmr(m);
    if (unitEmr <= 0) return;

    const unitIon =
      typeof m.priceIon === 'number' && m.priceIon >= 0
        ? roundIonPrice(m.priceIon)
        : linkPrices || m.priceLinked
        ? convertPriceEmrToIon(unitEmr, safeRate)
        : undefined;

    const matchSize = (m.sizeOption || '').trim().toLowerCase();
    const existingIdx = items.findIndex(
      (i) =>
        i.name.toLowerCase() === m.name.toLowerCase() &&
        (i.sizeOption || '').trim().toLowerCase() === matchSize &&
        i.unitPriceEmr === unitEmr
    );
    if (existingIdx >= 0) {
      const next = items.map((it, idx) =>
        idx === existingIdx
          ? {
              ...it,
              qty: it.qty + 1,
              totalEmr: roundEmrPrice((it.qty + 1) * it.unitPriceEmr),
              totalIon:
                it.unitPriceIon !== undefined
                  ? roundIonPrice((it.qty + 1) * it.unitPriceIon)
                  : undefined,
            }
          : it
      );
      onChange(next);
      return;
    }

    onChange(
      [
        ...items,
        {
          id: `li_${m.id}_${Date.now()}`,
          name: m.name.slice(0, 80),
          category: m.category?.slice(0, 40),
          subGroup: m.subGroup?.slice(0, 40),
          sizeOption: m.sizeOption?.slice(0, 40),
          qty: 1,
          unitPriceEmr: unitEmr,
          unitPriceIon: unitIon,
          totalEmr: unitEmr,
          totalIon: unitIon,
        },
      ].slice(0, 80)
    );
  };

  const adjustQty = (id: string, delta: number) => {
    const next = items
      .map((it) => {
        if (it.id !== id) return it;
        const nextQty = it.qty + delta;
        if (nextQty <= 0) return null;
        return {
          ...it,
          qty: nextQty,
          totalEmr: roundEmrPrice(nextQty * it.unitPriceEmr),
          totalIon:
            it.unitPriceIon !== undefined
              ? roundIonPrice(nextQty * it.unitPriceIon)
              : undefined,
        };
      })
      .filter((x): x is BillLineItem => x !== null);
    onChange(next);
  };

  const removeItem = (id: string) => {
    if (editingItemId === id) resetForm();
    onChange(items.filter((it) => it.id !== id));
  };

  const subtotal = roundEmrPrice(items.reduce((s, it) => s + it.totalEmr, 0));
  const canSave =
    name.trim().length > 0 &&
    ((Number(unitPriceEmr) || 0) > 0 || (Number(unitPriceIon) || 0) > 0) &&
    (Boolean(editingItemId) || items.length < 80);

  const renderQuickAddItemButton = (m: StoreMenuItem) => {
    const unitEmr = resolveMenuEmr(m);
    const unitIon =
      typeof m.priceIon === 'number' && m.priceIon > 0
        ? roundIonPrice(m.priceIon)
        : m.priceLinked && unitEmr > 0
        ? convertPriceEmrToIon(unitEmr, safeRate)
        : undefined;
    return (
      <button
        key={m.id}
        type="button"
        onClick={() => addFromMenu(m)}
        disabled={unitEmr <= 0}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] bg-white hover:bg-emerald-50/70 border border-slate-200 hover:border-emerald-500 rounded-md cursor-pointer disabled:opacity-40 text-left"
      >
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Plus className="w-3 h-3 text-emerald-700 shrink-0" />
          <span className="font-medium text-slate-900 truncate">{m.name}</span>
          {m.sizeOption && (
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
              {m.sizeOption}
            </span>
          )}
        </div>
        <span className="font-mono font-semibold text-emerald-700 shrink-0 tabular-nums">
          {formatPriceValue(unitEmr)} EMR
          {unitIon !== undefined ? ` · ${formatPriceValue(unitIon)} ION` : ''}
        </span>
      </button>
    );
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
          <ShoppingBag className="w-3.5 h-3.5 text-emerald-700" />
          <span>{title}</span>
          {items.length > 0 && (
            <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
              {items.length} item{items.length === 1 ? '' : 's'}
            </span>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleLink}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded-md border cursor-pointer ${
              linkPrices
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
            }`}
            title={`When enabled, ION and EMR prices stay linked at 1 ION = ${formatPriceValue(safeRate)} EMR for every item`}
          >
            {linkPrices ? <Link2 className="w-3 h-3" /> : <Unlink className="w-3 h-3" />}
            <span>
              {linkPrices ? `Linked (1 ION = ${formatPriceValue(safeRate)} EMR)` : 'Prices unlinked'}
            </span>
          </button>
          {items.length > 0 && (
            <span className="text-xs font-mono font-bold text-slate-900 tabular-nums">
              Subtotal: {formatPriceValue(subtotal)} EMR
            </span>
          )}
        </div>
      </div>

      {/* Optional Store Menu picker when no fixed menuItems were supplied */}
      {shouldShowStorePicker && storesWithMenus.length > 0 && (
        <div className="flex items-center gap-2">
          <Store className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <select
            value={selectedStoreId}
            onChange={(e) => setSelectedStoreId(e.target.value)}
            aria-label="Pick from store menu"
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
          >
            <option value="">Pick from Store Menu (optional)...</option>
            {storesWithMenus.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name}
                {st.chainGroup ? ` (${st.chainGroup})` : ''} · {st.menuItems?.length || 0} item
                {(st.menuItems?.length || 0) === 1 ? '' : 's'}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Quick-add grouped into collapsible Category & Sub-group accordions */}
      {groupedMenu.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
            Quick Add from Store Menu
          </p>
          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
            {groupedMenu.map((catGroup) => {
              const isCatOpen = openCats[catGroup.category] !== false;
              return (
                <div
                  key={catGroup.category}
                  className="rounded-lg border border-slate-200 bg-white overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setOpenCats((prev) => ({
                        ...prev,
                        [catGroup.category]: !isCatOpen,
                      }))
                    }
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-100/80 hover:bg-slate-100 text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-900">
                      {isCatOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-600" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                      )}
                      <span>{catGroup.category}</span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {catGroup.count}
                    </span>
                  </button>

                  {isCatOpen && (
                    <div className="p-2 space-y-2 bg-slate-50/40">
                      {catGroup.subGroups.map((sub) => {
                        if (!sub.subGroup) {
                          return (
                            <div key={sub.key} className="space-y-1">
                              {sub.items.map(renderQuickAddItemButton)}
                            </div>
                          );
                        }
                        const isSubOpen = openSubs[sub.key] !== false;
                        return (
                          <div
                            key={sub.key}
                            className="rounded-md border border-slate-200 bg-white overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setOpenSubs((prev) => ({
                                  ...prev,
                                  [sub.key]: !isSubOpen,
                                }))
                              }
                              className="w-full flex items-center justify-between gap-2 px-2 py-1 bg-slate-50 hover:bg-slate-100 text-left cursor-pointer"
                            >
                              <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
                                {isSubOpen ? (
                                  <ChevronDown className="w-3 h-3 text-slate-500" />
                                ) : (
                                  <ChevronRight className="w-3 h-3 text-slate-500" />
                                )}
                                <span>{sub.subGroup}</span>
                              </span>
                              <span className="font-mono text-[10px] text-slate-400">
                                {sub.items.length}
                              </span>
                            </button>
                            {isSubOpen && (
                              <div className="p-1.5 space-y-1">
                                {sub.items.map(renderQuickAddItemButton)}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Manual line item entry / edit form */}
      <div
        className={`space-y-2 rounded-lg ${
          editingItemId ? 'p-2.5 bg-amber-50/70 border border-amber-300' : ''
        }`}
      >
        {editingItemId && (
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-900">
            <span className="inline-flex items-center gap-1">
              <Pencil className="w-3 h-3" />
              Editing item: {name || 'Item'}
            </span>
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-white border border-amber-300 rounded hover:bg-amber-100 cursor-pointer"
            >
              <X className="w-3 h-3" />
              Cancel
            </button>
          </div>
        )}

        <div className={`grid gap-2 ${compact ? 'grid-cols-12' : 'grid-cols-1 sm:grid-cols-12'}`}>
          <input
            type="text"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Item name (e.g. Emerald Latte, Oak Log)"
            className={`${compact ? 'col-span-5' : 'sm:col-span-4'} px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700`}
          />
          <input
            type="number"
            min="1"
            step="1"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="Qty"
            className={`${compact ? 'col-span-2' : 'sm:col-span-1'} px-2 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700`}
          />
          <input
            type="number"
            min="0"
            step="any"
            value={unitPriceEmr}
            onChange={(e) => handleEmrChange(e.target.value)}
            placeholder="EMR (e.g. 0.5)"
            className={`${compact ? 'col-span-2' : 'sm:col-span-2'} px-2 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700`}
          />
          <input
            type="number"
            min="0"
            step="any"
            value={unitPriceIon}
            onChange={(e) => handleIonChange(e.target.value)}
            placeholder="ION (e.g. 0.05)"
            className={`${compact ? 'col-span-3' : 'sm:col-span-2'} px-2 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700`}
          />
          <button
            type="button"
            onClick={saveItem}
            disabled={!canSave}
            className={`${compact ? 'col-span-12' : 'sm:col-span-3'} px-2.5 py-2 text-xs font-semibold text-white ${
              editingItemId
                ? 'bg-emerald-700 hover:bg-emerald-800'
                : 'bg-slate-900 hover:bg-slate-800'
            } disabled:opacity-40 rounded-lg inline-flex items-center justify-center gap-1 cursor-pointer`}
          >
            {editingItemId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{editingItemId ? 'Save Item' : 'Add'}</span>
          </button>
        </div>

        <div className="grid gap-2 grid-cols-1 sm:grid-cols-3">
          <div className="space-y-1">
            <select
              value={categorySelect}
              onChange={(e) => setCategorySelect(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
              aria-label="Category"
            >
              <option value="">Category (optional)</option>
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value={CUSTOM_OPTION_VALUE}>+ Custom category…</option>
            </select>
            {categorySelect === CUSTOM_OPTION_VALUE && (
              <input
                type="text"
                maxLength={40}
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="Type custom category"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
              />
            )}
          </div>

          <div>
            <input
              type="text"
              maxLength={40}
              list="bill-item-subgroup-options"
              value={subGroup}
              onChange={(e) => setSubGroup(e.target.value)}
              placeholder="Sub-group (e.g. Hot Drinks, Ores)"
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
            />
            {subGroupOptions.length > 0 && (
              <datalist id="bill-item-subgroup-options">
                {subGroupOptions.map((sg) => (
                  <option key={sg} value={sg} />
                ))}
              </datalist>
            )}
          </div>

          <div className="space-y-1">
            <select
              value={sizeSelect}
              onChange={(e) => setSizeSelect(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
              aria-label="Size option"
            >
              <option value="">Size / Unit (optional)</option>
              {sizeOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
              <option value={CUSTOM_OPTION_VALUE}>+ Custom size…</option>
            </select>
            {sizeSelect === CUSTOM_OPTION_VALUE && (
              <input
                type="text"
                maxLength={40}
                value={customSize}
                onChange={(e) => setCustomSize(e.target.value)}
                placeholder="e.g. 150ml, 2 blocks, 5g"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
              />
            )}
          </div>
        </div>
      </div>

      {/* Added items table */}
      {items.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-52 overflow-y-auto">
          {items.map((it) => (
            <div
              key={it.id}
              className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                editingItemId === it.id ? 'bg-amber-50/70' : ''
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="font-medium text-slate-900 truncate">{it.name}</p>
                  {it.sizeOption && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                      {it.sizeOption}
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-mono text-slate-500">
                  {formatPriceValue(it.unitPriceEmr)} EMR
                  {it.unitPriceIon !== undefined ? ` / ${formatPriceValue(it.unitPriceIon)} ION` : ''} each
                  {it.category || it.subGroup
                    ? ` · ${[it.category, it.subGroup].filter(Boolean).join(' › ')}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => adjustQty(it.id, -1)}
                  className="p-1 rounded border border-slate-200 hover:bg-slate-100 cursor-pointer"
                  aria-label="Decrease quantity"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="w-6 text-center font-mono font-semibold">{it.qty}</span>
                <button
                  type="button"
                  onClick={() => adjustQty(it.id, 1)}
                  className="p-1 rounded border border-slate-200 hover:bg-slate-100 cursor-pointer"
                  aria-label="Increase quantity"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              <span className="font-mono font-bold text-slate-900 tabular-nums w-20 text-right shrink-0">
                {formatPriceValue(it.totalEmr)}
              </span>
              <button
                type="button"
                onClick={() => startEditItem(it)}
                className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 rounded cursor-pointer shrink-0"
                aria-label={`Edit ${it.name}`}
                title="Edit item"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => removeItem(it.id)}
                className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer shrink-0"
                aria-label={`Remove ${it.name}`}
                title="Remove item"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface CollapsibleBillItemsEditorProps extends BillItemsEditorProps {
  toggleLabel?: string;
  defaultOpen?: boolean;
  darkSurface?: boolean;
}

export function CollapsibleBillItemsEditor({
  toggleLabel = 'Billing Items',
  defaultOpen = false,
  darkSurface = false,
  items,
  ...rest
}: CollapsibleBillItemsEditorProps) {
  const [open, setOpen] = useState(defaultOpen || items.length > 0);
  const subtotalEmr = roundEmrPrice(items.reduce((s, it) => s + it.totalEmr, 0));

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-semibold rounded-xl border cursor-pointer transition-colors ${
          darkSurface
            ? 'bg-slate-900 border-slate-600 text-slate-100 hover:bg-slate-800'
            : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          )}
          <ShoppingBag className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span className="truncate">{toggleLabel}</span>
          {items.length > 0 && (
            <span
              className={`font-mono text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                darkSurface
                  ? 'bg-emerald-900/70 text-emerald-200'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {items.length}
            </span>
          )}
        </span>
        <span
          className={`font-mono text-[11px] shrink-0 tabular-nums ${
            darkSurface ? 'text-emerald-300' : 'text-emerald-700'
          }`}
        >
          {items.length > 0
            ? `${formatPriceValue(subtotalEmr)} EMR`
            : open
            ? 'Hide'
            : '+ Add items'}
        </span>
      </button>

      {open && (
        <div className={darkSurface ? 'text-slate-900' : ''}>
          <BillItemsEditor items={items} compact {...rest} />
        </div>
      )}
    </div>
  );
}

