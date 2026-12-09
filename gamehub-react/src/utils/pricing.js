// Price matrix: level (standard / VIP) x controllers (1-2 / 3 / 4).
// Standard with 1-2 controllers is the device base price (empty tier id).
export const MATRIX_IDS = {
  standard: { 2: '', 3: 'p3', 4: 'multi' },
  vip: { 2: 'vip', 3: 'vip_p3', 4: 'vip_p4' },
};
export const CONTROLLER_COUNTS = [2, 3, 4];
export const CONTROLLER_TIER_IDS = ['p3', 'multi', 'vip_p3', 'vip_p4'];

// Labels saved with each tier. Language neutral; translated by formatTierName.
export const TIER_LABELS = { p3: '3P', multi: '4P', vip: 'VIP', vip_p3: 'VIP 3P', vip_p4: 'VIP 4P' };

const LABEL_KEYS = {
  '3P': 'tier_std_3p',
  '4P': 'tier_std_4p',
  'Multi (4P)': 'tier_std_4p',
  'رباعي (4 يدات)': 'tier_std_4p',
  VIP: 'tier_vip',
  'VIP 3P': 'tier_vip_3p',
  'VIP 4P': 'tier_vip_4p',
};

export const formatTierName = (label, t) => {
  if (!label) return t('standard_rate');
  return LABEL_KEYS[label] ? t(LABEL_KEYS[label]) : label;
};

export const isMatrixTierId = (id) => Object.hasOwn(TIER_LABELS, id);

/** { level, players } for a matrix tier id, or null for a custom mode. */
export const parseTierId = (id) => {
  const target = id || '';
  for (const level of Object.keys(MATRIX_IDS)) {
    const players = CONTROLLER_COUNTS.find((n) => MATRIX_IDS[level][n] === target);
    if (players) return { level, players };
  }
  return null;
};

/** Price of a combination, or null when the owner has not priced it. */
export const comboPrice = (tiers, basePrice, level, players) => {
  const id = MATRIX_IDS[level][players];
  if (!id) return Number(basePrice) || 0;
  const tier = (tiers || []).find((item) => item.id === id);
  return tier ? Number(tier.price) || 0 : null;
};

/** Tier id when switching level: keep the controller count if it is priced. */
export const tierIdForLevel = (tiers, basePrice, level, players) => {
  const choices = [players, ...CONTROLLER_COUNTS];
  const match = choices.find((n) => comboPrice(tiers, basePrice, level, n) !== null);
  return match ? MATRIX_IDS[level][match] : '';
};
