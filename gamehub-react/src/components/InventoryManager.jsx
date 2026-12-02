import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { generateCategoryCode, isItemTracked } from '../utils/cafe';
import { formatCurrencyAmount, getCurrencyOptions } from '../utils/currency';
import { hasAnyPermission, isOwnerUser } from '../utils/permissions';

const emptyItem = {
  id: null,
  name: '',
  categoryId: null,
  price: 0,
  price_currency: 'USD',
  cost_price: 0,
  cost_currency: 'USD',
  stock: 0,
  minStock: 0,
  trackStock: true,
  isActive: true,
};

const normalizeDraftItem = (item) => ({
  id: item.id || null,
  name: item.name || '',
  categoryId: item.categoryId || null,
  category: item.category || '',
  price: Number(item.original_price_amount ?? item.price ?? 0),
  price_currency: item.original_price_currency || 'USD',
  cost_price: Number(item.original_cost_amount ?? item.cost_price ?? 0),
  cost_currency: item.original_cost_currency || 'USD',
  stock: Number(item.stock ?? 0),
  minStock: Number(item.minStock ?? 0),
  trackStock: item.trackStock !== false,
  isActive: item.isActive !== false,
});

const InventoryManager = ({ embedded = false }) => {
  const {
    cafeItems,
    inventoryCategories,
    currencySettings,
    currentUser,
    permissions,
    createInventoryCategory,
    deleteInventoryCategory,
    deleteInventoryItem,
    saveInventoryItems,
    showAlert,
    t,
  } = useApp();
  const [items, setItems] = useState([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [saving, setSaving] = useState(false);

  const canManageInventory = hasAnyPermission(permissions, ['can_manage_inventory', 'can_update_stock']);
  const canEditCatalog = isOwnerUser(currentUser);
  const currencyOptions = getCurrencyOptions(currencySettings);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setItems(cafeItems.map(normalizeDraftItem));
      setSelectedIndex(0);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [cafeItems]);

  const defaultCategoryId = useMemo(() => {
    const cafe = inventoryCategories.find((c) => c.code === 'CAFE');
    return cafe?.id || inventoryCategories[0]?.id || null;
  }, [inventoryCategories]);

  const categoryNameById = useMemo(() => {
    const map = {};
    inventoryCategories.forEach((cat) => {
      map[cat.id] = cat.name;
    });
    return map;
  }, [inventoryCategories]);

  const selectedItem = items[selectedIndex] || null;
  const activeItems = items.filter((item) => item.isActive !== false);
  const trackedActiveItems = activeItems.filter(isItemTracked);
  const lowStockItems = trackedActiveItems.filter(
    (item) => Number(item.stock || 0) <= Number(item.minStock || 0)
  );
  const inventoryValue = trackedActiveItems.reduce(
    (total, item) => total + Number(item.stock || 0) * Number(item.cost_price || 0),
    0
  );

  const filteredItems = useMemo(() => {
    const term = query.trim().toLowerCase();
    return items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => {
        const matchesQuery = !term || item.name.toLowerCase().includes(term);
        const tracked = isItemTracked(item);
        const isLow = tracked && Number(item.stock || 0) <= Number(item.minStock || 0);
        const matchesStatus =
          statusFilter === 'all' ||
          (statusFilter === 'low' && item.isActive !== false && isLow) ||
          (statusFilter === 'made_to_order' && item.isActive !== false && !tracked) ||
          (statusFilter === 'inactive' && item.isActive === false) ||
          (statusFilter === 'active' && item.isActive !== false);
        const matchesCategory =
          categoryFilter === 'all' || String(item.categoryId || '') === String(categoryFilter);
        return matchesQuery && matchesStatus && matchesCategory;
      });
  }, [items, query, statusFilter, categoryFilter]);

  const updateItem = (field, value) => {
    setItems((prev) =>
      prev.map((item, index) => (index === selectedIndex ? { ...item, [field]: value } : item))
    );
  };

  const addItem = (trackStock = true) => {
    if (!canEditCatalog) return;
    const targetCategoryId =
      categoryFilter !== 'all' ? Number(categoryFilter) : defaultCategoryId;
    setItems((prev) => {
      const next = [
        {
          ...emptyItem,
          name: '',
          categoryId: targetCategoryId,
          trackStock,
        },
        ...prev,
      ];
      setSelectedIndex(0);
      return next;
    });
  };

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

  const toggleActive = (index) => {
    if (!canEditCatalog) return;
    setItems((prev) =>
      prev.map((item, itemIndex) =>
        itemIndex === index ? { ...item, isActive: item.isActive === false } : item
      )
    );
  };

  const removeSelectedItem = async () => {
    if (!canEditCatalog || !selectedItem) return;
    const ok = await deleteInventoryItem(selectedItem);
    if (!ok) return;
    setItems((prev) => {
      const next = prev.filter((_, index) => index !== selectedIndex);
      setSelectedIndex(Math.min(selectedIndex, Math.max(0, next.length - 1)));
      return next;
    });
  };

  const handleSave = async () => {
    const cleaned = items.map((item) => ({
      ...item,
      name: item.name.trim(),
      categoryId: item.categoryId || defaultCategoryId,
      price: Math.max(0, Number(item.price || 0)),
      cost_price: item.trackStock === false ? 0 : Math.max(0, Number(item.cost_price || 0)),
      stock: item.trackStock === false ? 0 : Math.max(0, Number(item.stock || 0)),
      minStock: item.trackStock === false ? 0 : Math.max(0, Number(item.minStock || 0)),
      trackStock: item.trackStock !== false,
    }));

    if (canEditCatalog && cleaned.some((item) => !item.name)) {
      await showAlert(t('inventory_item_name_required'));
      return;
    }

    setSaving(true);
    const ok = await saveInventoryItems(cleaned);
    setSaving(false);
    if (ok) setSelectedIndex(0);
  };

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
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => addItem(true)}
              className="px-4 py-2.5 rounded-xl bg-amber-500 text-white font-bold text-sm hover:bg-amber-600 transition"
            >
              <i className="fas fa-plus me-2" />
              {t('add_item')}
            </button>
            <button
              type="button"
              onClick={() => addItem(false)}
              className="px-3.5 py-2.5 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-bold text-sm hover:bg-emerald-500 hover:text-white transition"
            >
              <i className="fas fa-mug-hot me-2" />
              {t('made_to_order')}
            </button>
          </div>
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
            {formatCurrencyAmount(inventoryValue, 'USD')}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_370px] gap-4">
        <div className="rounded-xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-800 overflow-hidden">
          <div className="p-4 border-b dark:border-gray-700 border-gray-200 flex flex-wrap gap-3 items-center">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('inventory_search_placeholder')}
              className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white"
            />
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white"
            >
              <option value="all">{t('inventory_all')}</option>
              <option value="active">{t('active')}</option>
              <option value="made_to_order">{t('made_to_order')}</option>
              <option value="low">{t('low_stock')}</option>
              <option value="inactive">{t('inactive')}</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-[11px] uppercase text-gray-400 bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th className="text-start px-4 py-3">{t('item_name')}</th>
                  <th className="text-start px-4 py-3">{t('category')}</th>
                  <th className="text-end px-4 py-3">{t('sale_price')}</th>
                  <th className="text-end px-4 py-3">{t('stock')}</th>
                  <th className="text-end px-4 py-3">{t('inventory_status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-gray-700 divide-gray-100">
                {filteredItems.map(({ item, index }) => {
                  const isSelected = index === selectedIndex;
                  const tracked = isItemTracked(item);
                  const isLow =
                    tracked &&
                    item.isActive !== false &&
                    Number(item.stock || 0) <= Number(item.minStock || 0);
                  const catName =
                    categoryNameById[item.categoryId] || item.category || '—';
                  return (
                    <tr
                      key={item.id || `new-${index}`}
                      onClick={() => setSelectedIndex(index)}
                      className={`cursor-pointer transition ${
                        isSelected
                          ? 'bg-amber-500/10'
                          : 'hover:bg-gray-50 dark:hover:bg-gray-700/40'
                      }`}
                    >
                      <td className="px-4 py-3 font-bold dark:text-white text-gray-800">
                        {item.name || <span className="italic text-gray-400">{t('item_name')}...</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">
                        {catName}
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-amber-600">
                        {formatCurrencyAmount(item.price, item.price_currency || 'USD')}
                      </td>
                      <td className="px-4 py-3 text-end font-mono dark:text-gray-200 text-gray-700">
                        {tracked ? (
                          <span>
                            {item.stock}
                            {Number(item.minStock || 0) > 0 && (
                              <span className="text-[10px] text-gray-400 ms-1">
                                / {item.minStock}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                            <i className="fas fa-mug-hot text-[9px]" />
                            {t('open_stock_short')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <span
                          className={`inline-flex px-2 py-1 rounded-md text-[10px] font-black ${
                            item.isActive === false
                              ? 'bg-gray-500/10 text-gray-500'
                              : isLow
                                ? 'bg-red-500/10 text-red-500'
                                : 'bg-emerald-500/10 text-emerald-600'
                          }`}
                        >
                          {item.isActive === false
                            ? t('inactive')
                            : isLow
                              ? t('low_stock')
                              : t('active')}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {filteredItems.length === 0 && (
                  <tr>
                    <td colSpan="5" className="px-4 py-8 text-center text-gray-400">
                      {t('no_inventory_matches')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <aside className="rounded-xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-800 p-4 h-fit">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-black dark:text-white text-gray-800">{t('item_details')}</h3>
            {selectedItem && canEditCatalog && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleActive(selectedIndex)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                    selectedItem.isActive === false
                      ? 'bg-emerald-500/10 text-emerald-600'
                      : 'bg-gray-500/10 text-gray-500'
                  }`}
                >
                  {selectedItem.isActive === false ? t('activate_item') : t('deactivate_item')}
                </button>
                <button
                  type="button"
                  onClick={removeSelectedItem}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white transition"
                >
                  <i className="fas fa-trash me-1" />
                  {t('delete_item')}
                </button>
              </div>
            )}
          </div>

          {selectedItem ? (
            <div className="space-y-3">
              <label className="block">
                <span className="block text-[11px] font-bold uppercase text-gray-400 mb-1">
                  {t('item_name')}
                </span>
                <input
                  value={selectedItem.name}
                  onChange={(event) => updateItem('name', event.target.value)}
                  disabled={!canEditCatalog}
                  placeholder={t('setup_item_placeholder')}
                  className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white disabled:opacity-60"
                />
              </label>

              {inventoryCategories.length > 0 && (
                <label className="block">
                  <span className="block text-[11px] font-bold uppercase text-gray-400 mb-1">
                    {t('category')}
                  </span>
                  <select
                    value={selectedItem.categoryId || defaultCategoryId || ''}
                    onChange={(event) => updateItem('categoryId', Number(event.target.value))}
                    disabled={!canEditCatalog}
                    className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white disabled:opacity-60"
                  >
                    {inventoryCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div>
                <span className="block text-[11px] font-bold uppercase text-gray-400 mb-1.5">
                  {t('item_mode')}
                </span>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl dark:bg-gray-900 bg-gray-100">
                  <button
                    type="button"
                    disabled={!canEditCatalog}
                    onClick={() => updateItem('trackStock', true)}
                    className={`py-2 px-2 rounded-lg text-xs font-bold transition ${
                      selectedItem.trackStock !== false
                        ? 'bg-amber-500 text-white shadow-sm'
                        : 'text-gray-500 dark:text-gray-400'
                    } disabled:opacity-60`}
                  >
                    <i className="fas fa-box me-1.5" />
                    {t('tracked_stock')}
                  </button>
                  <button
                    type="button"
                    disabled={!canEditCatalog}
                    onClick={() => updateItem('trackStock', false)}
                    className={`py-2 px-2 rounded-lg text-xs font-bold transition ${
                      selectedItem.trackStock === false
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-gray-500 dark:text-gray-400'
                    } disabled:opacity-60`}
                  >
                    <i className="fas fa-mug-hot me-1.5" />
                    {t('made_to_order')}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-[0.9fr_1fr] gap-2">
                <label className="block">
                  <span className="block text-[11px] font-bold uppercase text-gray-400 mb-1">
                    {t('currency')}
                  </span>
                  <select
                    value={selectedItem.price_currency || 'USD'}
                    onChange={(event) => updateItem('price_currency', event.target.value)}
                    disabled={!canEditCatalog}
                    className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white disabled:opacity-60"
                  >
                    {currencyOptions.map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="block text-[11px] font-bold uppercase text-gray-400 mb-1">
                    {t('sale_price')}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={selectedItem.price}
                    onChange={(event) => updateItem('price', event.target.value)}
                    disabled={!canEditCatalog}
                    className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white disabled:opacity-60"
                  />
                </label>
              </div>

              {selectedItem.trackStock !== false ? (
                <>
                  <div className="grid grid-cols-[0.9fr_1fr] gap-2">
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase text-gray-400 mb-1">
                        {t('currency')}
                      </span>
                      <select
                        value={selectedItem.cost_currency || 'USD'}
                        onChange={(event) => updateItem('cost_currency', event.target.value)}
                        disabled={!canEditCatalog}
                        className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white disabled:opacity-60"
                      >
                        {currencyOptions.map((option) => (
                          <option key={option.code} value={option.code}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase text-gray-400 mb-1">
                        {t('cost_price')}
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={selectedItem.cost_price}
                        onChange={(event) => updateItem('cost_price', event.target.value)}
                        disabled={!canEditCatalog}
                        className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white disabled:opacity-60"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase text-gray-400 mb-1">
                        {t('stock')}
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={selectedItem.stock}
                        onChange={(event) => updateItem('stock', event.target.value)}
                        className="w-full px-3 py-2 rounded-lg border text-sm font-mono dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase text-gray-400 mb-1">
                        {t('min_stock')}
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={selectedItem.minStock}
                        onChange={(event) => updateItem('minStock', event.target.value)}
                        disabled={!canEditCatalog}
                        className="w-full px-3 py-2 rounded-lg border text-sm font-mono dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white disabled:opacity-60"
                      />
                    </label>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
                  <i className="fas fa-mug-hot mt-0.5 shrink-0" />
                  <span>{t('made_to_order_hint')}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="w-full mt-2 px-4 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold disabled:opacity-60"
              >
                <i className={`fas ${saving ? 'fa-spinner fa-spin' : 'fa-save'} me-2`} />
                {t('save_inventory')}
              </button>
            </div>
          ) : (
            <p className="text-sm text-gray-400">{t('select_item_to_edit')}</p>
          )}
        </aside>
      </div>
    </div>
  );
};

export default InventoryManager;
