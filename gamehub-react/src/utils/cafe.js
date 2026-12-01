export const isItemTracked = (item) => item?.trackStock !== false;

export const isItemAvailable = (item, inCartQty = 0) => {
  if (!item || item.isActive === false) return false;
  if (!isItemTracked(item)) return true;
  return Number(item.stock || 0) > Number(inCartQty || 0);
};

export const canIncrementCartItem = (cartItem, catalogItem) => {
  if (!cartItem) return false;
  if (cartItem.isCustom) return true;
  if (!isItemTracked(catalogItem || cartItem)) return true;
  const maxStock = Number(catalogItem?.stock ?? cartItem.stock ?? 0);
  return Number(cartItem.quantity || 0) < maxStock;
};

export const generateCategoryCode = (name, existingCodes = []) => {
  const existingSet = new Set(existingCodes.map((c) => String(c || '').toUpperCase()));
  const ascii = String(name || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  const base = ascii || 'CAT';
  if (!existingSet.has(base)) return base;
  let counter = 2;
  while (existingSet.has(`${base}_${counter}`)) {
    counter += 1;
  }
  return `${base}_${counter}`;
};

export const buildSalePayloadItems = (cart) =>
  (cart || []).map((item) => {
    const note = String(item.note || '').trim();
    if (item.isCustom) {
      return {
        isCustom: true,
        name: String(item.name || '').trim(),
        price: Number(item.price || 0),
        costPrice: Number(item.cost_price ?? item.costPrice ?? 0),
        quantity: Number(item.quantity || 1),
        ...(note ? { note } : {}),
      };
    }
    return {
      id: item.id,
      quantity: Number(item.quantity || 1),
      ...(note ? { note } : {}),
    };
  });
