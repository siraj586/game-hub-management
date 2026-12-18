export const formatDuration = (minutes) => {
  if (!minutes && minutes !== 0) return "0h 0m";
  const hrs = Math.floor(minutes / 60);
  const mins = Math.floor(minutes % 60);
  return `${hrs}h ${mins}m`;
};

export const formatRemaining = (ms) => {
  if (ms <= 0) return "00:00:00";
  const totalSec = Math.floor(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
};

export const formatSessionNumber = (session) => {
  if (!session) return '';
  const num = session.dailyNumber ?? session.metadata?.daily_number;
  if (num !== null && num !== undefined) return `#${num}`;
  return `#${String(session.id ?? '').slice(-5)}`;
};

export const formatSessionCustomer = (session, t) => {
  if (!session) return '';
  const num = session.dailyNumber ?? session.metadata?.daily_number;
  const autoKind = session.autoNameKind ?? session.metadata?.auto_name_kind;
  const groupNum = session.groupNumber ?? session.metadata?.bulk_group?.group_number;
  const sessionWord = t ? t('session_label_prefix') : 'Session';
  const groupWord = t ? t('group_session_label') : 'Group Session';

  if (autoKind === 'group' && groupNum) {
    return `${groupWord} ${groupNum}`;
  }
  if (autoKind === 'single' && num) {
    return `${sessionWord} ${num}`;
  }
  return session.name || (num ? `${sessionWord} ${num}` : '');
};

export const formatSessionTitle = (session, t) => {
  if (!session) return '';
  const num = session.dailyNumber ?? session.metadata?.daily_number;
  const autoKind = session.autoNameKind ?? session.metadata?.auto_name_kind;
  const sessionWord = t ? t('session_label_prefix') : 'Session';
  const customer = formatSessionCustomer(session, t);

  if (!num) return customer;
  if (autoKind === 'single') return `${sessionWord} ${num}`;
  return `${sessionWord} ${num} - ${customer}`;
};

export const escapeHtml = (str) => {
  if (!str) return '';
  return str.replace(/[&<>]/g, (m) => {
    if (m === '&') return '&amp;';
    if (m === '<') return '&lt;';
    if (m === '>') return '&gt;';
    return m;
  });
};

// Orders come in a few shapes (API rows, normalized session orders, analytics
// rows); read whichever field is present.
const orderName = (o) => o.item_name ?? o.name ?? '';
const orderQuantity = (o) => Number(o.quantity) || 1;
const orderTotal = (o) => Number(o.total_price ?? o.totalPrice ?? o.price ?? 0);
const orderUnitPrice = (o) =>
  Number(o.unit_price ?? o.unitPrice ?? (orderTotal(o) / orderQuantity(o)));

// Same item at the same price with the same note becomes one line, e.g. "11× water",
// instead of one chip per tap. orderIds keeps the real rows (oldest first) so a
// line can still be reduced one unit at a time.
export const groupOrders = (orders) => {
  const groups = new Map();
  for (const order of orders || []) {
    const itemKey = order.inventory_item ?? order.inventoryItemId ?? order.inventoryItem ?? `name:${orderName(order)}`;
    const key = [itemKey, orderUnitPrice(order).toFixed(2), order.note || ''].join('|');
    const group = groups.get(key);
    if (group) {
      group.quantity += orderQuantity(order);
      group.total += orderTotal(order);
      group.orderIds.push(order.id);
    } else {
      groups.set(key, {
        key,
        name: orderName(order),
        note: order.note || '',
        quantity: orderQuantity(order),
        total: orderTotal(order),
        orderIds: [order.id],
      });
    }
  }
  return [...groups.values()].map((group) => ({
    ...group,
    total: Math.round(group.total * 100) / 100,
    lastOrderId: group.orderIds[group.orderIds.length - 1],
  }));
};

export const formatOrderSummary = (orders) =>
  groupOrders(orders)
    .map((group) => (group.quantity > 1 ? `${group.quantity}x ${group.name}` : group.name))
    .join(', ');

export const DEVICE_COLOR_OPTIONS = [
  { id: 'rose', swatch: '#f43f5e', light: 'rgba(255, 228, 230, 0.78)', dark: 'rgba(225, 29, 72, 0.18)', border: 'rgba(244, 63, 94, 0.38)', text: '#be123c' },
  { id: 'blue', swatch: '#3b82f6', light: 'rgba(219, 234, 254, 0.78)', dark: 'rgba(37, 99, 235, 0.18)', border: 'rgba(59, 130, 246, 0.38)', text: '#1d4ed8' },
  { id: 'emerald', swatch: '#10b981', light: 'rgba(209, 250, 229, 0.78)', dark: 'rgba(5, 150, 105, 0.18)', border: 'rgba(16, 185, 129, 0.38)', text: '#047857' },
  { id: 'amber', swatch: '#f59e0b', light: 'rgba(254, 243, 199, 0.78)', dark: 'rgba(217, 119, 6, 0.18)', border: 'rgba(245, 158, 11, 0.38)', text: '#b45309' },
  { id: 'violet', swatch: '#8b5cf6', light: 'rgba(237, 233, 254, 0.78)', dark: 'rgba(124, 58, 237, 0.18)', border: 'rgba(139, 92, 246, 0.38)', text: '#6d28d9' },
  { id: 'cyan', swatch: '#06b6d4', light: 'rgba(207, 250, 254, 0.78)', dark: 'rgba(8, 145, 178, 0.18)', border: 'rgba(6, 182, 212, 0.38)', text: '#0e7490' },
  { id: 'orange', swatch: '#f97316', light: 'rgba(255, 237, 213, 0.78)', dark: 'rgba(234, 88, 12, 0.18)', border: 'rgba(249, 115, 22, 0.38)', text: '#c2410c' },
  { id: 'pink', swatch: '#ec4899', light: 'rgba(252, 231, 243, 0.78)', dark: 'rgba(219, 39, 119, 0.18)', border: 'rgba(236, 72, 153, 0.38)', text: '#be185d' },
  { id: 'teal', swatch: '#14b8a6', light: 'rgba(204, 251, 241, 0.78)', dark: 'rgba(13, 148, 136, 0.18)', border: 'rgba(20, 184, 166, 0.38)', text: '#0f766e' },
  { id: 'slate', swatch: '#64748b', light: 'rgba(226, 232, 240, 0.85)', dark: 'rgba(71, 85, 105, 0.28)', border: 'rgba(148, 163, 184, 0.4)', text: '#334155' },
];

const deviceColorPalette = DEVICE_COLOR_OPTIONS;

const getStableColorIndex = (value = '') => {
  const key = value.toString().trim();
  if (!key) return 0;

  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = ((hash * 31) + key.charCodeAt(i)) >>> 0;
  }
  return hash % deviceColorPalette.length;
};

export const getDeviceTintStyle = (value = '', darkMode = false, options = {}) => {
  const { includeBorder = true, color: customColor = '' } = options;
  const tone = getDeviceColorTone(value, darkMode, customColor);
  const style = {
    backgroundColor: tone.backgroundColor,
    boxShadow: `inset 0 0 0 1px ${tone.borderColor}`,
  };

  if (includeBorder) {
    style.borderColor = tone.borderColor;
  }

  return style;
};

export const getActiveDurationMs = (session, refDate = new Date()) => {
  const start = new Date(session.startTime);
  let paused = session.totalPausedMs || 0;
  if (session.isPaused && session.lastPauseTime && !session.endTime) {
    paused += (refDate - new Date(session.lastPauseTime));
  }
  return Math.max(0, refDate - start - paused);
};

export const getDeviceColorTone = (value = '', darkMode = false, customColor = '') => {
  const preset = customColor
    ? DEVICE_COLOR_OPTIONS.find((item) => item.id === String(customColor).toLowerCase())
    : null;
  let color = preset;
  if (!color) {
    const v = value.toString().toLowerCase();
    if (v.includes('pc')) {
      color = { light: 'rgba(229, 231, 235, 1)', dark: 'rgba(55, 65, 81, 1)', border: 'rgba(156, 163, 175, 1)', text: '#374151' };
    } else if (v.includes('ps') || v.includes('playstation')) {
      color = { light: 'rgba(254, 202, 202, 1)', dark: 'rgba(127, 29, 29, 1)', border: 'rgba(248, 113, 113, 1)', text: '#991b1b' };
    } else {
      color = deviceColorPalette[getStableColorIndex(value)];
    }
  }
  return {
    backgroundColor: darkMode ? color.dark : color.light,
    borderColor: color.border,
    textColor: darkMode ? '#ffffff' : color.text,
  };
};

export const getRevenueTrend = (todayRev = 0, yesterdayRev = 0) => {
  if (yesterdayRev === 0) {
    if (todayRev > 0) return { text: "+100% vs yesterday", up: true };
    return { text: "0% vs yesterday", up: true };
  }
  const percent = Math.round(((todayRev - yesterdayRev) / yesterdayRev) * 100);
  const sign = percent >= 0 ? '+' : '';
  return { text: `${sign}${percent}% vs yesterday`, up: percent >= 0 };
};

export const playAlertSound = () => {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, audioCtx.currentTime);
    gainNode.gain.setValueAtTime(0.1, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.5);
    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    oscillator.start();
    oscillator.stop(audioCtx.currentTime + 0.5);
  } catch (e) {
    console.warn("Audio Context not allowed or supported", e);
  }
};
