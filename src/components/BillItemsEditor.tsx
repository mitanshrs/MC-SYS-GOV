import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { BillLineItem, StoreMenuItem } from '../types/civic';
import { ionToEmr } from '../lib/currency';
import {
  CUSTOM_OPTION_VALUE,
  collectMenuCategoryOptions,
  collectMenuSizeOptions,
  collectMenuSubGroupOptions,
  groupMenuItemsByCategoryAndSubGroup,
} from '../lib/menuCategories';

interface BillItemsEditorProps {
  items: BillLineItem[];
  onChange: (next: BillLineItem[]) => void;
  menuItems?: StoreMenuItem[];
  emrPerIon?: number;
  title?: string;
  compact?: boolean;
}

export function BillItemsEditor({
  items,
  onChange,
  menuItems = [],
  emrPerIon = 1,
  title = 'Bill Line Items',
  compact = false,
}: BillItemsEditorProps) {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [categorySelect, setCategorySelect] = useState('');
  const [customCategory, setCustomCategory] = useState('');
  const [subGroup, setSubGroup] = useState('');
  const [sizeSelect, setSizeSelect] = useState('');
  const [customSize, setCustomSize] = useState('');
  const [openCats, setOpenCats] = useState<Record<string, boolean>>({});
  const [openSubs, setOpenSubs] = useState<Record<string, boolean>>({});

  const availableMenu = useMemo(
    () => menuItems.filter((m) => m.available !== false),
    [menuItems]
  );

  const groupedMenu = useMemo(
    () => groupMenuItemsByCategoryAndSubGroup(availableMenu),
    [availableMenu]
  );

  const categoryOptions = useMemo(
    () => collectMenuCategoryOptions(menuItems),
    [menuItems]
  );

  const resolvedCategory =
    categorySelect === CUSTOM_OPTION_VALUE ? customCategory.trim() : categorySelect.trim();

  const subGroupOptions = useMemo(
    () => collectMenuSubGroupOptions(menuItems, resolvedCategory || undefined),
    [menuItems, resolvedCategory]
  );

  const sizeOptions = useMemo(
    () => collectMenuSizeOptions(menuItems),
    [menuItems]
  );

  const resolvedSize =
    sizeSelect === CUSTOM_OPTION_VALUE ? customSize.trim() : sizeSelect.trim();

  const addItem = () => {
    const cleanName = name.trim();
    const safeQty = Math.max(1, Math.round(Number(qty) || 1));
    const safePrice = Math.max(0, Number(unitPrice) || 0);
    if (!cleanName || safePrice <= 0) return;

    const newItem: BillLineItem = {
      id: `li_${Date.now()}_${Math.floor(Math.random() * 999)}`,
      name: cleanName.slice(0, 80),
      category: resolvedCategory ? resolvedCategory.slice(0, 40) : undefined,
      subGroup: subGroup.trim() ? subGroup.trim().slice(0, 40) : undefined,
      sizeOption: resolvedSize ? resolvedSize.slice(0, 40) : undefined,
      qty: safeQty,
      unitPriceEmr: Number(safePrice.toFixed(2)),
      totalEmr: Number((safePrice * safeQty).toFixed(2)),
    };
    onChange([...items, newItem].slice(0, 80));
    setName('');
    setQty('1');
    setUnitPrice('');
    setSubGroup('');
    if (categorySelect === CUSTOM_OPTION_VALUE) setCustomCategory('');
    if (sizeSelect === CUSTOM_OPTION_VALUE) setCustomSize('');
  };

  const addFromMenu = (m: StoreMenuItem) => {
    const unitEmr =
      typeof m.priceEmr === 'number' && m.priceEmr > 0
        ? m.priceEmr
        : typeof m.priceIon === 'number' && m.priceIon > 0
        ? ionToEmr(m.priceIon, emrPerIon)
        : 0;
    if (unitEmr <= 0) return;

    const matchSize = (m.sizeOption || '').trim().toLowerCase();
    const existingIdx = items.findIndex(
      (i) =>
        i.name.toLowerCase() === m.name.toLowerCase() &&
        (i.sizeOption || '').trim().toLowerCase() === matchSize &&
        i.unitPriceEmr === Number(unitEmr.toFixed(2))
    );
    if (existingIdx >= 0) {
      const next = items.map((it, idx) =>
        idx === existingIdx
          ? {
              ...it,
              qty: it.qty + 1,
              totalEmr: Number(((it.qty + 1) * it.unitPriceEmr).toFixed(2)),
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
          unitPriceEmr: Number(unitEmr.toFixed(2)),
          unitPriceIon: m.priceIon,
          totalEmr: Number(unitEmr.toFixed(2)),
          totalIon: m.priceIon,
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
          totalEmr: Number((nextQty * it.unitPriceEmr).toFixed(2)),
          totalIon:
            it.unitPriceIon !== undefined
              ? Number((nextQty * it.unitPriceIon).toFixed(1))
              : undefined,
        };
      })
      .filter((x): x is BillLineItem => x !== null);
    onChange(next);
  };

  const removeItem = (id: string) => {
    onChange(items.filter((it) => it.id !== id));
  };

  const subtotal = items.reduce((s, it) => s + it.totalEmr, 0);

  const renderQuickAddItemButton = (m: StoreMenuItem) => {
    const unitEmr =
      typeof m.priceEmr === 'number' && m.priceEmr > 0
        ? m.priceEmr
        : typeof m.priceIon === 'number' && m.priceIon > 0
        ? ionToEmr(m.priceIon, emrPerIon)
        : 0;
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
          {unitEmr.toLocaleString()} EMR
        </span>
      </button>
    );
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
          <ShoppingBag className="w-3.5 h-3.5 text-emerald-700" />
          <span>{title}</span>
          {items.length > 0 && (
            <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
              {items.length} item{items.length === 1 ? '' : 's'}
            </span>
          )}
        </p>
        {items.length > 0 && (
          <span className="text-xs font-mono font-bold text-slate-900 tabular-nums">
            Subtotal: {subtotal.toLocaleString()} EMR
          </span>
        )}
      </div>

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

      {/* Manual line item entry with Category dropdown, Sub-group, and Size options */}
      <div className="space-y-2">
        <div className={`grid gap-2 ${compact ? 'grid-cols-12' : 'grid-cols-1 sm:grid-cols-12'}`}>
          <input
            type="text"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Item name (e.g. Emerald Latte, Oak Log)"
            className={`${compact ? 'col-span-5' : 'sm:col-span-5'} px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700`}
          />
          <input
            type="number"
            min="1"
            step="1"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="Qty"
            className={`${compact ? 'col-span-2' : 'sm:col-span-2'} px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700`}
          />
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={unitPrice}
            onChange={(e) => setUnitPrice(e.target.value)}
            placeholder="Unit EMR"
            className={`${compact ? 'col-span-3' : 'sm:col-span-3'} px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700`}
          />
          <button
            type="button"
            onClick={addItem}
            disabled={!name.trim() || (Number(unitPrice) || 0) <= 0 || items.length >= 80}
            className={`${compact ? 'col-span-2' : 'sm:col-span-2'} px-2.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg inline-flex items-center justify-center gap-1 cursor-pointer`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </div>

        <div className={`grid gap-2 ${compact ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-3'}`}>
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
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-48 overflow-y-auto">
          {items.map((it) => (
            <div
              key={it.id}
              className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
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
                  {it.unitPriceEmr.toLocaleString()} EMR each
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
                {it.totalEmr.toLocaleString()}
              </span>
              <button
                type="button"
                onClick={() => removeItem(it.id)}
                className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer shrink-0"
                aria-label={`Remove ${it.name}`}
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
