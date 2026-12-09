import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import InventoryItemModal from './InventoryItemModal';
import { generateCategoryCode, isItemTracked } from '../utils/cafe';
import { formatCurrencyAmount } from '../utils/currency';
import { hasAnyPermission, isOwnerUser } from '../utils/permissions';

const emptyItem = {
  id: null,
  name: '',
  categoryId: null,
  price: '',
  cost_price: '',
  stock: '',
  minStock: '',
  trackStock: true,
  isActive: true,
};

const normalizeItem = (item) => ({
  id: item.id || null,
  name: item.name || '',
  categoryId: item.categoryId || null,
  category: item.category || '',
  price: Number(item.price ?? 0),
  cost_price: Number(item.cost_price ?? 0),
  stock: Number(item.stock ?? 0),
  minStock: Number(item.minStock ?? 0),
  trackStock: item.trackStock !== false,
  isActive: item.isActive !== false,
});

const isLowStock = (item) =>
  isItemTracked(item) && item.isActive !== false && item.stock <= item.minStock;

const StatusBadge = ({ item, t }) => (
  <span
    className={`inline-flex px-2 py-1 rounded-md text-[10px] font-black whitespace-nowrap ${
      item.isActive === false
        ? 'bg-gray-500/10 text-gray-500'
        : isLowStock(item)
          ? 'bg-red-500/10 text-red-500'
          : 'bg-emerald-500/10 text-emerald-600'
    }`}
  >
    {item.isActive === false ? t('inactive') : isLowStock(item) ? t('low_stock') : t('active')}
  </span>
);

const TypeBadge = ({ item, t }) => (
  <span
    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold whitespace-nowrap ${
      isItemTracked(item)
        ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
        : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
    }`}
  >
    <i className={`fas ${isItemTracked(item) ? 'fa-box' : 'fa-mug-hot'} text-[9px]`} />
    {isItemTracked(item) ? t('type_tracked') : t('type_made_to_order')}
  </span>
);

const StockValue = ({ item, t }) =>
  isItemTracked(item) ? (
    <span className={`font-mono font-bold ${isLowStock(item) ? 'text-red-500' : 'dark:text-gray-200 text-gray-700'}`}>
      {item.stock}
      {item.minStock > 0 && (
        <span className="text-[10px] font-normal text-gray-400 ms-1">
          ({t('min_short')} {item.minStock})
        </span>
      )}
    </span>
  ) : (
    <span className="text-gray-400">—</span>
  );

const IconButton = ({ icon, label, onClick, tone }) => (
  <button
    type="button"
    onClick={onClick}
    title={label}
    aria-label={label}
    className={`w-9 h-9 rounded-lg dark:bg-gray-900 bg-gray-100 text-gray-500 transition ${tone}`}
  >
    <i className={`fas ${icon} text-xs`} />
  </button>
);

const InventoryManager = ({ embedded = false }) => {
  const {
    cafeItems,
    inventoryCategories,
    baseCurrency,
    currentUser,
    permissions,
    createInventoryCategory,
    deleteInventoryCategory,
    deleteInventoryItem,
    saveInventoryItem,
    t,
  } = useApp();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [editing, setEditing] = useState(null);
  const [savedName, setSavedName] = useState('');

  const canManageInventory = hasAnyPermission(permissions, ['can_manage_inventory', 'can_update_stock']);
  const canEditCatalog = isOwnerUser(currentUser);

  useEffect(() => {
    if (!savedName) return undefined;
    const timer = window.setTimeout(() => setSavedName(''), 3000);
    return () => window.clearTimeout(timer);
  }, [savedName]);

  const items = useMemo(() => cafeItems.map(normalizeItem), [cafeItems]);

  const defaultCategoryId = useMemo(() => {
    const cafe = inventoryCategories.find((c) => c.code === 'CAFE');
    return cafe?.id || inventoryCategories[0]?.id || null;
  }, [inventoryCategories]);

  const categoryNameById = useMemo(
    () => Object.fromEntries(inventoryCategories.map((cat) => [cat.id, cat.name])),
    [inventoryCategories],
  );

  const activeItems = items.filter((item) => item.isActive !== false);
  const trackedActiveItems = activeItems.filter(isItemTracked);
  const lowStockItems = trackedActiveItems.filter(isLowStock);
  const inventoryValue = trackedActiveItems.reduce(
    (total, item) => total + item.stock * item.cost_price,
    0,
  );

  const term = query.trim().toLowerCase();
  const filteredItems = items.filter((item) => {
    const active = item.isActive !== false;
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'low' && isLowStock(item)) ||
      (statusFilter === 'made_to_order' && active && !isItemTracked(item)) ||
      (statusFilter === 'inactive' && !active) ||
      (statusFilter === 'active' && active);
    const matchesCategory =
      categoryFilter === 'all' || String(item.categoryId || '') === String(categoryFilter);
    return (!term || item.name.toLowerCase().includes(term)) && matchesStatus && matchesCategory;
  });

  const openNew = () =>
    setEditing({
      ...emptyItem,
      categoryId: categoryFilter !== 'all' ? Number(categoryFilter) : defaultCategoryId,
    });

  const openEdit = (item) =>
    setEditing({ ...item, categoryId: item.categoryId || defaultCategoryId });

  const handleAddCategory = async (nameOverride = null, codeOverride = null) => {
    const name = String(nameOverride ?? newCategoryName).trim();
    if (!name) return;
    const code =
      codeOverride ||
      generateCategoryCode(
        name,
        inventoryCategories.map((c) => c.code)
      );
    const created = await createInventoryCategory({ name, code });
    if (created) {
      setNewCategoryName('');
      setShowAddCategory(false);
      setCategoryFilter(String(created.id));
    }
  };

  const toggleActive = (item) => saveInventoryItem({ ...item, isActive: item.isActive === false }, item);

  const actions = (item) => (
    <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
      <IconButton
        icon="fa-pen"
        label={canEditCatalog ? t('edit_product') : t('update_stock')}
        onClick={() => openEdit(item)}
        tone="hover:text-amber-500"
      />
      {canEditCatalog && (
        <>
          <IconButton
            icon={item.isActive === false ? 'fa-play' : 'fa-pause'}
            label={item.isActive === false ? t('activate_item') : t('deactivate_item')}
            onClick={() => toggleActive(item)}
            tone="hover:text-emerald-500"
          />
          <IconButton
            icon="fa-trash"
            label={t('delete_item')}
            onClick={() => deleteInventoryItem(item)}
            tone="hover:text-red-500"
          />
        </>
      )}
    </div>
  );

  if (!canManageInventory) {
    return (
      <div className="rounded-xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-800 p-6 text-center">
        <i className="fas fa-lock text-3xl text-gray-400 mb-3" />
        <p className="font-bold dark:text-white text-gray-800">
          Inventory access is not enabled for this account.
        </p>
      </div>
    );
  }

  const categoryPresets = [
    { label: t('preset_cat_hot'), code: 'HOT_DRINKS' },
    { label: t('preset_cat_cold'), code: 'COLD_DRINKS' },
    { label: t('preset_cat_food'), code: 'FOOD_SNACKS' },
    { label: t('preset_cat_shisha'), code: 'SHISHA' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            className={`${embedded ? 'text-lg sm:text-xl' : 'text-xl sm:text-2xl'} font-black dark:text-white text-gray-800 flex items-center gap-2`}
          >
            <i className="fas fa-boxes-stacked text-amber-500" />
            {t('nav_inventory')}
          </h2>
          <p className="text-sm dark:text-gray-500 text-gray-400 mt-1">{t('inventory_subtitle')}</p>
        </div>
        {canEditCatalog && (
          <button
            type="button"
            onClick={openNew}
            className="w-full sm:w-auto px-5 py-3 rounded-xl bg-amber-500 text-white font-black text-sm hover:bg-amber-600 transition shadow-sm"
          >
            <i className="fas fa-plus me-2" />
            {t('add_product')}
          </button>
        )}
      </div>

      {/* Menu Categories Bar */}
      <div className="rounded-xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-800 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-black uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
            <i className="fas fa-layer-group text-amber-500" />
            {t('menu_categories')}
          </span>
          {canEditCatalog && (
            <button
              type="button"
              onClick={() => setShowAddCategory((prev) => !prev)}
              className="text-xs font-bold px-2.5 py-1 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500 hover:text-white transition"
            >
              <i className={`fas ${showAddCategory ? 'fa-times' : 'fa-plus'} me-1`} />
              {showAddCategory ? t('cancel') : t('add_category')}
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              categoryFilter === 'all'
                ? 'bg-amber-500 text-white shadow-sm'
                : 'dark:bg-gray-900 bg-gray-100 text-gray-600 dark:text-gray-300 hover:text-amber-500'
            }`}
          >
            {t('all_categories')} ({items.length})
          </button>
          {inventoryCategories.map((cat) => {
            const count = items.filter((it) => it.categoryId === cat.id).length;
            const active = String(categoryFilter) === String(cat.id);
            return (
              <div key={cat.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setCategoryFilter(String(cat.id))}
                  className={`px-3 py-1.5 text-xs font-bold transition ${
                    canEditCatalog && count === 0 ? 'rounded-s-lg' : 'rounded-lg'
                  } ${
                    active
                      ? 'bg-amber-500 text-white shadow-sm'
                      : 'dark:bg-gray-900 bg-gray-100 text-gray-600 dark:text-gray-300 hover:text-amber-500'
                  }`}
                >
                  {cat.name} ({count})
                </button>
                {canEditCatalog && count === 0 && (
                  <button
                    type="button"
                    onClick={() => deleteInventoryCategory(cat)}
                    title={t('delete_category')}
                    className={`px-2 py-1.5 rounded-e-lg text-xs transition ${
                      active
                        ? 'bg-amber-600 text-white hover:bg-red-600'
                        : 'dark:bg-gray-900 bg-gray-100 text-gray-400 hover:text-red-500'
                    }`}
                  >
                    <i className="fas fa-times text-[10px]" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {showAddCategory && canEditCatalog && (
          <div className="pt-2 border-t dark:border-gray-700 border-gray-200 space-y-2">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCategory();
                  }
                }}
                placeholder={t('category_name_placeholder')}
                className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white"
              />
              <button
                type="button"
                onClick={() => handleAddCategory()}
                disabled={!newCategoryName.trim()}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-40"
              >
                <i className="fas fa-check me-1" />
                {t('add')}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {categoryPresets
                .filter((p) => !inventoryCategories.some((c) => c.code === p.code))
                .map((preset) => (
                  <button
                    key={preset.code}
                    type="button"
                    onClick={() => handleAddCategory(preset.label, preset.code)}
                    className="px-2.5 py-1 rounded-md border border-dashed dark:border-gray-600 border-gray-300 text-[11px] font-bold text-gray-500 dark:text-gray-300 hover:border-amber-500 hover:text-amber-500 transition"
                  >
                    + {preset.label}
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-800 p-4">
          <p className="text-[11px] uppercase font-bold text-gray-400">{t('active')}</p>
          <p className="text-2xl font-black dark:text-white text-gray-800">{activeItems.length}</p>
        </div>
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
          <p className="text-[11px] uppercase font-bold text-red-500">{t('low_stock')}</p>
          <p className="text-2xl font-black text-red-500">{lowStockItems.length}</p>
        </div>
        <div className="rounded-xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-800 p-4">
          <p className="text-[11px] uppercase font-bold text-gray-400">{t('stock')}</p>
          <p className="text-2xl font-black dark:text-white text-gray-800">
            {trackedActiveItems.reduce((sum, item) => sum + Number(item.stock || 0), 0)}
          </p>
        </div>
        <div className="rounded-xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-800 p-4">
          <p className="text-[11px] uppercase font-bold text-gray-400">{t('inventory_value')}</p>
          <p className="text-2xl font-black dark:text-white text-gray-800">
            {formatCurrencyAmount(inventoryValue, baseCurrency)}
          </p>
        </div>
      </div>

      {savedName && (
        <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm font-bold text-emerald-600 dark:text-emerald-400">
          <i className="fas fa-circle-check me-2" />
          {t('item_saved').replace('{item}', savedName)}
        </p>
      )}

      <div className="rounded-xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-800 overflow-hidden">
        <div className="p-4 border-b dark:border-gray-700 border-gray-200 flex flex-wrap gap-3 items-center">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('inventory_search_placeholder')}
            aria-label={t('inventory_search_placeholder')}
            className="flex-1 min-w-[180px] px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white"
          />
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            aria-label={t('inventory_status')}
            className="px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white"
          >
            <option value="all">{t('inventory_all')}</option>
            <option value="active">{t('active')}</option>
            <option value="made_to_order">{t('made_to_order')}</option>
            <option value="low">{t('low_stock')}</option>
            <option value="inactive">{t('inactive')}</option>
          </select>
        </div>

        {filteredItems.length === 0 ? (
          <div className="px-4 py-10 text-center text-gray-400 space-y-3">
            <p>{items.length === 0 ? t('inventory_empty') : t('no_inventory_matches')}</p>
            {items.length === 0 && canEditCatalog && (
              <button type="button" onClick={openNew} className="px-4 py-2 rounded-xl bg-amber-500 text-white text-sm font-bold">
                <i className="fas fa-plus me-2" />
                {t('add_product')}
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Phones and small tablets: cards */}
            <ul className="lg:hidden grid grid-cols-1 sm:grid-cols-2 gap-3 p-3">
              {filteredItems.map((item) => (
                <li
                  key={item.id}
                  className={`rounded-xl border dark:border-gray-700 border-gray-200 p-3 space-y-3 ${item.isActive === false ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-black dark:text-white text-gray-800 truncate">{item.name}</p>
                      <p className="text-xs text-gray-400">{categoryNameById[item.categoryId] || item.category || '—'}</p>
                    </div>
                    <StatusBadge item={item} t={t} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <TypeBadge item={item} t={t} />
                    <span className="font-mono font-black text-amber-600" dir="ltr">
                      {formatCurrencyAmount(item.price, baseCurrency)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-gray-400">
                      {t('stock')}: <StockValue item={item} t={t} />
                    </span>
                    {actions(item)}
                  </div>
                </li>
              ))}
            </ul>

            {/* Large screens: table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-[11px] uppercase text-gray-400 bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th className="text-start px-4 py-3">{t('item_name')}</th>
                    <th className="text-start px-4 py-3">{t('category')}</th>
                    <th className="text-start px-4 py-3">{t('item_type')}</th>
                    <th className="text-end px-4 py-3">{t('sale_price')}</th>
                    <th className="text-end px-4 py-3">{t('cost_price')}</th>
                    <th className="text-end px-4 py-3">{t('stock')}</th>
                    <th className="text-center px-4 py-3">{t('inventory_status')}</th>
                    <th className="text-end px-4 py-3">{t('actions_label')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y dark:divide-gray-700 divide-gray-100">
                  {filteredItems.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => openEdit(item)}
                      className={`cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/40 ${item.isActive === false ? 'opacity-60' : ''}`}
                    >
                      <td className="px-4 py-3 font-bold dark:text-white text-gray-800">{item.name}</td>
                      <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">
                        {categoryNameById[item.categoryId] || item.category || '—'}
                      </td>
                      <td className="px-4 py-3"><TypeBadge item={item} t={t} /></td>
                      <td className="px-4 py-3 text-end font-mono font-bold text-amber-600 whitespace-nowrap">
                        <span dir="ltr">{formatCurrencyAmount(item.price, baseCurrency)}</span>
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-gray-400 whitespace-nowrap">
                        {isItemTracked(item) ? <span dir="ltr">{formatCurrencyAmount(item.cost_price, baseCurrency)}</span> : '—'}
                      </td>
                      <td className="px-4 py-3 text-end whitespace-nowrap"><StockValue item={item} t={t} /></td>
                      <td className="px-4 py-3 text-center"><StatusBadge item={item} t={t} /></td>
                      <td className="px-4 py-3">{actions(item)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {editing && (
        <InventoryItemModal
          item={editing}
          canEditCatalog={canEditCatalog}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            setEditing(null);
            setSavedName(name);
          }}
        />
      )}
    </div>
  );
};

export default InventoryManager;
