import { StoreMenuItem } from '../types/civic';

export const DEFAULT_MENU_CATEGORIES = [
  'Drinks',
  'Food',
  'Bakery',
  'Blocks',
  'Materials',
  'Tools & Gear',
  'Armor',
  'Potions',
  'Redstone & Tech',
  'Clothing',
  'Services',
  'Other',
];

export const DEFAULT_SIZE_OPTIONS = [
  '100ml',
  '200ml',
  '250ml',
  '330ml',
  '500ml',
  '750ml',
  '1L',
  '1g',
  '10g',
  '50g',
  '100g',
  '250g',
  '500g',
  '1kg',
  '1 pc',
  '1 block',
  '16 blocks',
  '1 stack (64)',
  '1 shulker',
  'Small',
  'Medium',
  'Large',
  'XL',
];

export const CUSTOM_OPTION_VALUE = '__custom__';

export interface GroupedMenuSubGroup {
  subGroup: string;
  key: string;
  items: StoreMenuItem[];
}

export interface GroupedMenuCategory {
  category: string;
  count: number;
  subGroups: GroupedMenuSubGroup[];
}

/**
 * Groups menu items by Category -> Sub-Group so both the store menu and
 * bill quick-add UI can render collapsible accordions with chevron arrows.
 */
export function groupMenuItemsByCategoryAndSubGroup(
  items: StoreMenuItem[]
): GroupedMenuCategory[] {
  const catMap = new Map<string, Map<string, StoreMenuItem[]>>();

  for (const item of items) {
    const cat = item.category?.trim() || 'General';
    const sub = item.subGroup?.trim() || '';
    if (!catMap.has(cat)) {
      catMap.set(cat, new Map());
    }
    const subMap = catMap.get(cat)!;
    if (!subMap.has(sub)) {
      subMap.set(sub, []);
    }
    subMap.get(sub)!.push(item);
  }

  const result: GroupedMenuCategory[] = [];
  const sortedCats = Array.from(catMap.keys()).sort((a, b) => {
    if (a === 'General') return 1;
    if (b === 'General') return -1;
    return a.localeCompare(b);
  });

  for (const category of sortedCats) {
    const subMap = catMap.get(category)!;
    const sortedSubs = Array.from(subMap.keys()).sort((a, b) => {
      if (a === '' && b !== '') return -1;
      if (b === '' && a !== '') return 1;
      return a.localeCompare(b);
    });
    const subGroups: GroupedMenuSubGroup[] = sortedSubs.map((subGroup) => ({
      subGroup,
      key: `${category}::${subGroup || '__direct__'}`,
      items: subMap.get(subGroup)!,
    }));
    const count = subGroups.reduce((sum, g) => sum + g.items.length, 0);
    result.push({ category, count, subGroups });
  }

  return result;
}

export function collectMenuCategoryOptions(items: StoreMenuItem[]): string[] {
  const seen = new Set<string>(DEFAULT_MENU_CATEGORIES);
  for (const item of items) {
    const c = item.category?.trim();
    if (c) seen.add(c);
  }
  return Array.from(seen);
}

export function collectMenuSubGroupOptions(
  items: StoreMenuItem[],
  category?: string
): string[] {
  const seen = new Set<string>();
  const targetCat = category?.trim().toLowerCase();
  for (const item of items) {
    const sg = item.subGroup?.trim();
    if (!sg) continue;
    if (targetCat && (item.category?.trim().toLowerCase() || '') !== targetCat) continue;
    seen.add(sg);
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

export function collectMenuSizeOptions(items: StoreMenuItem[]): string[] {
  const seen = new Set<string>(DEFAULT_SIZE_OPTIONS);
  for (const item of items) {
    const s = item.sizeOption?.trim();
    if (s) seen.add(s);
  }
  return Array.from(seen);
}
