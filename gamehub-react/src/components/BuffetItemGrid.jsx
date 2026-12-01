import { useMemo, useState } from 'react';
import { isItemAvailable, isItemTracked } from '../utils/cafe';

const BuffetItemGrid = ({
  items,
  onItemClick,
  disabled = false,
  getItemDisabled,
  stockLabel = 'Stock',
  madeToOrderLabel = 'Made to order',
  allCategoriesLabel = 'All',
  columns = 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4',
}) => {
  const [selectedCategory, setSelectedCategory] = useState('all');

  const categories = useMemo(() => {
    const seen = new Map();
    items.forEach((item) => {
      const label = item.category || '';
      if (!label) return;
      const key = String(item.categoryId ?? label);
      if (!seen.has(key)) seen.set(key, label);
    });
    return Array.from(seen.entries()).map(([key, label]) => ({ key, label }));
  }, [items]);

  const effectiveCategory =
    selectedCategory !== 'all' && categories.some((c) => c.key === selectedCategory)
      ? selectedCategory
      : 'all';

  const visibleItems = useMemo(() => {
    if (effectiveCategory === 'all') return items;
    return items.filter(
      (item) => String(item.categoryId ?? (item.category || '')) === effectiveCategory
    );
  }, [items, effectiveCategory]);

  if (!items.length) {
    return (
      <p className="text-center text-sm text-gray-500 py-8 col-span-full">
        <i className="fas fa-coffee mb-2 block text-2xl opacity-40" />
        No items available
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {categories.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
              effectiveCategory === 'all'
                ? 'bg-amber-500 text-white shadow-sm'
                : 'dark:bg-gray-900 bg-gray-100 text-gray-600 dark:text-gray-300 hover:text-amber-500'
            }`}
          >
            {allCategoriesLabel}
          </button>
          {categories.map((cat) => (
            <button
              key={cat.key}
              type="button"
              onClick={() => setSelectedCategory(cat.key)}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                effectiveCategory === cat.key
                  ? 'bg-amber-500 text-white shadow-sm'
                  : 'dark:bg-gray-900 bg-gray-100 text-gray-600 dark:text-gray-300 hover:text-amber-500'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      )}

      <div className={`grid ${columns} gap-3`}>
        {visibleItems.map((item) => {
          const tracked = isItemTracked(item);
          const itemDisabled =
            disabled || (getItemDisabled ? getItemDisabled(item) : !isItemAvailable(item));
          return (
            <button
              key={item.id}
              type="button"
              disabled={itemDisabled}
              onClick={() => onItemClick(item)}
              className={`flex flex-col p-3 rounded-xl border transition text-start
                ${itemDisabled
                  ? 'opacity-40 cursor-not-allowed grayscale dark:bg-gray-800 bg-gray-100 border-gray-300 dark:border-gray-700'
                  : 'hover:border-amber-500 hover:shadow-md active:scale-95 dark:bg-gray-800/80 bg-white border-gray-200 dark:border-gray-600'
                }`}
            >
              <div className="w-9 h-9 rounded-lg bg-amber-500/15 flex items-center justify-center text-amber-500 mb-2">
                <i className={`fas ${tracked ? 'fa-bottle-water' : 'fa-mug-hot'} text-sm`} />
              </div>
              <span className="font-bold text-sm dark:text-white text-gray-800 truncate w-full">
                {item.name}
              </span>
              <span className="text-amber-600 dark:text-amber-400 font-black">
                ${item.price.toFixed(2)} USD
              </span>
              {item.local_price !== null && item.local_price !== undefined && (
                <span className="text-[10px] text-gray-500 dark:text-gray-400">
                  {item.local_price.toFixed(2)} {item.local_currency_code}
                </span>
              )}
              {tracked ? (
                <>
                  <span
                    className={`text-[10px] font-mono mt-1 ${
                      item.stock < 1 ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {item.stock} {stockLabel}
                  </span>
                  {item.lowStock && (
                    <span className="mt-1 text-[10px] font-black text-red-500">
                      Low stock
                    </span>
                  )}
                </>
              ) : (
                <span className="text-[10px] font-bold mt-1 text-emerald-600 dark:text-emerald-400">
                  <i className="fas fa-infinity me-1 text-[9px]" />
                  {madeToOrderLabel}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default BuffetItemGrid;
