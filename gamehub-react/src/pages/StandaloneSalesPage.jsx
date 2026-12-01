import { useState } from 'react';
import { useApp } from '../context/AppContext';
import BuffetItemGrid from '../components/BuffetItemGrid';
import InventoryManager from '../components/InventoryManager';
import { canIncrementCartItem, isItemAvailable } from '../utils/cafe';
import { hasAnyPermission, hasPermission } from '../utils/permissions';

const StandaloneSalesPage = () => {
  const { cafeItems, makeDirectSale, permissions, systemName, currentUser, t, currencySettings } = useApp();
  const [cart, setCart] = useState([]);
  const [lastReceipt, setLastReceipt] = useState(null);
  const [salesMode, setSalesMode] = useState('sell');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [customCost, setCustomCost] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [editingNoteKey, setEditingNoteKey] = useState(null);

  const dualCurrencyEnabled = currencySettings?.local_currency_enabled;
  const localCurrencyCode = currencySettings?.local_currency_code || 'LOCAL';
  const localRate = Number(currencySettings?.local_units_per_usd || 1);
  // Phase 3: null until cashier explicitly picks when dual-currency is active
  const [paymentCurrency, setPaymentCurrency] = useState(dualCurrencyEnabled ? null : 'USD');
  const currencyChosen = !!paymentCurrency;
  const canCreateSale = hasPermission(permissions, 'can_create_standalone_sale');
  const canAddCustom = canCreateSale && hasPermission(permissions, 'can_add_custom_item');
  const canManageInventory = hasAnyPermission(permissions, ['can_manage_inventory', 'can_update_stock']);
  const activeMode = salesMode === 'inventory' && canManageInventory
    ? 'inventory'
    : canCreateSale
      ? 'sell'
      : canManageInventory
        ? 'inventory'
        : 'sell';
  const activeItems = cafeItems.filter((item) => item.isActive !== false);

  const getCartKey = (item) => item.cartKey || String(item.id);

  const addToCart = (item) => {
    if (!canCreateSale) return;
    setCart((prev) => {
      const existing = prev.find((i) => !i.isCustom && i.id === item.id);
      if (existing) {
        if (!canIncrementCartItem(existing, item)) return prev;
        return prev.map((i) => (!i.isCustom && i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i));
      }
      if (!isItemAvailable(item, 0)) return prev;
      return [...prev, { ...item, cartKey: String(item.id), quantity: 1, note: '' }];
    });
  };

  const addCustomToCart = (e) => {
    e.preventDefault();
    if (!canAddCustom || !customName.trim() || customPrice === '') return;
    const priceNum = Math.max(0, Number(customPrice));
    const costNum = customCost === '' ? 0 : Math.max(0, Number(customCost));
    const cartKey = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setCart((prev) => [
      ...prev,
      {
        cartKey,
        id: null,
        isCustom: true,
        name: customName.trim(),
        price: priceNum,
        cost_price: costNum,
        trackStock: false,
        quantity: 1,
        note: customNote.trim(),
      },
    ]);
    setCustomName('');
    setCustomPrice('');
    setCustomCost('');
    setCustomNote('');
    setShowCustomForm(false);
  };

  const adjustQty = (cartKey, delta) => {
    setCart((prev) => {
      const item = prev.find((i) => getCartKey(i) === cartKey);
      if (!item) return prev;
      const next = item.quantity + delta;
      if (next <= 0) return prev.filter((i) => getCartKey(i) !== cartKey);
      if (delta > 0) {
        const catalogItem = item.isCustom ? null : activeItems.find((c) => c.id === item.id);
        if (!canIncrementCartItem(item, catalogItem)) return prev;
      }
      return prev.map((i) => (getCartKey(i) === cartKey ? { ...i, quantity: next } : i));
    });
  };

  const updateCartNote = (cartKey, noteValue) => {
    setCart((prev) =>
      prev.map((i) => (getCartKey(i) === cartKey ? { ...i, note: noteValue } : i))
    );
  };

  const totalCents = cart.reduce((sum, item) => sum + Math.round(Number(item.price) * 100) * item.quantity, 0);
  const total = totalCents / 100;
  const localTotal = Math.round(totalCents * localRate / 100);

  const handleCheckout = async () => {
    if (cart.length === 0 || !canCreateSale || !currencyChosen) return;
    const result = await makeDirectSale(cart, paymentCurrency);
    if (result.success) {
      setLastReceipt({
        ...result.data,
        items: cart,
        cashier: result.data?.username || currentUser?.username || '',
        receiptDate: result.data?.timestamp || new Date().toISOString(),
      });
      setCart([]);
      setEditingNoteKey(null);
    }
  };

  const getInCart = (id) =>
    cart.filter((c) => !c.isCustom && c.id === id).reduce((sum, c) => sum + c.quantity, 0);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-black dark:text-white text-gray-800 flex items-center gap-2">
          <i className="fas fa-shopping-cart text-indigo-500" />
          {t('nav_sales')}
        </h2>
        <p className="text-sm dark:text-gray-500 text-gray-400 mt-1">{t('sales_page_subtitle')}</p>
      </div>

      {canManageInventory && (
        <div className="inline-flex rounded-xl border dark:border-gray-700 border-gray-200 bg-white dark:bg-gray-800 p-1 shadow-sm">
          {canCreateSale && (
            <button
              type="button"
              onClick={() => setSalesMode('sell')}
              className={`px-4 py-2 rounded-lg text-sm font-black transition ${
                activeMode === 'sell'
                  ? 'bg-indigo-500 text-white'
                  : 'text-gray-500 hover:text-indigo-500'
              }`}
            >
              <i className="fas fa-cash-register me-2" />
              {t('nav_sales')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSalesMode('inventory')}
            className={`px-4 py-2 rounded-lg text-sm font-black transition ${
              activeMode === 'inventory'
                ? 'bg-amber-500 text-white'
                : 'text-gray-500 hover:text-amber-500'
            }`}
          >
            <i className="fas fa-boxes-stacked me-2" />
            {t('nav_inventory')}
          </button>
        </div>
      )}

      {activeMode === 'inventory' ? (
        <InventoryManager embedded />
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 rounded-2xl p-5 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-lg space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold uppercase tracking-widest text-gray-500">
                  {t('cafe_panel_title')}
                </h3>
                {canAddCustom && (
                  <button
                    type="button"
                    onClick={() => setShowCustomForm((prev) => !prev)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                      showCustomForm
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30 hover:bg-indigo-500 hover:text-white'
                    }`}
                  >
                    <i className={`fas ${showCustomForm ? 'fa-times' : 'fa-pen-to-square'} me-1.5`} />
                    {showCustomForm ? t('cancel') : t('add_custom_item')}
                  </button>
                )}
              </div>

              {showCustomForm && canAddCustom && (
                <form
                  onSubmit={addCustomToCart}
                  className="p-4 rounded-xl border border-indigo-500/30 bg-indigo-500/5 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                >
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                      {t('custom_item_name')}
                    </label>
                    <input
                      type="text"
                      required
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder={t('custom_item_placeholder')}
                      className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                      {t('custom_item_price')}
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      step="0.01"
                      value={customPrice}
                      onChange={(e) => setCustomPrice(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                      {t('custom_item_cost')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={customCost}
                      onChange={(e) => setCustomCost(e.target.value)}
                      placeholder="0"
                      className="w-full px-3 py-2 rounded-lg border text-sm dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-gray-500 mb-1">
                      {t('order_note_optional')}
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={customNote}
                      onChange={(e) => setCustomNote(e.target.value)}
                      placeholder={t('order_note_placeholder')}
                      className="w-full px-2.5 py-2 rounded-lg border text-xs dark:bg-gray-900 bg-white dark:border-gray-700 border-gray-200 dark:text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={!customName.trim() || customPrice === ''}
                      className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black disabled:opacity-40"
                    >
                      <i className="fas fa-plus me-1" />
                      {t('add')}
                    </button>
                  </div>
                </form>
              )}

              {!canCreateSale ? (
                <p className="text-center text-gray-500 py-8">{t('view_only')}</p>
              ) : (
                <BuffetItemGrid
                  items={activeItems}
                  onItemClick={addToCart}
                  stockLabel={t('stock')}
                  madeToOrderLabel={t('open_stock_short')}
                  allCategoriesLabel={t('all_categories')}
                  getItemDisabled={(item) => !isItemAvailable(item, getInCart(item.id))}
                />
              )}
            </div>

            <div className="rounded-2xl p-5 dark:bg-gray-900/50 bg-gray-50 border dark:border-gray-700 border-gray-200 shadow-lg flex flex-col min-h-[320px]">
              <h3 className="text-xs font-black uppercase tracking-widest text-gray-500 mb-4">{t('cart')}</h3>

              <div className="flex-1 overflow-y-auto space-y-2 mb-4 custom-scrollbar">
                {cart.length === 0 && (
                  <div className="h-full flex flex-col items-center justify-center opacity-40 text-center py-8">
                    <i className="fas fa-shopping-basket text-4xl mb-2" />
                    <p className="text-sm">{t('cart_empty')}</p>
                  </div>
                )}
                {cart.map((item) => {
                  const key = getCartKey(item);
                  const isEditingNote = editingNoteKey === key;
                  return (
                    <div
                      key={key}
                      className="bg-white dark:bg-gray-800 p-3 rounded-xl shadow-sm space-y-2"
                    >
                      <div className="flex justify-between items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="font-bold text-sm truncate dark:text-white">{item.name}</p>
                            {item.isCustom && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-500">
                                {t('custom_item')}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-gray-500">${Number(item.price).toFixed(2)}</p>
                          {item.note && !isEditingNote && (
                            <p className="text-[10px] text-amber-600 dark:text-amber-400 truncate mt-0.5">
                              <i className="fas fa-sticky-note me-1 opacity-75" />
                              {item.note}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingNoteKey(isEditingNote ? null : key)}
                            title={t('order_note_optional')}
                            className={`w-7 h-7 rounded-lg text-xs transition ${
                              item.note || isEditingNote
                                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                : 'bg-gray-100 dark:bg-gray-700 text-gray-400 hover:text-amber-500'
                            }`}
                          >
                            <i className="fas fa-sticky-note" />
                          </button>
                          <button
                            type="button"
                            onClick={() => adjustQty(key, -1)}
                            className="w-8 h-8 rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300"
                          >
                            <i className="fas fa-minus text-xs" />
                          </button>
                          <span className="font-mono font-bold w-6 text-center dark:text-white">{item.quantity}</span>
                          <button
                            type="button"
                            onClick={() => adjustQty(key, 1)}
                            className="w-8 h-8 rounded-lg bg-indigo-500 text-white"
                          >
                            <i className="fas fa-plus text-xs" />
                          </button>
                        </div>
                      </div>
                      {isEditingNote && (
                        <input
                          type="text"
                          maxLength={200}
                          value={item.note || ''}
                          onChange={(e) => updateCartNote(key, e.target.value)}
                          placeholder={t('order_note_placeholder')}
                          className="w-full px-2.5 py-1.5 rounded-lg border text-xs dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-white outline-none focus:ring-2 focus:ring-amber-500/40"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="pt-4 border-t dark:border-gray-700 border-gray-200">
                <div className="flex justify-between items-center mb-4">
                  <span className="text-xs font-bold uppercase text-gray-500">{t('total')}</span>
                  <span className="text-2xl font-black text-indigo-600 dark:text-indigo-400">${total.toFixed(2)}</span>
                </div>
                {dualCurrencyEnabled && (
                  <div className="mb-3">
                    <label className="block text-[11px] font-bold text-gray-500 dark:text-gray-400 mb-1">
                      Payment Currency <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={paymentCurrency ?? ''}
                      onChange={(e) => setPaymentCurrency(e.target.value || null)}
                      className={`w-full px-3 py-2 rounded-xl border text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-500 transition dark:bg-gray-700 bg-gray-50 dark:border-gray-600 border-gray-300 dark:text-white ${!currencyChosen ? 'border-red-400 dark:border-red-500' : ''}`}
                    >
                      <option value="">— select —</option>
                      <option value="USD">USD (${total.toFixed(2)})</option>
                      <option value={localCurrencyCode}>{localCurrencyCode} ({localTotal.toLocaleString()})</option>
                    </select>
                    {!currencyChosen && (
                      <p className="text-red-500 text-[10px] mt-1 font-bold">Select a payment currency to continue.</p>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  disabled={cart.length === 0 || !canCreateSale || !currencyChosen}
                  onClick={handleCheckout}
                  title={!currencyChosen ? 'Select a payment currency first' : undefined}
                  className={`w-full py-4 rounded-2xl font-black text-lg flex items-center justify-center gap-2 transition
                    ${cart.length === 0 || !canCreateSale || !currencyChosen
                      ? 'opacity-50 cursor-not-allowed bg-gray-300 dark:bg-gray-700'
                      : 'bg-gradient-to-r from-indigo-600 to-indigo-500 text-white hover:shadow-lg active:scale-95'
                    }`}
                >
                  <i className="fas fa-receipt" />
                  {t('complete_sale')}
                </button>
              </div>
            </div>
          </div>

          {lastReceipt && (
            <div className="rounded-2xl p-5 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-lg max-w-md">
              <h3 className="text-sm font-black uppercase tracking-widest text-gray-500 mb-3">{t('receipt')}</h3>
              <div className="text-sm space-y-2 dark:text-gray-200 text-gray-700">
                <div className="flex justify-between"><span>Center</span><span className="font-bold">{systemName}</span></div>
                <div className="flex justify-between"><span>Date</span><span>{new Date(lastReceipt.receiptDate).toLocaleString()}</span></div>
                <div className="flex justify-between"><span>Cashier</span><span>{lastReceipt.cashier || '-'}</span></div>
                <div className="flex justify-between"><span>Payment</span><span>Cash</span></div>
                <div className="border-t dark:border-gray-700 border-gray-200 pt-2 space-y-1">
                  {lastReceipt.items.map((item) => (
                    <div key={getCartKey(item)} className="flex justify-between text-xs">
                      <span>
                        {item.quantity}x {item.name}
                        {item.note ? <span className="text-gray-400 ms-1">({item.note})</span> : null}
                      </span>
                      <span>${(item.price * item.quantity).toFixed(2)} USD</span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-between pt-2 border-t dark:border-gray-700 border-gray-200 font-black">
                  <span>Total</span>
                  <span>${Number(lastReceipt.total_price || total).toFixed(2)} USD</span>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default StandaloneSalesPage;
