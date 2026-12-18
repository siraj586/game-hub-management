/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { hasAnyPermission, isOwnerUser } from '../utils/permissions';
import {
  defaultCurrencySettings,
  formatCurrencyAmount,
  getBaseCurrency,
  getComparisonCurrency,
} from '../utils/currency';
import { buildSalePayloadItems } from '../utils/cafe';

const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);
const UNAUTHORIZED_MESSAGE = 'ليس لديك صلاحية لتنفيذ هذه العملية';

// Setup Axios
// Development talks to runserver on :8000. The built app is served by Django
// itself, so it uses the same address it was opened from (works on the LAN too).
axios.defaults.baseURL =
  import.meta.env.VITE_API_URL || (import.meta.env.PROD ? '/api' : 'http://127.0.0.1:8000/api');

const normalizeSession = (session) => ({
  ...session,
  startTime: session.startTime || session.start_time || null,
  endTime: session.endTime || session.end_time || null,
  stationId: session.stationId || session.station_id || session.resource_code || session.resourceId || null,
  resourceId: session.resourceId || session.resource_id || session.stationId || session.station_id || null,
  sessionType: session.sessionType || session.session_type || null,
  deviceType: session.deviceType || session.device_type || null,
  pricePerHour: session.pricePerHour ?? session.price_per_hour ?? 0,
  fixedPrice: session.fixedPrice ?? session.fixed_price ?? 0,
  totalCost: session.totalCost ?? session.total_cost ?? 0,
  ordersCost: session.ordersCost ?? session.orders_cost ?? 0,
  durationMinutes: session.durationMinutes ?? session.duration_minutes ?? 0,
  liveCost: session.liveCost ?? session.live_cost ?? session.totalCost ?? session.total_cost ?? 0,
  elapsedTime: session.elapsedTime ?? session.elapsed_time ?? session.durationMinutes ?? session.duration_minutes ?? 0,
  effectiveRate: session.effectiveRate ?? session.effective_rate ?? session.pricePerHour ?? session.price_per_hour ?? 0,
  finalTotal: session.finalTotal ?? session.final_total ?? session.totalCost ?? session.total_cost ?? 0,
  pausedDuration: session.pausedDuration ?? session.paused_duration ?? 0,
  paymentMethod: session.paymentMethod ?? session.payment_method ?? 'CASH',
  plannedEndTime: session.plannedEndTime || session.planned_end_time || null,
  isPaused: session.isPaused ?? session.is_paused ?? false,
  lastPauseTime: session.lastPauseTime || session.last_pause_time || null,
  pricingTier: session.pricingTier || session.metadata?.pricing_tier || null,
  dailyNumber: session.dailyNumber ?? session.metadata?.daily_number ?? null,
  autoNameKind: session.autoNameKind ?? session.metadata?.auto_name_kind ?? null,
  groupId: session.groupId ?? session.metadata?.bulk_group?.group_id ?? null,
  groupNumber: session.groupNumber ?? session.metadata?.bulk_group?.group_number ?? null,
  groupStations: session.groupStations ?? session.metadata?.bulk_group?.stations ?? [],
  billingSegments: Array.isArray(session.billingSegments)
    ? session.billingSegments
    : (Array.isArray(session.metadata?.billing_segments) ? session.metadata.billing_segments : []),
  deviceColor: session.deviceColor || '',
  deviceCategory: session.deviceCategory || '',
});

const normalizeCafeItem = (item, currencySettings = defaultCurrencySettings) => {
  const trackStock = item.track_stock ?? item.trackStock ?? true;
  const stock = item.quantity_in_stock ?? item.stock ?? 0;
  const minStock = item.minimum_stock_level ?? item.minStock ?? 0;
  const baseCur = getBaseCurrency(currencySettings);
  const compCur = getComparisonCurrency(currencySettings);
  return {
    id: item.id,
    name: item.name,
    categoryId: typeof item.category === 'number' ? item.category : (item.categoryId ?? null),
    categoryCode: item.category_code || item.categoryCode || '',
    category: item.category_name || item.category_code || (typeof item.category === 'string' ? item.category : ''),
    price: parseFloat(item.sale_price ?? item.price ?? 0),
    cost_price: parseFloat(item.cost_price) || 0,
    local_price: item.local_sale_price !== null && item.local_sale_price !== undefined ? parseFloat(item.local_sale_price) : null,
    local_cost_price: item.local_cost_price !== null && item.local_cost_price !== undefined ? parseFloat(item.local_cost_price) : null,
    local_currency_code: compCur,
    original_price_currency: item.original_price_currency || baseCur,
    original_price_amount: item.original_price_amount,
    original_cost_currency: item.original_cost_currency || baseCur,
    original_cost_amount: item.original_cost_amount,
    stock,
    minStock,
    trackStock: Boolean(trackStock),
    lowStock: trackStock ? (item.is_low_stock ?? item.lowStock ?? (stock <= minStock)) : false,
    isActive: item.is_active ?? item.isActive ?? true,
  };
};

const normalizeResourceUnit = (unit) => ({
  id: unit.id,
  code: unit.code,
  displayName: unit.display_name || unit.code,
  resourceType: unit.resource_type,
  status: unit.status || 'ACTIVE',
  isStopped: unit.is_stopped ?? unit.status === 'STOPPED',
  statusLabel: unit.status_label || (unit.status === 'STOPPED' ? 'Stopped' : 'Working'),
});

const setupStorageKey = (userId) => `gamehub_setup_complete_${userId}`;
const readSetupComplete = (userId) =>
  userId
    ? localStorage.getItem(setupStorageKey(userId)) === 'true' ||
      localStorage.getItem('gamehub_setup_complete') === 'true'
    : false;

const rememberRecentUser = (username) => {
  if (!username) return;
  const key = 'gamehub_recent_users';
  const list = JSON.parse(localStorage.getItem(key) || '[]').filter(
    (u) => u.toLowerCase() !== username.toLowerCase()
  );
  list.unshift(username);
  localStorage.setItem(key, JSON.stringify(list.slice(0, 5)));
};

/** Wipe browser-side session data (tokens, setup flags, cached names). */
export const clearLocalAppData = ({ keepPreferences = true } = {}) => {
  Object.keys(localStorage).forEach((key) => {
    // Preserve per-user setup completion flags so logout doesn't remove
    // the client-side marker (server-side initialization is authoritative).
    if (key.startsWith('gamehub_setup_complete_')) return;
    if (!key.startsWith('gamehub_') && key !== 'gamehub_setup_complete') return;
    if (keepPreferences && key === 'gamehub_language') return;
    localStorage.removeItem(key);
  });
  // keep the legacy single key if present; do not force-remove it here
  delete axios.defaults.headers.common['Authorization'];
};

const apiErrorMessage = (error, fallback = 'Something went wrong') => {
  if (error?.response?.status === 403) return UNAUTHORIZED_MESSAGE;
  const data = error?.response?.data;
  if (!data) return fallback;
  if (typeof data === 'string') return data;
  if (data.error) return data.error;
  if (data.detail) return data.detail;
  const firstFieldError = Object.values(data)[0];
  if (Array.isArray(firstFieldError) && typeof firstFieldError[0] === 'string') return firstFieldError[0];
  if (typeof firstFieldError === 'string') return firstFieldError;
  return JSON.stringify(data);
};

const getListResults = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.results)) return payload.results;
  return [];
};

const fetchList = async (url, config = {}) => {
  const response = await axios.get(url, config);
  return getListResults(response.data);
};

const AppDialog = ({ dialog, onResolve, t }) => {
  useEffect(() => {
    if (!dialog) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onResolve(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dialog, onResolve]);

  if (!dialog) return null;

  const isDanger = dialog.variant === 'danger';
  const iconClass = isDanger
    ? 'fa-triangle-exclamation text-red-500 bg-red-500/10'
    : 'fa-circle-info text-indigo-500 bg-indigo-500/10';
  const confirmClass = isDanger
    ? 'bg-red-600 hover:bg-red-700 focus:ring-red-500/40'
    : 'bg-indigo-600 hover:bg-indigo-700 focus:ring-indigo-500/40';

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-3">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-dialog-title"
        className="w-full max-w-md rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-2xl overflow-hidden animate-fade-in-up"
      >
        <div className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className={`shrink-0 w-11 h-11 rounded-xl flex items-center justify-center ${iconClass}`}>
              <i className={`fas ${isDanger ? 'fa-triangle-exclamation' : 'fa-circle-info'} text-xl`} />
            </span>
            <div className="min-w-0">
              <h2 id="app-dialog-title" className="text-lg font-black dark:text-white text-gray-900">
                {dialog.title}
              </h2>
              <p className="mt-2 text-sm leading-6 dark:text-gray-300 text-gray-600 whitespace-pre-line">
                {dialog.message}
              </p>
            </div>
          </div>
        </div>
        <div className="px-5 sm:px-6 py-4 bg-gray-50 dark:bg-gray-950/70 border-t border-gray-200 dark:border-gray-800 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          {dialog.type === 'confirm' && (
            <button
              type="button"
              onClick={() => onResolve(false)}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-bold dark:text-gray-200 text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition"
            >
              {dialog.cancelText || t('dialog_cancel')}
            </button>
          )}
          <button
            type="button"
            autoFocus
            onClick={() => onResolve(true)}
            className={`w-full sm:w-auto px-5 py-2.5 rounded-xl text-white text-sm font-black transition focus:outline-none focus:ring-4 ${confirmClass}`}
          >
            {dialog.confirmText || t('dialog_ok')}
          </button>
        </div>
      </div>
    </div>
  );
};

const translations = {
  en: {
    session_expired_relogin: "Your session ended. Please sign in again.",
    change_password_title: "Change password",
    current_password_wrong: "The current password is incorrect.",
    password_changed_stay_logged_in: "Password changed. You are still signed in on this device.",
    pw_rule_length: "At least 8 characters",
    pw_rule_not_numeric: "Not numbers only",
    pw_rule_not_username: "Different from the username",
    pw_rule_match: "Both passwords match",
    pw_not_strong_enough: "The password does not meet the rules below.",
    password_reset_logs_user_out: "Saving signs this user out; they must log in with the new password.",
    edit_account: "Edit account",
    edit_own_from_profile: "Change your own name and password from My Profile (top bar).",
    controllers_2: "1–2 pads",
    controllers_3: "3 pads",
    controllers_4: "4 pads",
    tier_std_3p: "Standard · 3 pads",
    tier_std_4p: "Standard · 4 pads",
    tier_vip: "VIP",
    tier_vip_3p: "VIP · 3 pads",
    tier_vip_4p: "VIP · 4 pads",
    tier_not_priced: "Not priced",
    current_pricing: "Current pricing",
    base_price_from_above: "This is the device base price field.",
    pricing_tiers_hint_simple: "The base price is the standard rate. Enable VIP to give it its own price.",
    new_product: "New product",
    edit_product: "Edit product",
    add_product: "Add product",
    update_stock: "Update stock",
    item_type: "Item type",
    type_tracked: "Stock item",
    type_tracked_hint: "Cans, snacks… quantity goes down with every sale.",
    type_made_to_order: "Made to order",
    type_made_to_order_hint: "Coffee, tea… sale price only, always available.",
    quantity_available: "Quantity",
    profit_per_unit: "Profit per unit",
    sale_price_required: "Enter a sale price.",
    unsaved_changes: "Unsaved changes",
    all_changes_saved: "No changes",
    nothing_entered_yet: "Fill in the product",
    discard_changes: "Discard",
    discard_changes_question: "Close without saving your changes?",
    item_saved: "{item} saved.",
    inventory_empty: "No products yet.",
    min_short: "min",
    actions_label: "Actions",
    income_today: "Income Today",
    net_profit: "Net Profit",
    live_gamers: "Live Gamers",
    stations_active: "Stations Active",
    start_session: "START SESSION",
    live_session_monitor: "LIVE SESSION MONITOR",
    settings: "Settings",
    daily_report: "Daily Report",
    logout: "Logout",
    cafe_panel_title: "CAFE & EXTRAS",
    add: "Add",
    stock: "Stock",
    session_history: "SESSION HISTORY",
    today: "Today",
    all_time: "All Time",
    customer: "Customer",
    type: "Type",
    time: "Time",
    duration: "Duration",
    total: "Total",
    actions: "Actions",
    pause: "Pause",
    resume: "Resume",
    end_pay: "End & Pay",
    after_inventory: "After inventory costs",
    after_monthly_expenses: "After inventory and monthly expenses",
    monthly_expenses: "Monthly Expenses",
    deducted_from_profit: "Deducted from monthly profit",
    sales_capital: "Sales Capital",
    standalone_sales_cost: "Standalone sales inventory cost",
    sales: "Sales",
    sessions: "Sessions",
    revenue: "Revenue",
    capital: "Capital",
    profit: "Profit",
    date: "Date",
    daily_reference: "Daily Reference",
    daily_reference_hint: "Click any day to review exact sessions and sales.",
    selected_day_details: "Selected Day Details",
    session_details: "Session Details",
    sales_details: "Sales Details",
    products: "Products",
    user: "User",
    no_data_available: "No data available.",
    no_sales_for_day: "No sales for this day.",
    today_rate: "today's rate",
    unknown_txn_excluded: "{count} unknown txn excluded",
    unknown_txns_excluded: "{count} unknown txns excluded",
    usd_received: "USD received",
    actual_received_label: "Actually received",
    estimated_today_rate_label: "Estimate at today's rate",
    estimate_disclaimer: "This is an approximation, not real cash — it changes when the exchange rate changes",
    syrian_pound: "Syrian Pound",
    lebanese_pound: "Lebanese Pound",
    paid_in: "Paid in",
    unknown_currency: "Unknown currency",
    currently_active: "Currently active",
    total_capacity: "Total capacity",
    no_active: "No active gaming sessions. Start a new session!",
    customer_name: "Customer Name",
    device_type: "Device Type",
    station: "Station",
    prepaid: "Prepaid",
    postpaid: "Postpaid",
    price_hr: "Price/Hr",
    hrs: "Hrs",
    fixed_cost: "Fixed Cost",
    play_cost: "Play Cost",
    cafe_orders: "Cafe Orders",
    search: "Search sessions...",
    receipt: "Receipt",
    no_devices_configured: "No gaming devices configured.",
    add_devices_settings: "Add some in Settings to start a session.",
    select_device_station: "Please select a device type and station.",
    price_must_be_positive: "Price must be >= 0",
    duration_must_be_positive: "Duration must be > 0",
    is_already_occupied: "is already occupied!",
    leave_blank_auto_number: "Leave blank for auto-numbering",
    price_edit_settings_only: "Price can only be edited from Settings",
    price_per_game: "Price Per Game",
    strategy: "Strategy",
    quick_sell: "Quick Sell",
    add_order_to_session: "Add order to session:",
    select_active_session: "-- Select Active Session --",
    no_cafe_items: "No cafe items configured. Add them from Sales > Inventory.",
    nav_inventory: "Inventory",
    inventory_subtitle: "Manage cafe items, prices, stock, and low-stock alerts",
    item_name: "Item name",
    sale_price: "Sale price",
    cost_price: "Cost price",
    min_stock: "Min stock",
    add_item: "Add item",
    delete_item: "Delete item",
    save_inventory: "Save inventory",
    low_stock: "Low stock",
    inactive: "Inactive",
    inventory_search_placeholder: "Search items...",
    inventory_status: "Status",
    inventory_value: "Value",
    inventory_all: "All",
    item_details: "Item Details",
    activate_item: "Activate",
    deactivate_item: "Deactivate",
    select_item_to_edit: "Select an item to edit.",
    no_inventory_matches: "No inventory items match this filter.",
    paused: "PAUSED",
    open_time: "OPEN TIME",
    est_total: "Est. Total",
    end_session: "End Session",
    view_only: "View Only",
    recent_activity: "Recent Activity",
    total_sessions: "total sessions",
    no_completed_sessions: "No completed sessions yet",
    start_end: "Start/End",
    earnings: "Earnings",
    action: "Action",
    s_id: "S-ID",
    nav_sessions: "Sessions",
    nav_sales: "POS Sale",
    nav_analytics: "Analytics",
    nav_settings: "Settings",
    add_buffet_to_session: "Add buffet item",
    buffet: "Buffet",
    tap_session_for_buffet: "Tap the buffet button on a session to add items",
    analytics_subtitle: "Revenue and occupancy overview",
    analytics_period: "Analytics Period",
    yesterday: "Yesterday",
    this_week: "This Week",
    this_month: "This Month",
    custom_range: "Custom Range",
    date_from: "From Date",
    date_to: "To Date",
    sales_page_subtitle: "Sell cafe items and manage simple stock in one place",
    cart: "Cart",
    cart_empty: "Cart is empty",
    complete_sale: "Complete sale",
    sales_tab_today: "Sales & refunds",
    sales_day: "Day",
    no_sales_day: "No sales on this day.",
    no_sales_today: "No sales yet today.",
    sales_load_failed: "Could not load today's sales.",
    refund: "Refund",
    refund_sale_title: "Refund from sale #{id}",
    refund_sold: "Sold {n}",
    refund_already: "{n} already returned",
    refund_restock: "Back to stock",
    refund_reason: "Reason (optional)",
    refund_amount: "Give back to the customer",
    refund_confirm: "Confirm refund",
    refund_none_selected: "Choose at least one item to return.",
    refund_done: "Refund recorded. Give the customer {amount}.",
    refund_failed: "Refund failed.",
    refund_partial_badge: "Partly refunded",
    refund_full_badge: "Refunded",
    refund_badge: "Refund of #{id}",
    refund_history: "Refunds",
    perm_can_refund_sale: "Refund sales",
    close: "Close",
    currency_calculator: "Currency Calculator",
    exchange_rate: "Exchange Rate",
    converted_amount: "Converted Amount",
    amount: "Amount",
    from_currency: "From",
    to_currency: "To",
    configured_rate: "Configured rate",
    analytics_money_hint: "All accounts are recorded in your hall's base currency. Conversion is shown for comparison only.",
    swap_currencies: "Swap currencies",
    exchange_rate_instruction: "Optional reference rate used strictly for approximate comparison and the currency calculator.",
    local_currency_disabled: "Enable a reference exchange rate here to compare figures in the other currency.",
    base_currency_label: "Base Currency",
    choose_base_currency: "Choose Hall Base Currency",
    choose_base_currency_hint: "All device prices, café items, sessions, receipts, and reports will be calculated and stored in this single currency.",
    base_currency_usd_title: "US Dollar (USD)",
    base_currency_usd_desc: "Prices and accounts in USD",
    base_currency_syp_title: "Syrian Pound (SYP)",
    base_currency_syp_desc: "Prices and accounts in Syrian Pounds (SYP)",
    base_currency_locked_hint: "Base currency is locked because sessions or sales have already been recorded.",
    enable_comparison_rate: "Show approximate comparison in the other currency",
    comparison_only_badge: "Comparison only",
    syp_per_one_usd: "SYP per 1 USD",
    cash_received_label: "Cash Received",
    system_not_configured: "System Not Configured",
    configure_devices_hint: "Add gaming devices in settings to start sessions.",
    quick_config: "Quick Configuration",
    active: "active",
    daily_report_title: "Daily Report",
    closed_success: "Day closed successfully!",
    revenue_sessions: "Session Revenue",
    revenue_sales: "Sales Revenue",
    total_revenue: "Total Revenue",
    inventory_cost: "Inventory Cost",
    net_profit_label: "Net Profit",
    active_sessions_warning: "Warning: There were {count} active sessions when the day was closed",
    live_revenue: "Total Revenue (Live)",
    play_time: "Play Time:",
    cafe_sales: "Cafe Sales:",
    live_net_profit: "Net Profit (Live)",
    after_inventory_costs: "After deducting inventory costs",
    operational_cost: "Operational Cost:",
    product: "Product",
    sale_price_col: "Sale Price",
    current_stock: "Current Stock",
    print: "Print",
    running_sessions_warning: "{count} session(s) still running. They join the report only after they end.",
    cash_count: "Cash count",
    cash_count_hint: "Count the cash in the drawer. Leave it empty to skip.",
    expected_cash: "Expected",
    nav_reports: "Reports",
    daily_reports_title: "Daily Reports",
    daily_reports_subtitle: "Automatic daily summaries generated after midnight (00:00), ready to export.",
    auto_closed_label: "Auto (00:00)",
    report_from: "From",
    report_to: "To",
    report_date: "Date",
    closed_by: "Closed by",
    no_reports: "No reports yet. A report is created automatically for each finished day.",
    reports_load_failed: "Could not load the reports.",
    export_excel: "Excel",
    export_pdf: "PDF",
    export_failed: "Could not export the reports.",
    session_ended_alert_title: "Session time is up",
    dismiss: "Dismiss",
    hide_session_title: "Remove from Recent Activity",
    hide_session_hint: "Its revenue stays in analytics and reports. To change the amount, use Correct session instead.",
    hide_reason_label: "Reason",
    hide_session_confirm: "Remove from list",
    tab_day_backups: "Backups",
    backup_schedule_title: "Automatic Daily Backup Schedule",
    backup_schedule_hint: "Choose when the system automatically creates a daily database backup.",
    backup_schedule_enabled: "Enable automatic daily backup",
    backup_schedule_hour: "Hour (24h)",
    backup_schedule_minute: "Minute",
    backup_schedule_saved: "Backup schedule saved.",
    auto_midnight_day_badge: "Day resets at 00:00",
    backups_keep_limit: "Keeping latest {count} backups",
    filter_search: "Search...",
    filter_action: "Action",
    filter_user: "User",
    filter_all: "All",
    filter_reset: "Reset",
    previous_page: "Previous",
    next_page: "Next",
    page_of: "Page {page} of {total}",
    showing_count: "{count} records",
    last_7_days: "Last 7 days",
    last_30_days: "Last 30 days",
    action_CREATE: "Create",
    action_UPDATE: "Update",
    action_DELETE: "Delete",
    action_SECURITY: "Security",
    business_day_title: "Business day",
    business_day_hint: "Sessions ending before this hour count for the previous day. Choose a time after you close.",
    business_day_start: "Day starts at",
    business_day_saved: "Business day saved.",
    backups_title: "Backups",
    backups_hint: "One backup is made automatically each day while the app is in use. Download a copy regularly and keep it outside this PC.",
    backup_now: "Back up now",
    backup_download: "Download",
    backup_restore: "Restore",
    backup_kind_auto: "Automatic",
    backup_kind_manual: "Manual",
    "backup_kind_pre-restore": "Before a restore",
    confirm_restore: "Replace all current data with the backup from {date}? A copy of the current data is saved first.",
    no_backups: "No backups yet.",
    backup_failed: "The backup failed.",
    restore_failed: "The restore failed.",
    dialog_ok: "OK",
    dialog_cancel: "Cancel",
    dialog_notice: "Notice",
    dialog_error: "Action failed",
    dialog_confirm_title: "Confirm action",
    dialog_delete: "Delete",
    dialog_clear: "Clear",
    dialog_remove: "Remove",
    correct_session: "Correct session",
    dialog_end: "End Session",
    clear_all_activity: "Clear All",
    confirm_clear_activity: "Clear all recent activity? Sessions will be removed from this list, but analytics data is kept.",
    activity_cleared_success: "Recent activity cleared.",
    error_clearing_activity: "Error clearing recent activity",
    confirm_delete_user: "Delete user?",
    confirm_clear_logs: "Clear all logs permanently?",
    confirm_finalize_session: "Are you sure you want to end this session? This will finalize all costs.",
    confirm_end_session_now: "End this session now?",
    confirm_remove_order: "Permanently remove {item} order and restore stock?",
    confirm_remove_one_order: "Remove one {item}? {left} will stay on the bill.",
    confirm_delete_inventory_item: "Delete {item} permanently? Previous sales history will keep the item name, but this product will be removed from inventory.",
    receipt_image_error: "Could not generate receipt image.",
    no_completed_today: "No completed sessions today.",
    select_active_session_first: "Please select an active session first to add this order.",
    correction_reason_required: "Correction reason is required.",
    correction_customer_required: "Customer name is required.",
    correction_station_required: "Station code is required.",
    correction_times_required: "Start and end times are required.",
    correction_time_order_invalid: "Start time must be before end time.",
    correction_discount_invalid: "Discount must be zero or greater.",
    correction_quantity_invalid: "Order quantities must be whole numbers greater than zero.",
    inventory_item_name_required: "Every item needs a name.",
    settings_subtitle: "Manage center setup, staff, permissions, expenses, and devices.",
    system_settings: "System Settings",
    system_settings_subtitle: "Configure the center, POS money rules, monthly costs, and device availability.",
    tab_system_pos: "System & POS",
    tab_manage_staff: "Manage Staff",
    tab_audit_logs: "Audit Logs",
    settings_empty_devices_title: "Start by adding the game center devices.",
    settings_empty_devices_hint: "Add PC, PlayStation, or other station types here. Cafe inventory is managed from the POS Sale page.",
    device_types: "Device Types",
    configured_play_categories: "Configured play categories",
    stations: "Stations",
    stopped_count: "{count} stopped",
    tracked_cost_types: "Tracked cost types",
    monthly_expenses_hint: "Enable the cost types you actually track, then enter values at month end.",
    active_count: "{count} active",
    expense_electricity: "Electricity",
    expense_internet: "Internet",
    expense_rent: "Rent",
    expense_salaries: "Salaries",
    expense_maintenance: "Maintenance",
    expense_other: "Other",
    month: "Month",
    notes: "Notes",
    gaming_devices: "Gaming Devices",
    gaming_devices_hint: "Define station groups, pricing, and simple active/stopped availability.",
    add_device: "Add Device",
    new_device: "New Device",
    device_type_fallback: "Device Type",
    remove_device_type: "Remove device type",
    display_name: "Display Name",
    prefix: "Prefix",
    count: "Count",
    base_price: "Base Price",
    pricing_strategy: "Pricing Strategy",
    hourly_rate: "Hourly Rate",
    fixed_price: "Fixed Price",
    per_game: "Per Game",
    station_status: "Station Status",
    stopped: "Stopped",
    working: "Working",
    save_changes: "Save Changes",
    edit_profile: "Edit Profile",
    my_profile: "My Profile",
    profile_subtitle: "Update your account details and password.",
    email: "Email",
    email_optional: "Email (optional)",
    current_password: "Current Password",
    new_password: "New Password",
    confirm_new_password: "Confirm New Password",
    leave_blank_to_keep_password: "Leave blank to keep your current password",
    current_password_required_hint: "Required to change your username or password",
    shop_name_label: "Shop / Center Name",
    passwords_do_not_match: "New passwords do not match.",
    profile_updated_success: "Profile updated successfully.",
    settings_devices_required: "All fields must be filled out for devices.",
    settings_duplicate_device: "Device ID \"{id}\" is duplicated.",
    staff_accounts_permissions: "Staff Accounts & Permissions",
    add_staff_user: "Add Staff User",
    cancel: "Cancel",
    username: "Username",
    password: "Password",
    create_staff_user: "Create Staff User",
    saving: "Saving...",
    save_permissions: "Save Permissions",
    owner_full_access: "Owner accounts always have full access.",
    role_owner: "Owner",
    role_staff: "Staff",
    perm_group_sessions: "Sessions",
    perm_group_orders_pos: "Orders & POS",
    perm_group_reports_inventory: "Reports & Inventory",
    perm_can_start_session: "Start sessions",
    perm_can_pause_session: "Pause sessions",
    perm_can_resume_session: "Resume sessions",
    perm_can_end_session: "End sessions",
    perm_can_add_session_order: "Add session orders",
    perm_can_remove_session_order: "Remove session orders",
    perm_can_create_standalone_sale: "Create standalone sales",
    perm_can_apply_discount: "Apply discounts",
    perm_can_view_shift_report: "View shift reports",
    perm_can_manage_inventory: "Manage inventory",
    perm_can_update_stock: "Update stock",
    perm_can_view_audit_logs: "View audit logs",
    system_activity_logs: "System Activity Logs",
    clear_all_logs: "Clear All Logs",
    log_time: "Time",
    log_user: "User",
    log_resource: "Resource",
    log_changes: "Changes",
    no_activity_logs: "No activity logs found.",
    audit_logs_hint: "Logs generated automatically whenever pricing or critical settings are updated. Only Owner can clear these logs.",
    setup_step_devices: "Devices",
    setup_step_settings: "Settings",
    setup_step_services: "Services",
    setup_step_done: "Done",
    setup_device_title: "What is your shop name and what devices do you have?",
    setup_device_subtitle: "Enter your shop name to appear in the system and receipts, then add all your gaming stations.",
    shop_hall_name: "Shop / Hall Name",
    short_id: "Short ID",
    station_prefix: "Station Prefix",
    next_services: "Next: Services",
    setup_shop_required: "Please enter your shop name.",
    setup_device_required: "Add at least one device to continue.",
    setup_fill_device_fields: "Fill all device fields.",
    setup_duplicate_id: "Duplicate ID: \"{id}\"",
    core_settings: "Core Settings",
    core_settings_subtitle: "Set currency and optional monthly expense categories. You can edit these later.",
    enable_local_currency: "Enable reference exchange rate for comparison only",
    currency: "Currency",
    currency_name: "Currency Name",
    local_units_per_usd: "SYP per 1 USD (Reference Rate)",
    monthly_expense_categories: "Monthly Expense Categories",
    local_currency_required: "Local currency code and name are required.",
    exchange_rate_required: "Exchange rate must be greater than 0.",
    back: "Back",
    cafe_services: "Cafe & Services",
    cafe_services_subtitle: "Add drinks, snacks, or any extras you sell. You can skip this if you don't have a cafe.",
    sale_price_short: "Sale",
    cost_price_short: "Cost",
    stock_quantity: "Stock Quantity",
    minimum_stock: "Minimum Stock",
    no_items_yet: "No items yet. Add some or skip to continue.",
    finish_setup: "Finish Setup",
    setup_item_name_required: "All items need a name.",
    setup_price_nonnegative: "Prices must be 0 or more.",
    setup_stock_nonnegative: "Stock values must be 0 or more.",
    setup_done_title: "You're all set!",
    setup_done_summary: "Your hall is configured with {devices} device types and {items} cafe items. You can always change these from Settings.",
    go_dashboard: "Go to Dashboard",
    access_denied: "Access Denied",
    setup_admin_only: "Only administrators can access the setup wizard.",
    return_to_app: "Return to App",
    initial_setup: "Initial Setup",
    initial_setup_subtitle: "Initial Setup - takes less than a minute",
    extend_time: "Extend Time",
    extend_session_title: "Extend Prepaid Session",
    extend_by_hours: "By Hours",
    extend_by_amount: "By Amount",
    additional_hours: "Additional Hours",
    additional_amount: "Additional Amount",
    quick_extend: "Quick Add",
    confirm_extend: "Extend Session",
    convert_to_open: "Convert to Open",
    confirm_convert_to_open: "Convert this prepaid session to open-time (postpaid)? Billing will continue by actual play time until checkout.",
    transfer_station: "Transfer Station",
    transfer_session_title: "Transfer to Another Station",
    current_station: "Current Station",
    target_station: "Target Station",
    transfer_reason_optional: "Reason (optional)",
    transfer_reason_placeholder: "e.g. Controller issue, player switched to VIP...",
    price_change_notice: "Hourly rate will change from {old} to {new}.",
    no_available_stations: "No other active available stations right now.",
    confirm_transfer: "Confirm Transfer",
    added_cost_preview: "Added play cost",
    added_time_preview: "Added play time",
    pricing_tiers: "Session prices",
    pricing_tiers_hint: "The base price covers 1–2 controllers. Leave a cell empty if you do not offer it.",
    standard_rate: "Standard",
    pricing_mode: "Pricing Mode",
    tier_label: "Mode Name",
    tier_price: "Price",
    add_tier_multi: "+ Multi (4P)",
    add_tier_vip: "+ VIP",
    add_tier_custom: "+ Custom Mode",
    tier_label_required: "All pricing modes must have a name and a valid non-negative price.",
    change_pricing_tier: "Change Pricing Mode",
    tiers_count: "+{count} modes",
    extend_half_hour: "30 mins",
    extend_one_hour: "1 hour",
    extend_one_half_hour: "1.5 hours",
    extend_two_hours: "2 hours",
    extend_three_hours: "3 hours",
    session_segments: "Transfer & Billing Breakdown",
    transferred_badge: "Transferred",
    current_segment: "Current",
    session_card_color: "Session Card Color",
    color_auto: "Auto",
    enable_multi_4p: "4 Controllers (Multi 4P)",
    enable_vip_mode: "VIP Mode",
    custom_pricing_modes: "Extra Custom Modes",
    next_settings: "Next: Settings",
    setup_shop_placeholder: "e.g. Matrix Gaming Lounge",
    setup_device_name_placeholder: "e.g. PlayStation 5",
    setup_item_placeholder: "e.g. Coffee",
    syp_option: "SYP - Syrian Pound",
    lbp_option: "LBP - Lebanese Pound",
    gdrive_sync_title: "External Backup",
    gdrive_sync_hint: "Choose a folder on a USB stick, an external disk, or a Google Drive folder. Every daily and manual backup is copied there automatically, so the data survives if this PC's disk fails.",
    gdrive_folder_path: "Backup folder path",
    gdrive_folder_placeholder: "e.g. E:\\GameHub-Backups",
    gdrive_detected: "Detected Google Drive folders on this PC:",
    gdrive_save: "Save Folder",
    gdrive_sync_now: "Sync Now",
    gdrive_disable: "Disable Sync",
    gdrive_saved: "Backup sync folder saved successfully.",
    gdrive_synced: "Latest backup synced to folder successfully.",
    gdrive_disabled: "External backup sync disabled.",
    gdrive_last_sync: "Last synced",
    gdrive_auto_detect: "Auto-Detect Drive",
    gdrive_auto_active: "Auto-Detected",
    gdrive_auto_found: "Google Drive folder detected and enabled automatically!",
    gdrive_not_found: "No Google Drive Desktop folder was found on this PC. You can enter a folder path manually.",
    device_category: "Device Category",
    cat_PC: "PC / Computer",
    cat_CONSOLE: "PlayStation / Console",
    cat_TABLE: "Billiards / Table",
    cat_OTHER: "Other",
    single_session_mode: "Single Station",
    bulk_session_mode: "Multiple Stations",
    select_stations: "Select Stations",
    select_all_available: "Select All Available",
    clear_selection: "Clear",
    select_at_least_one_station: "Please select at least one available station.",
    start_n_sessions: "START {count} SESSIONS",
    group_customer_name: "Group / Customer Name",
    preset_add_pc: "+ Gaming PC",
    preset_add_ps: "+ PlayStation",
    preset_add_billiards: "+ Billiards",
    session_label_prefix: "Session",
    group_session_label: "Group Session",
    specific_day: "Specific Day",
    analytics_source: "Filter By",
    source_all: "Sessions & Sales",
    source_sessions: "Sessions Only",
    source_sales: "Sales Only",
    select_day: "Select Day",
    perm_can_add_custom_item: "Add custom / unlisted items",
    item_mode: "Stock Mode",
    tracked_stock: "Tracked Stock",
    made_to_order: "Made to Order",
    made_to_order_hint: "Price only — always available without stock limits or per-cup cost. Its revenue is tracked separately in Analytics.",
    category: "Category",
    all_categories: "All",
    menu_categories: "Menu Categories",
    add_category: "Add Category",
    category_name_placeholder: "e.g. Hot Drinks, Snacks, Shisha...",
    preset_cat_hot: "Hot Drinks",
    preset_cat_cold: "Cold Drinks",
    preset_cat_food: "Food & Snacks",
    preset_cat_shisha: "Shisha",
    delete_category: "Delete category",
    confirm_delete_category: "Delete category \"{name}\"?",
    custom_item: "Custom Item",
    add_custom_item: "+ Custom Item",
    custom_item_name: "Item Name",
    custom_item_placeholder: "e.g. Special Coffee, Outside Order...",
    custom_item_price: "Price",
    custom_item_cost: "Est. Cost (optional)",
    add_to_order: "Add to Session",
    add_to_cart: "Add to Cart",
    order_note_optional: "Optional Note",
    order_note_placeholder: "e.g. Medium sugar, no ice...",
    open_stock_short: "Made to order",
    settings_duplicate_prefix: "Duplicate station prefix \"{prefix}\". Each device type needs a unique prefix.",
    group_active_stations: "{count} active",
    group_ended_stations: "{count} ended",
    group_total: "Group Total",
    group_add_station: "Add Station",
    add_station_to_group_title: "Add Station to Group Session",
    group_remove_station: "Remove from Group",
    confirm_remove_group_station: "Remove station {station} from this group session? Any tracked orders on it will be restored to stock.",
    group_pause_all: "Pause All",
    group_resume_all: "Resume All",
    group_end_all: "End & Pay Group",
    group_end_all_title: "End Group Session & Checkout",
    group_breakdown: "Per-Station Breakdown",
    station_ended_badge: "Ended",
    end_this_station: "End Station",
    direct_counter_sales: "Direct Sales",
    session_cafe_orders: "In-Session Orders",
    playtime_only_label: "Playtime Only",
    prepaid_split_total: "Total for Group",
    prepaid_split_per_station: "Per Station",
    prepaid_group_preview: "Per station: {perStation} (~{hours}h) · Group total: {total}",
    sales_breakdown_title: "Sales Breakdown: Tracked vs Made-to-Order",
    tracked_products_title: "Tracked Inventory (Packaged)",
    tracked_net_profit: "Net Profit",
    made_to_order_sales_title: "Made-to-Order Café",
    no_unit_cost_badge: "Revenue only · No per-unit cost",
    cups_orders_sold: "{count} sold",
    top_made_to_order: "Top Made-to-Order Items",
    gross_revenue: "Gross Revenue",
    no_made_to_order_sales: "No made-to-order sales in this period.",
  },
  ar: {
    session_expired_relogin: "انتهت جلستك. سجّل الدخول من جديد.",
    change_password_title: "تغيير كلمة المرور",
    current_password_wrong: "كلمة المرور الحالية غير صحيحة.",
    password_changed_stay_logged_in: "تم تغيير كلمة المرور، وما زلت مسجّلاً الدخول على هذا الجهاز.",
    pw_rule_length: "8 محارف على الأقل",
    pw_rule_not_numeric: "ليست أرقاماً فقط",
    pw_rule_not_username: "مختلفة عن اسم المستخدم",
    pw_rule_match: "كلمتا المرور متطابقتان",
    pw_not_strong_enough: "كلمة المرور لا تحقق شروط القوة.",
    password_reset_logs_user_out: "عند الحفظ يتم إخراج هذا المستخدم فوراً، وعليه الدخول بكلمة المرور الجديدة.",
    edit_account: "تعديل الحساب",
    edit_own_from_profile: "لتغيير اسمك وكلمة مرورك استخدم «ملفي الشخصي» في الشريط العلوي.",
    controllers_2: "يد أو يدتان",
    controllers_3: "3 يدات",
    controllers_4: "4 يدات",
    tier_std_3p: "عادي · 3 يدات",
    tier_std_4p: "عادي · 4 يدات",
    tier_vip: "VIP",
    tier_vip_3p: "VIP · 3 يدات",
    tier_vip_4p: "VIP · 4 يدات",
    tier_not_priced: "غير مسعّر",
    current_pricing: "التسعيرة الحالية",
    base_price_from_above: "هذا هو السعر الأساسي للجهاز.",
    pricing_tiers_hint_simple: "السعر الأساسي هو السعر العادي. فعّل VIP لتحديد سعر خاص به.",
    new_product: "منتج جديد",
    edit_product: "تعديل المنتج",
    add_product: "إضافة منتج",
    update_stock: "تحديث الكمية",
    item_type: "نوع الصنف",
    type_tracked: "صنف بمخزون",
    type_tracked_hint: "معلّبات وسناكات… تنقص الكمية مع كل بيع.",
    type_made_to_order: "تحضير فوري",
    type_made_to_order_hint: "قهوة وشاي… سعر البيع فقط ومتاح دائماً.",
    quantity_available: "الكمية",
    profit_per_unit: "الربح في القطعة",
    sale_price_required: "أدخل سعر البيع.",
    unsaved_changes: "تغييرات غير محفوظة",
    all_changes_saved: "لا توجد تغييرات",
    nothing_entered_yet: "أدخل بيانات المنتج",
    discard_changes: "تجاهل التغييرات",
    discard_changes_question: "هل تريد الإغلاق دون حفظ التغييرات؟",
    item_saved: "تم حفظ «{item}».",
    inventory_empty: "لا توجد منتجات بعد.",
    min_short: "الأدنى",
    actions_label: "إجراءات",
    income_today: "إيرادات اليوم",
    net_profit: "صافي الربح",
    live_gamers: "اللاعبين الحاليين",
    stations_active: "الأجهزة النشطة",
    start_session: "بدء جلسة جديدة",
    live_session_monitor: "مراقبة الجلسات الحالية",
    settings: "الإعدادات",
    daily_report: "التقرير اليومي",
    logout: "تسجيل الخروج",
    cafe_panel_title: "الكافيه والإضافات",
    add: "إضافة",
    stock: "المخزون",
    session_history: "سجل الجلسات",
    today: "اليوم",
    all_time: "كل الوقت",
    customer: "الزبون",
    type: "النوع",
    time: "الوقت",
    duration: "المدة",
    total: "الإجمالي",
    actions: "إجراءات",
    pause: "إيقاف",
    resume: "استئناف",
    end_pay: "إنهاء ودفع",
    after_inventory: "بعد خصم تكاليف المخزون",
    after_monthly_expenses: "بعد خصم تكاليف المخزون والمصاريف الشهرية",
    deducted_from_profit: "مخصوم من ربح الشهر",
    sales_capital: "رأس مال المبيعات",
    standalone_sales_cost: "تكلفة مخزون المبيعات المباشرة",
    sales: "المبيعات",
    sessions: "الجلسات",
    revenue: "الإيرادات",
    capital: "رأس المال",
    profit: "الربح",
    date: "التاريخ",
    daily_reference: "المرجع اليومي",
    daily_reference_hint: "اضغط على أي يوم لمراجعة الجلسات والمبيعات التفصيلية.",
    selected_day_details: "تفاصيل اليوم المحدد",
    session_details: "تفاصيل الجلسات",
    sales_details: "تفاصيل المبيعات",
    products: "المنتجات",
    user: "المستخدم",
    no_data_available: "لا توجد بيانات.",
    no_sales_for_day: "لا توجد مبيعات لهذا اليوم.",
    today_rate: "بسعر اليوم",
    unknown_txn_excluded: "{count} معاملة غير معروفة مستبعدة",
    unknown_txns_excluded: "{count} معاملات غير معروفة مستبعدة",
    usd_received: "المستلم بالدولار",
    actual_received_label: "المقبوض الفعلي",
    estimated_today_rate_label: "تقدير بسعر اليوم",
    estimate_disclaimer: "هذا تقريب فقط وليس مبلغاً مقبوضاً فعلياً — يتغير مع تغيّر سعر الصرف",
    syrian_pound: "الليرة السورية",
    lebanese_pound: "الليرة اللبنانية",
    paid_in: "دُفع بـ",
    unknown_currency: "عملة غير معروفة",
    currently_active: "نشط حالياً",
    total_capacity: "السعة الإجمالية",
    no_active: "لا يوجد جلسات نشطة. ابدأ جلسة جديدة!",
    customer_name: "اسم الزبون",
    device_type: "نوع الجهاز",
    station: "الجهاز",
    prepaid: "مسبق الدفع",
    postpaid: "مفتوح (آجل)",
    price_hr: "السعر/ساعة",
    hrs: "الساعات",
    fixed_cost: "سعر ثابت",
    play_cost: "تكلفة اللعب",
    cafe_orders: "طلبات الكافيه",
    search: "ابحث عن جلسة...",
    receipt: "إيصال",
    no_devices_configured: "لا يوجد أجهزة معرّفة.",
    add_devices_settings: "أضف أجهزة من الإعدادات للبدء.",
    select_device_station: "الرجاء اختيار نوع الجهاز والجهاز.",
    price_must_be_positive: "يجب أن يكون السعر أكبر من أو يساوي الصفر",
    duration_must_be_positive: "يجب أن تكون المدة أكبر من الصفر",
    is_already_occupied: "مشغول حالياً!",
    leave_blank_auto_number: "اتركه فارغاً لترقيم تلقائي (زبون #رقم)",
    price_edit_settings_only: "سعر السيشن لايعدل الا من الاعدادات",
    price_per_game: "السعر لكل لعبة",
    strategy: "نظام التسعير",
    quick_sell: "بيع سريع",
    add_order_to_session: "أضف طلب للجلسة:",
    select_active_session: "-- اختر جلسة نشطة --",
    no_cafe_items: "لا يوجد عناصر كافيه. أضفها من البيع > المخزون.",
    nav_inventory: "المخزون",
    inventory_subtitle: "إدارة منتجات الكافيه والأسعار والمخزون والتنبيهات",
    item_name: "اسم المنتج",
    sale_price: "سعر البيع",
    cost_price: "التكلفة",
    min_stock: "الحد الأدنى",
    add_item: "إضافة صنف",
    delete_item: "حذف الصنف",
    save_inventory: "حفظ المخزون",
    low_stock: "مخزون منخفض",
    inactive: "غير نشط",
    inventory_search_placeholder: "ابحث عن منتج...",
    inventory_status: "الحالة",
    inventory_value: "القيمة",
    inventory_all: "الكل",
    item_details: "تفاصيل الصنف",
    activate_item: "تفعيل",
    deactivate_item: "إيقاف",
    select_item_to_edit: "اختر صنفًا لتعديله.",
    no_inventory_matches: "لا توجد عناصر تطابق هذا الفلتر.",
    paused: "مؤقت",
    open_time: "وقت مفتوح",
    est_total: "المجموع المقدر",
    end_session: "إنهاء الجلسة",
    view_only: "عرض فقط",
    recent_activity: "النشاط الأخير",
    total_sessions: "إجمالي الجلسات",
    no_completed_sessions: "لا يوجد جلسات مكتملة بعد",
    start_end: "البداية/النهاية",
    earnings: "الأرباح",
    action: "إجراء",
    s_id: "الرقم",
    nav_sessions: "الجلسات",
    nav_sales: "بيع مباشر",
    nav_analytics: "الإحصائيات",
    nav_settings: "الإعدادات",
    add_buffet_to_session: "إضافة من البوفيه",
    buffet: "بوفيه",
    tap_session_for_buffet: "اضغط زر البوفيه على الجلسة لإضافة عناصر",
    analytics_subtitle: "ملخص الإيرادات والإشغال",
    analytics_period: "فترة الإحصائيات",
    yesterday: "أمس",
    this_week: "هذا الأسبوع",
    this_month: "هذا الشهر",
    custom_range: "فترة مخصصة",
    date_from: "من تاريخ",
    date_to: "إلى تاريخ",
    sales_page_subtitle: "بيع منتجات الكافيه وإدارة المخزون البسيط من نفس المكان",
    cart: "السلة",
    cart_empty: "السلة فارغة",
    complete_sale: "إتمام البيع",
    sales_tab_today: "المبيعات والمرتجعات",
    sales_day: "اليوم",
    no_sales_day: "لا توجد مبيعات في هذا اليوم.",
    no_sales_today: "لا توجد مبيعات اليوم بعد.",
    sales_load_failed: "تعذّر تحميل مبيعات اليوم.",
    refund: "إرجاع",
    refund_sale_title: "إرجاع من البيعة #{id}",
    refund_sold: "مُباع {n}",
    refund_already: "مُرجع سابقاً {n}",
    refund_restock: "إرجاع للمخزون",
    refund_reason: "السبب (اختياري)",
    refund_amount: "المبلغ المُرجع للزبون",
    refund_confirm: "تأكيد الإرجاع",
    refund_none_selected: "اختر غرضاً واحداً على الأقل لإرجاعه.",
    refund_done: "تم تسجيل الإرجاع. أعطِ الزبون {amount}.",
    refund_failed: "فشل الإرجاع.",
    refund_partial_badge: "مُرجع جزئياً",
    refund_full_badge: "مُرجع بالكامل",
    refund_badge: "إرجاع للبيعة #{id}",
    refund_history: "المرتجعات",
    perm_can_refund_sale: "إرجاع المبيعات",
    close: "إغلاق",
    currency_calculator: "حاسبة العملات",
    exchange_rate: "سعر الصرف",
    converted_amount: "القيمة المحولة",
    amount: "المبلغ",
    from_currency: "من",
    to_currency: "إلى",
    configured_rate: "السعر المعتمد",
    analytics_money_hint: "جميع الحسابات مسجلة بالعملة الأساسية للصالة. التحويل يظهر للمقارنة التقريبية فقط.",
    swap_currencies: "قلب العملات",
    exchange_rate_instruction: "سعر صرف مرجعي اختياري يُستخدم للمقارنة التقريبية وحاسبة العملات فقط ولا يؤثر على الفواتير المسجلة.",
    local_currency_disabled: "فعّل سعر الصرف المرجعي هنا لمقارنة الأرقام بالعملة الأخرى.",
    base_currency_label: "العملة الأساسية للنظام",
    choose_base_currency: "اختر العملة الأساسية للصالة",
    choose_base_currency_hint: "جميع أسعار الأجهزة والكافيه والجلسات والفواتير والتقارير ستُحسب وتُسجّل بهذه العملة فقط.",
    base_currency_usd_title: "دولار أمريكي (USD)",
    base_currency_usd_desc: "التسعير والمحاسبة بالدولار الأمريكي",
    base_currency_syp_title: "ليرة سورية (SYP)",
    base_currency_syp_desc: "التسعير والمحاسبة بالليرة السورية",
    base_currency_locked_hint: "العملة الأساسية مقفلة لوجود جلسات أو مبيعات مسجلة مسبقاً لحماية دقة الحسابات.",
    enable_comparison_rate: "تفعيل سعر الصرف للمقارنة بالعملة الأخرى فقط",
    comparison_only_badge: "للمقارنة فقط",
    syp_per_one_usd: "قيمة 1 دولار بالليرة السورية",
    cash_received_label: "الكاش المستلم",
    system_not_configured: "النظام غير مُعدّ",
    configure_devices_hint: "أضف الأجهزة من الإعدادات لبدء الجلسات.",
    quick_config: "إعداد سريع",
    active: "نشط",
    daily_report_title: "التقرير اليومي",
    closed_success: "تم إغلاق اليوم بنجاح!",
    revenue_sessions: "إيرادات الجلسات",
    revenue_sales: "إيرادات المبيعات",
    total_revenue: "إجمالي الإيرادات",
    inventory_cost: "تكلفة المخزون",
    net_profit_label: "صافي الربح",
    active_sessions_warning: "تنبيه: كان هناك {count} جلسة نشطة عند إغلاق اليوم",
    live_revenue: "إجمالي الإيرادات (لحظي)",
    play_time: "وقت اللعب:",
    cafe_sales: "مبيعات الكافيه:",
    live_net_profit: "صافي الربح (لحظي)",
    after_inventory_costs: "بعد خصم تكاليف المخزون",
    operational_cost: "التكلفة التشغيلية:",
    product: "المنتج",
    sale_price_col: "سعر البيع",
    current_stock: "المخزون الحالي",
    print: "طباعة",
    running_sessions_warning: "{count} جلسة لا تزال شغالة. لن تدخل التقرير إلا بعد انتهائها.",
    cash_count: "جرد الكاش",
    cash_count_hint: "عدّ المبلغ الموجود بالصندوق. اتركه فارغًا لتخطي الجرد.",
    expected_cash: "المتوقع",
    nav_reports: "التقارير",
    daily_reports_title: "التقارير اليومية",
    daily_reports_subtitle: "ملخصات تلقائية لكل يوم بعد الساعة 12:00 ليلاً، جاهزة للتصدير.",
    auto_closed_label: "تلقائي (00:00)",
    report_from: "من",
    report_to: "إلى",
    report_date: "التاريخ",
    closed_by: "أغلقه",
    no_reports: "لا توجد تقارير بعد. يتم إنشاء تقرير تلقائياً لكل يوم منتهٍ.",
    reports_load_failed: "تعذر تحميل التقارير.",
    export_excel: "Excel",
    export_pdf: "PDF",
    export_failed: "تعذر تصدير التقارير.",
    session_ended_alert_title: "انتهى وقت الجلسة",
    dismiss: "إخفاء",
    hide_session_title: "إزالة من النشاط الأخير",
    hide_session_hint: "يبقى إيرادها في التحليلات والتقارير. لتغيير المبلغ استخدم تصحيح الجلسة.",
    hide_reason_label: "السبب",
    hide_session_confirm: "إزالة من القائمة",
    tab_day_backups: "النسخ الاحتياطي",
    backup_schedule_title: "توقيت النسخ الاحتياطي التلقائي",
    backup_schedule_hint: "حدد الوقت اليومي الذي يقوم فيه النظام بإنشاء نسخة احتياطية تلقائياً.",
    backup_schedule_enabled: "تفعيل النسخ الاحتياطي اليومي التلقائي",
    backup_schedule_hour: "الساعة (24)",
    backup_schedule_minute: "الدقيقة",
    backup_schedule_saved: "تم حفظ توقيت النسخ الاحتياطي.",
    auto_midnight_day_badge: "اليوم يتجدد تلقائياً 00:00",
    backups_keep_limit: "الاحتفاظ بآخر {count} نسخ فقط",
    filter_search: "بحث...",
    filter_action: "العملية",
    filter_user: "المستخدم",
    filter_all: "الكل",
    filter_reset: "إعادة ضبط",
    previous_page: "السابق",
    next_page: "التالي",
    page_of: "صفحة {page} من {total}",
    showing_count: "{count} سجل",
    last_7_days: "آخر 7 أيام",
    last_30_days: "آخر 30 يوماً",
    action_CREATE: "إضافة",
    action_UPDATE: "تعديل",
    action_DELETE: "حذف",
    action_SECURITY: "أمان",
    business_day_title: "يوم العمل",
    business_day_hint: "الجلسات التي تنتهي قبل هذه الساعة تُحسب على اليوم السابق. اختر وقتًا بعد إغلاق الصالة.",
    business_day_start: "يبدأ اليوم الساعة",
    business_day_saved: "تم حفظ يوم العمل.",
    backups_title: "النسخ الاحتياطية",
    backups_hint: "تُنشأ نسخة تلقائية كل يوم أثناء استخدام البرنامج. نزّل نسخة بانتظام واحفظها خارج هذا الجهاز.",
    backup_now: "نسخ احتياطي الآن",
    backup_download: "تنزيل",
    backup_restore: "استرجاع",
    backup_kind_auto: "تلقائية",
    backup_kind_manual: "يدوية",
    "backup_kind_pre-restore": "قبل الاسترجاع",
    confirm_restore: "هل تريد استبدال كل البيانات الحالية بنسخة {date}؟ سيتم حفظ نسخة من البيانات الحالية أولًا.",
    no_backups: "لا توجد نسخ احتياطية بعد.",
    backup_failed: "فشل النسخ الاحتياطي.",
    restore_failed: "فشل الاسترجاع.",
    dialog_ok: "حسنًا",
    dialog_cancel: "إلغاء",
    dialog_notice: "تنبيه",
    dialog_error: "تعذر تنفيذ العملية",
    dialog_confirm_title: "تأكيد العملية",
    dialog_delete: "حذف",
    dialog_clear: "مسح",
    dialog_remove: "إزالة",
    correct_session: "تصحيح الجلسة",
    dialog_end: "إنهاء الجلسة",
    clear_all_activity: "مسح الكل",
    confirm_clear_activity: "هل تريد مسح كل النشاط الأخير؟ ستختفي الجلسات من هذه القائمة مع الاحتفاظ ببيانات التحليلات.",
    activity_cleared_success: "تم مسح النشاط الأخير.",
    error_clearing_activity: "حدث خطأ أثناء المسح",
    confirm_delete_user: "هل تريد حذف المستخدم؟",
    confirm_clear_logs: "هل تريد مسح كل السجلات نهائيًا؟",
    confirm_finalize_session: "هل أنت متأكد من إنهاء هذه الجلسة؟ سيتم تثبيت كل التكاليف.",
    confirm_end_session_now: "هل تريد إنهاء هذه الجلسة الآن؟",
    confirm_remove_order: "هل تريد إزالة طلب {item} نهائيًا وإرجاع الكمية إلى المخزون؟",
    confirm_remove_one_order: "إزالة واحدة من {item}؟ سيبقى {left} على الفاتورة.",
    confirm_delete_inventory_item: "هل تريد حذف {item} نهائيًا؟ سيبقى اسم الصنف في المبيعات السابقة، لكن ستتم إزالته من المخزون.",
    receipt_image_error: "تعذر إنشاء صورة الإيصال.",
    no_completed_today: "لا توجد جلسات مكتملة اليوم.",
    select_active_session_first: "يرجى اختيار جلسة نشطة أولًا لإضافة هذا الطلب.",
    correction_reason_required: "سبب التصحيح مطلوب.",
    inventory_item_name_required: "كل عنصر يحتاج اسمًا.",
    settings_subtitle: "إدارة إعدادات الصالة والموظفين والصلاحيات والمصاريف والأجهزة.",
    system_settings: "إعدادات النظام",
    system_settings_subtitle: "ضبط الصالة وقواعد البيع والمصاريف الشهرية وتوفر الأجهزة.",
    tab_system_pos: "النظام والبيع",
    tab_manage_staff: "إدارة الموظفين",
    tab_audit_logs: "سجل النشاطات",
    settings_empty_devices_title: "ابدأ بإضافة أجهزة مركز الألعاب.",
    settings_empty_devices_hint: "أضف أجهزة الكمبيوتر أو البلايستيشن أو أي نوع محطات آخر هنا. تتم إدارة مخزون الكافيه من صفحة البيع.",
    device_types: "أنواع الأجهزة",
    configured_play_categories: "فئات اللعب المعرّفة",
    stations: "المحطات",
    stopped_count: "{count} متوقفة",
    tracked_cost_types: "أنواع التكاليف المتابعة",
    monthly_expenses_hint: "فعّل أنواع التكاليف التي تتابعها فعليًا، ثم أدخل قيمها عند نهاية الشهر.",
    active_count: "{count} مفعّل",
    expense_electricity: "الكهرباء",
    expense_internet: "الإنترنت",
    expense_rent: "الإيجار",
    expense_salaries: "الرواتب",
    expense_maintenance: "الصيانة",
    expense_other: "أخرى",
    month: "الشهر",
    notes: "ملاحظات",
    gaming_devices: "أجهزة الألعاب",
    gaming_devices_hint: "عرّف مجموعات المحطات والتسعير وحالة التوفر بشكل بسيط.",
    add_device: "إضافة جهاز",
    new_device: "جهاز جديد",
    device_type_fallback: "نوع الجهاز",
    remove_device_type: "حذف نوع الجهاز",
    display_name: "الاسم الظاهر",
    prefix: "البادئة",
    count: "العدد",
    base_price: "السعر الأساسي",
    pricing_strategy: "نظام التسعير",
    hourly_rate: "سعر بالساعة",
    fixed_price: "سعر ثابت",
    per_game: "لكل لعبة",
    station_status: "حالة المحطة",
    stopped: "متوقف",
    working: "يعمل",
    save_changes: "حفظ التغييرات",
    edit_profile: "تعديل الملف الشخصي",
    my_profile: "ملفي الشخصي",
    profile_subtitle: "تحديث بيانات حسابك وكلمة المرور.",
    email: "البريد الإلكتروني",
    email_optional: "البريد الإلكتروني (اختياري)",
    current_password: "كلمة المرور الحالية",
    new_password: "كلمة المرور الجديدة",
    confirm_new_password: "تأكيد كلمة المرور الجديدة",
    leave_blank_to_keep_password: "اتركه فارغاً للاحتفاظ بكلمة المرور الحالية",
    current_password_required_hint: "مطلوبة لتغيير اسم المستخدم أو كلمة المرور",
    shop_name_label: "اسم المتجر / المركز",
    passwords_do_not_match: "كلمتا المرور الجديدتان غير متطابقتين.",
    profile_updated_success: "تم تحديث الملف الشخصي بنجاح.",
    settings_devices_required: "يجب تعبئة جميع حقول الأجهزة.",
    settings_duplicate_device: "معرّف الجهاز \"{id}\" مكرر.",
    staff_accounts_permissions: "حسابات الموظفين والصلاحيات",
    add_staff_user: "إضافة موظف",
    cancel: "إلغاء",
    username: "اسم المستخدم",
    password: "كلمة المرور",
    create_staff_user: "إنشاء حساب موظف",
    saving: "جار الحفظ...",
    save_permissions: "حفظ الصلاحيات",
    owner_full_access: "حسابات المالك لديها صلاحية كاملة دائمًا.",
    role_owner: "مالك",
    role_staff: "موظف",
    perm_group_sessions: "الجلسات",
    perm_group_orders_pos: "الطلبات والبيع",
    perm_group_reports_inventory: "التقارير والمخزون",
    perm_can_start_session: "بدء الجلسات",
    perm_can_pause_session: "إيقاف الجلسات مؤقتًا",
    perm_can_resume_session: "استئناف الجلسات",
    perm_can_end_session: "إنهاء الجلسات",
    perm_can_add_session_order: "إضافة طلبات للجلسة",
    perm_can_remove_session_order: "حذف طلبات من الجلسة",
    perm_can_create_standalone_sale: "إنشاء بيع مباشر",
    perm_can_apply_discount: "تطبيق الخصومات",
    perm_can_view_shift_report: "عرض تقارير الوردية",
    perm_can_manage_inventory: "إدارة المخزون",
    perm_can_update_stock: "تحديث الكمية",
    perm_can_view_audit_logs: "عرض سجل النشاطات",
    system_activity_logs: "سجل نشاطات النظام",
    clear_all_logs: "مسح كل السجلات",
    log_time: "الوقت",
    log_user: "المستخدم",
    log_resource: "المورد",
    log_changes: "التغييرات",
    no_activity_logs: "لا توجد سجلات نشاط.",
    audit_logs_hint: "يتم إنشاء السجلات تلقائيًا عند تحديث التسعير أو الإعدادات الحساسة. يمكن للمالك فقط مسح هذه السجلات.",
    setup_step_devices: "الأجهزة",
    setup_step_settings: "الإعدادات",
    setup_step_services: "الخدمات",
    setup_step_done: "تم",
    setup_device_title: "ما هو اسم محلك وما هي الأجهزة المتوفرة؟",
    setup_device_subtitle: "أدخل اسم المحل ليظهر في النظام والفواتير، ثم أضف كل أجهزة اللعب.",
    shop_hall_name: "اسم المحل / الصالة",
    short_id: "المعرّف المختصر",
    station_prefix: "بادئة المحطة",
    next_services: "التالي: الخدمات",
    setup_shop_required: "يرجى إدخال اسم المحل.",
    setup_device_required: "أضف جهازًا واحدًا على الأقل للمتابعة.",
    setup_fill_device_fields: "يرجى تعبئة جميع حقول الجهاز.",
    setup_duplicate_id: "المعرّف مكرر: \"{id}\"",
    core_settings: "الإعدادات الأساسية",
    core_settings_subtitle: "اضبط العملة وفئات المصاريف الشهرية الاختيارية. يمكنك تعديلها لاحقًا.",
    enable_local_currency: "تفعيل سعر صرف مرجعي للمقارنة فقط",
    currency: "العملة",
    currency_name: "اسم العملة",
    local_units_per_usd: "قيمة 1 دولار بالليرة السورية (للمقارنة)",
    monthly_expense_categories: "فئات المصاريف الشهرية",
    local_currency_required: "رمز العملة المحلية واسمها مطلوبان.",
    exchange_rate_required: "يجب أن يكون سعر الصرف أكبر من 0.",
    back: "رجوع",
    cafe_services: "الكافيه والخدمات",
    cafe_services_subtitle: "أضف المشروبات أو الوجبات أو أي إضافات تبيعها. يمكنك تخطي هذه الخطوة إذا لم يكن لديك كافيه.",
    sale_price_short: "سعر البيع",
    cost_price_short: "التكلفة",
    stock_quantity: "كمية المخزون",
    minimum_stock: "الحد الأدنى للمخزون",
    no_items_yet: "لا توجد عناصر بعد. أضف عناصر أو تخطَّ للمتابعة.",
    finish_setup: "إنهاء الإعداد",
    setup_item_name_required: "كل العناصر تحتاج اسمًا.",
    setup_price_nonnegative: "يجب أن تكون الأسعار 0 أو أكثر.",
    setup_stock_nonnegative: "يجب أن تكون قيم المخزون 0 أو أكثر.",
    setup_done_title: "كل شيء جاهز!",
    setup_done_summary: "تم إعداد الصالة مع {devices} أنواع أجهزة و {items} عناصر كافيه. يمكنك تعديل ذلك دائمًا من الإعدادات.",
    go_dashboard: "الانتقال إلى لوحة التحكم",
    access_denied: "تم رفض الوصول",
    setup_admin_only: "يمكن للمسؤولين فقط الوصول إلى معالج الإعداد.",
    return_to_app: "العودة إلى التطبيق",
    initial_setup: "الإعداد الأولي",
    initial_setup_subtitle: "الإعداد الأولي - يستغرق أقل من دقيقة",
    extend_time: "تمديد الوقت",
    extend_session_title: "تمديد جلسة مسبقة الدفع",
    extend_by_hours: "حسب الساعات",
    extend_by_amount: "حسب المبلغ",
    additional_hours: "ساعات إضافية",
    additional_amount: "مبلغ إضافي",
    quick_extend: "إضافة سريعة",
    confirm_extend: "تأكيد التمديد",
    convert_to_open: "تحويل لمفتوح",
    confirm_convert_to_open: "هل تريد تحويل هذه الجلسة إلى وقت مفتوح؟ سيستمر احتساب التكلفة حسب وقت اللعب الفعلي حتى الإنهاء.",
    transfer_station: "نقل الجهاز",
    transfer_session_title: "نقل الجلسة إلى جهاز آخر",
    current_station: "الجهاز الحالي",
    target_station: "الجهاز الجديد",
    transfer_reason_optional: "السبب (اختياري)",
    transfer_reason_placeholder: "مثلاً: عطل في اليد، طلب اللاعب التبديل إلى VIP...",
    price_change_notice: "سيتغير سعر الساعة من {old} إلى {new}.",
    no_available_stations: "لا توجد أجهزة أخرى متاحة حالياً.",
    confirm_transfer: "تأكيد النقل",
    added_cost_preview: "تكلفة اللعب المضافة",
    added_time_preview: "الوقت المضاف",
    pricing_tiers: "أسعار الجلسة",
    pricing_tiers_hint: "السعر الأساسي ليد أو يدتين. اترك الخانة فارغة إن لم تكن متوفرة.",
    standard_rate: "عادي",
    pricing_mode: "وضع التسعير",
    tier_label: "اسم الوضع",
    tier_price: "السعر",
    add_tier_multi: "+ رباعي (4 يدات)",
    add_tier_vip: "+ VIP",
    add_tier_custom: "+ وضع مخصص",
    tier_label_required: "يجب إدخال اسم وسعر صالح (0 أو أكثر) لكل وضع تسعير.",
    change_pricing_tier: "تغيير وضع التسعير",
    tiers_count: "+{count} أوضاع",
    extend_half_hour: "نصف ساعة",
    extend_one_hour: "ساعة",
    extend_one_half_hour: "ساعة ونصف",
    extend_two_hours: "ساعتان",
    extend_three_hours: "3 ساعات",
    session_segments: "تفاصيل النقل والتسعير",
    transferred_badge: "تم النقل",
    current_segment: "الحالي",
    session_card_color: "لون بطاقة الجلسة",
    color_auto: "تلقائي",
    enable_multi_4p: "وضع 4 أيدي (رباعي)",
    enable_vip_mode: "وضع VIP",
    custom_pricing_modes: "أوضاع مخصصة إضافية",
    next_settings: "التالي: الإعدادات",
    setup_shop_placeholder: "مثال: صالة ماتريكس للألعاب",
    setup_device_name_placeholder: "مثال: بلايستيشن 5",
    setup_item_placeholder: "مثال: قهوة",
    syp_option: "SYP - الليرة السورية",
    lbp_option: "LBP - الليرة اللبنانية",
    gdrive_sync_title: "النسخ الاحتياطي الخارجي",
    gdrive_sync_hint: "اختر مجلداً على فلاشة USB أو قرص خارجي أو مجلد Google Drive. كل نسخة احتياطية يومية أو يدوية تُنسخ إليه تلقائياً، فتبقى البيانات سليمة إذا تعطّل قرص هذا الكمبيوتر.",
    gdrive_folder_path: "مسار مجلد النسخ الاحتياطي",
    gdrive_folder_placeholder: "مثال: E:\\GameHub-Backups",
    gdrive_detected: "مجلدات Google Drive المكتشفة على جهازك:",
    gdrive_save: "حفظ المجلد",
    gdrive_sync_now: "مزامنة الآن",
    gdrive_disable: "إيقاف المزامنة",
    gdrive_saved: "تم حفظ مجلد المزامنة بنجاح.",
    gdrive_synced: "تمت مزامنة آخر نسخة احتياطية إلى المجلد بنجاح.",
    gdrive_disabled: "تم إيقاف المزامنة الخارجية.",
    gdrive_last_sync: "آخر مزامنة",
    gdrive_auto_detect: "اكتشاف تلقائي",
    gdrive_auto_active: "مكتشف تلقائياً",
    gdrive_auto_found: "تم اكتشاف مجلد Google Drive وتفعيل المزامنة تلقائياً!",
    gdrive_not_found: "لم يتم العثور على مجلد Google Drive Desktop على هذا الجهاز. يمكنك إدخال مسار أي مجلد يدوياً.",
    device_category: "فئة الجهاز الأساسية",
    cat_PC: "كمبيوتر (PC)",
    cat_CONSOLE: "بلايستيشن / كونسول",
    cat_TABLE: "طاولة (بلياردو / بينغ بونغ)",
    cat_OTHER: "أخرى",
    single_session_mode: "جهاز واحد",
    bulk_session_mode: "عدة أجهزة معاً",
    select_stations: "اختر الأجهزة",
    select_all_available: "تحديد كل المتاح",
    clear_selection: "إلغاء التحديد",
    select_at_least_one_station: "يرجى اختيار جهاز واحد متاح على الأقل.",
    start_n_sessions: "بدء {count} جلسات معاً",
    group_customer_name: "اسم المجموعة / الزبون",
    preset_add_pc: "+ كمبيوتر (PC)",
    preset_add_ps: "+ بلايستيشن (PS)",
    preset_add_billiards: "+ بلياردو",
    session_label_prefix: "سيشن",
    group_session_label: "جلسة جماعية",
    specific_day: "يوم محدد",
    analytics_source: "عرض البيانات",
    source_all: "الجلسات والمبيعات",
    source_sessions: "الجلسات فقط",
    source_sales: "المبيعات فقط",
    select_day: "اختر اليوم",
    perm_can_add_custom_item: "إضافة أصناف حرة / غير مدرجة",
    item_mode: "نظام المخزون",
    tracked_stock: "مخزون مُتتبّع (معلّبات)",
    made_to_order: "تحضير فوري (كافيه)",
    made_to_order_hint: "يحتاج سعر البيع فقط (بدون حد مخزون أو تكلفة لكل كوب)، وتُعرض إيراداته بشكل منفصل في الإحصائيات.",
    category: "القسم",
    all_categories: "الكل",
    menu_categories: "أقسام المنيو",
    add_category: "إضافة قسم",
    category_name_placeholder: "مثلاً: مشروبات ساخنة، مأكولات، أركيلة...",
    preset_cat_hot: "مشروبات ساخنة",
    preset_cat_cold: "مشروبات باردة",
    preset_cat_food: "مأكولات وسناكس",
    preset_cat_shisha: "أركيلة",
    delete_category: "حذف القسم",
    confirm_delete_category: "هل تريد حذف قسم \"{name}\"؟",
    custom_item: "صنف حر",
    add_custom_item: "+ صنف حر / خاص",
    custom_item_name: "اسم الطلب",
    custom_item_placeholder: "مثلاً: قهوة خاصة، طلب خارجي...",
    custom_item_price: "السعر",
    custom_item_cost: "التكلفة التقديرية (اختياري)",
    add_to_order: "إضافة للجلسة",
    add_to_cart: "إضافة للسلة",
    order_note_optional: "ملاحظة اختيارية",
    order_note_placeholder: "مثلاً: سكر وسط، بدون ثلج...",
    open_stock_short: "تحضير فوري",
    settings_duplicate_prefix: "بادئة الجهاز \"{prefix}\" مكررة. يجب أن يملك كل نوع جهاز بادئة مختلفة.",
    group_active_stations: "{count} نشط",
    group_ended_stations: "{count} منتهي",
    group_total: "إجمالي الغروب",
    group_add_station: "إضافة جهاز",
    add_station_to_group_title: "إضافة جهاز جديد للجلسة الجماعية",
    group_remove_station: "إزالة من الغروب",
    confirm_remove_group_station: "هل تريد إزالة الجهاز {station} من الجلسة الجماعية؟ سيتم إرجاع أي طلبات عليه إلى المخزون.",
    group_pause_all: "إيقاف الكل",
    group_resume_all: "استئناف الكل",
    group_end_all: "إنهاء ودفع الكل",
    group_end_all_title: "إنهاء الجلسة الجماعية وتصفية الحساب",
    group_breakdown: "تفاصيل كل جهاز",
    station_ended_badge: "منتهي",
    end_this_station: "إنهاء الجهاز",
    direct_counter_sales: "مبيعات مباشرة",
    session_cafe_orders: "طلبات داخل الجلسات",
    playtime_only_label: "وقت اللعب الصافي",
    prepaid_split_total: "إجمالي للمجموعة",
    prepaid_split_per_station: "لكل جهاز",
    prepaid_group_preview: "نصيب كل جهاز: {perStation} (~{hours} س) · الإجمالي: {total}",
    sales_breakdown_title: "تفصيل المبيعات: المخزون مقابل التحضير الفوري",
    tracked_products_title: "منتجات المخزون المُتتبّع (معلّبات)",
    tracked_net_profit: "صافي الربح",
    made_to_order_sales_title: "مبيعات التحضير الفوري (كافيه)",
    no_unit_cost_badge: "إيراد مباشر · بدون تكلفة للوحدة",
    cups_orders_sold: "{count} طلب مباع",
    top_made_to_order: "أكثر أصناف التحضير الفوري مبيعاً",
    gross_revenue: "إجمالي الإيراد",
    no_made_to_order_sales: "لا توجد مبيعات تحضير فوري في هذه الفترة.",
  }
};

export const AppProvider = ({ children }) => {
  const [sessions, setSessions] = useState([]);
  const [devices, setDevices] = useState([]);
  const [cafeItems, setCafeItems] = useState([]);
  const [inventoryCategories, setInventoryCategories] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [users, setUsers] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [permissions, setPermissions] = useState({});
  const [features, setFeatures] = useState({});
  const [currencySettings, setCurrencySettings] = useState(defaultCurrencySettings);
  const baseCurrency = getBaseCurrency(currencySettings);
  const formatBaseMoney = useCallback(
    (amount, options) => formatCurrencyAmount(amount, baseCurrency, options),
    [baseCurrency],
  );
  const [monthlyExpenseSettings, setMonthlyExpenseSettings] = useState({});
  const [monthlyExpenses, setMonthlyExpenses] = useState([]);
  const [darkMode, setDarkMode] = useState(() => {
    const s = localStorage.getItem('darkMode');
    return s !== null ? JSON.parse(s) : true;
  });
  const [systemName, setSystemName] = useState(() => localStorage.getItem('gamehub_system_name') || 'GameHub Management');
  const [language, setLanguage] = useState(() => localStorage.getItem('gamehub_language') || 'en');

  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [hasCompletedSetup, setHasCompletedSetup] = useState(false);
  const [bootstrapStatus, setBootstrapStatus] = useState({
    loading: true,
    needs_setup: false,
    shop_name: '',
  });
  const [dialog, setDialog] = useState(null);
  // True while our own password change is in flight: the server swaps the token
  // before the new one reaches us, so a 401 in that window is expected.
  const rotatingTokenRef = useRef(false);
  const expireSessionRef = useRef(() => {});

  const applyAuthSession = async (authPayload) => {
    const token = authPayload.token;
    localStorage.setItem('gamehub_token', token);
    axios.defaults.headers.common['Authorization'] = `Token ${token}`;
    const userId = authPayload.user_id;
    setIsAuthenticated(true);
    setCurrentUser({
      id: userId,
      username: authPayload.username,
      role: authPayload.role,
      is_superuser: authPayload.is_superuser,
    });
    if (authPayload.shop_name) {
      setSystemName(authPayload.shop_name);
      localStorage.setItem('gamehub_system_name', authPayload.shop_name);
    }
    // If login succeeded, the system is already set up — no need to re-check bootstrap status.
    // Calling fetchBootstrapStatus() here was causing a re-setup loop on every login.
    setHasCompletedSetup(true);
    localStorage.setItem(setupStorageKey(userId), 'true');
    setBootstrapStatus({ loading: false, needs_setup: false, shop_name: authPayload.shop_name || '' });
    rememberRecentUser(authPayload.username);
    await fetchData();
  };

  const fetchBootstrapStatus = async ({ clearOnSetup = false } = {}) => {
    try {
      const res = await axios.get('/auth/bootstrap/status/');
      if (res.data.needs_setup && clearOnSetup) {
        // Only clear local data when explicitly called during app initialization (not after login)
        clearLocalAppData({ keepPreferences: true });
        setIsAuthenticated(false);
        setHasCompletedSetup(false);
        setCurrentUser(null);
        setPermissions({});
      }
      setBootstrapStatus({
        loading: false,
        needs_setup: res.data.needs_setup,
        shop_name: res.data.shop_name || '',
      });
      return res.data;
    } catch {
      setBootstrapStatus({ loading: false, needs_setup: false, shop_name: '' });
      return { needs_setup: false };
    }
  };

  const fetchData = async () => {
    try {
      const fetchCurrentUserProfile = async () => {
        try {
          const res = await axios.get('/auth/me/');
          const profilePermissions = res.data.permissions || {};
          setCurrentUser({
            id: res.data.id,
            username: res.data.username,
            email: res.data.email,
            role: res.data.role,
            is_superuser: res.data.is_superuser,
          });
          if (res.data.shop_name) {
            setSystemName(res.data.shop_name);
            localStorage.setItem('gamehub_system_name', res.data.shop_name);
          }
          setHasCompletedSetup(readSetupComplete(res.data.id));
          setPermissions(profilePermissions);
          setFeatures(res.data.features || {});
          return profilePermissions;
        } catch (e) {
          console.error("Failed to fetch current user profile", e);
          return {};
        }
      };

      const profilePermissions = await fetchCurrentUserProfile();
      let fetchedCurrencySettings = defaultCurrencySettings;
      try {
        const currencyRes = await axios.get('/currency-settings/');
        fetchedCurrencySettings = currencyRes.data || defaultCurrencySettings;
        setCurrencySettings(fetchedCurrencySettings);
      } catch {
        setCurrencySettings(defaultCurrencySettings);
      }
      if (profilePermissions.manage_settings) {
        try {
          const expenseSettingsRes = await axios.get('/monthly-expense-settings/');
          setMonthlyExpenseSettings(expenseSettingsRes.data || {});
        } catch {
          setMonthlyExpenseSettings({});
        }
        try {
          const expenseList = await fetchList('/monthly-expenses/', { params: { page_size: 100 } });
          setMonthlyExpenses(expenseList);
        } catch {
          setMonthlyExpenses([]);
        }
      } else {
        setMonthlyExpenseSettings({});
        setMonthlyExpenses([]);
      }
      const canFetchInventory = hasAnyPermission(profilePermissions, [
        'can_add_session_order',
        'can_create_standalone_sale',
        'can_manage_inventory',
        'can_update_stock',
      ]);

      const [typeRes, unitRes, sessionsList] = await Promise.all([
        axios.get('/resource-types/'),
        fetchList('/resource-units/').catch(() => []),
        fetchList('/sessions/', { params: { scope: 'active_today', page_size: 100 } }).catch(() => []),
      ]);

      const types = typeRes.data;
      const units = unitRes;

      const mappedDevices = types.map(t => {
        const typeUnits = units.filter(u => u.resource_type === t.id);
        const rawTiers = Array.isArray(t.pricing_tiers)
          ? t.pricing_tiers
          : (Array.isArray(t.metadata?.pricing_tiers) ? t.metadata.pricing_tiers : []);
        return {
          id: t.code,
          name: t.name,
          prefix: t.prefix,
          count: typeUnits.length,
          stations: typeUnits.map(normalizeResourceUnit),
          pricing_strategy: t.pricing_strategy,
          base_price: parseFloat(t.base_price) || 0,
          color: t.color || t.metadata?.color || '',
          category: t.category || t.metadata?.category || 'OTHER',
          pricing_tiers: rawTiers.map(tier => ({
            id: tier.id || '',
            label: tier.label || '',
            price: parseFloat(tier.price) || 0,
          })),
        };
      });
      setDevices(mappedDevices);

      try {
        const usersList = await fetchList('/users/');
        setUsers(usersList);
      } catch {
        setUsers([]);
      }

      if (canFetchInventory) {
        try {
          const itemParams = profilePermissions.manage_settings ? { include_inactive: 'true' } : {};
          const [itemsList, categoriesList] = await Promise.all([
            fetchList('/inventory-items/', { params: itemParams }),
            fetchList('/inventory-categories/').catch(() => []),
          ]);
          setCafeItems(itemsList.map(item => normalizeCafeItem(item, fetchedCurrencySettings)));
          setInventoryCategories(categoriesList);
        } catch {
          setCafeItems([]);
          setInventoryCategories([]);
        }
      } else {
        setCafeItems([]);
        setInventoryCategories([]);
      }
      setSessions(sessionsList.map(normalizeSession));
    } catch (e) {
      console.error("Failed to fetch data", e);
      if (e.response?.status === 401) logout();
    }
  };

  useEffect(() => {
    localStorage.setItem('darkMode', JSON.stringify(darkMode));
    if (darkMode) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  }, [darkMode]);

  const toggleDarkMode = () => setDarkMode(prev => !prev);
  
  useEffect(() => {
    localStorage.setItem('gamehub_language', language);
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  }, [language]);

  const toggleLanguage = () => setLanguage(prev => prev === 'en' ? 'ar' : 'en');

  const t = useCallback((key) => {
    return translations[language]?.[key] || translations['en']?.[key] || key;
  }, [language]);

  const resolveDialog = useCallback((result) => {
    setDialog(current => {
      if (current?.resolve) current.resolve(result);
      return null;
    });
  }, []);

  const showAlert = useCallback((message, options = {}) => (
    new Promise(resolve => {
      setDialog({
        type: 'alert',
        title: options.title || t('dialog_notice'),
        message,
        confirmText: options.confirmText || t('dialog_ok'),
        variant: options.variant || 'info',
        resolve,
      });
    })
  ), [t]);

  const showConfirm = useCallback((options = {}) => (
    new Promise(resolve => {
      setDialog({
        type: 'confirm',
        title: options.title || t('dialog_confirm_title'),
        message: options.message || '',
        confirmText: options.confirmText,
        cancelText: options.cancelText || t('dialog_cancel'),
        variant: options.variant || 'info',
        resolve,
      });
    })
  ), [t]);

  const login = async (username, password) => {
    try {
      const res = await axios.post('/auth/login/', { username, password });
      await applyAuthSession(res.data);
      return { success: true };
    } catch (e) {
      console.error("Login failed", e);
      return {
        success: false,
        message: apiErrorMessage(e, 'بيانات الدخول غير صحيحة'),
      };
    }
  };

  const bootstrapOwner = async ({ username, password, email, shop_name }) => {
    try {
      const res = await axios.post('/auth/bootstrap/register/', {
        username,
        password,
        email,
        shop_name,
      });
      await applyAuthSession(res.data);
      setBootstrapStatus({ loading: false, needs_setup: false, shop_name: res.data.shop_name || shop_name });
      return { success: true };
    } catch (e) {
      return {
        success: false,
        message: apiErrorMessage(e, 'تعذّر إنشاء حساب المالك'),
      };
    }
  };

  const makeDirectSale = async (items, paymentCurrency = null) => {
    try {
      const payloadItems = buildSalePayloadItems(items);
      const resolvedCurrency = paymentCurrency || baseCurrency;
      const response = await axios.post('/sales/', { items: payloadItems, paymentCurrency: resolvedCurrency });
      await fetchData();
      return { success: true, data: response.data };
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error processing sale'), { title: t('dialog_error'), variant: 'danger' });
      return { success: false };
    }
  };



  const refundSale = async (saleId, items, reason = '') => {
    try {
      const response = await axios.post(`/sales/${saleId}/refund/`, { items, reason });
      await fetchData();
      return { success: true, data: response.data };
    } catch (e) {
      await showAlert(apiErrorMessage(e, t('refund_failed')), { title: t('dialog_error'), variant: 'danger' });
      return { success: false };
    }
  };

  const addUser = async (userData) => {
    try {
      await axios.post('/users/', userData);
      await fetchData();
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error adding user'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const updateUser = async (id, userData) => {
    try {
      await axios.patch(`/users/${id}/`, userData);
      await fetchData();
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error updating user'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const updateOwnProfile = async (profileData) => {
    rotatingTokenRef.current = Boolean(profileData.new_password);
    try {
      const res = await axios.patch('/auth/me/', profileData);
      if (res.data.token) {
        // A password change revokes old tokens; keep this device logged in.
        localStorage.setItem('gamehub_token', res.data.token);
        axios.defaults.headers.common['Authorization'] = `Token ${res.data.token}`;
      }
      setCurrentUser({
        id: res.data.id,
        username: res.data.username,
        email: res.data.email,
        role: res.data.role,
        is_superuser: res.data.is_superuser,
      });
      setPermissions(res.data.permissions || {});
      if (res.data.shop_name) {
        setSystemName(res.data.shop_name);
        localStorage.setItem('gamehub_system_name', res.data.shop_name);
      }
      return { success: true };
    } catch (e) {
      const data = e.response?.data;
      return {
        success: false,
        field: data && typeof data === 'object' ? Object.keys(data)[0] : null,
        message: apiErrorMessage(e, 'Error updating profile'),
      };
    } finally {
      rotatingTokenRef.current = false;
    }
  };

  const deleteUser = async (id) => {
    const confirmed = await showConfirm({
      title: t('dialog_delete'),
      message: t('confirm_delete_user'),
      confirmText: t('dialog_delete'),
      variant: 'danger',
    });
    if (!confirmed) return;
    try {
      await axios.delete(`/users/${id}/`);
      await fetchData();
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error deleting user'), { title: t('dialog_error'), variant: 'danger' });
    }
  };

  const clearAuditLogs = async () => {
    const confirmed = await showConfirm({
      title: t('dialog_clear'),
      message: t('confirm_clear_logs'),
      confirmText: t('dialog_clear'),
      variant: 'danger',
    });
    if (!confirmed) return;
    try {
      await axios.post('/audit-logs/clear_logs/');
      setAuditLogs([]);
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error clearing logs'), { title: t('dialog_error'), variant: 'danger' });
    }
  };

  const clearAllActivity = async () => {
    const confirmed = await showConfirm({
      title: t('dialog_clear'),
      message: t('confirm_clear_activity'),
      confirmText: t('dialog_clear'),
      variant: 'danger',
    });
    if (!confirmed) return false;
    try {
      await axios.post('/sessions/clear_activity/');
      setSessions(prev => prev.map(s => (
        s.endTime ? { ...s, metadata: { ...s.metadata, hidden_from_activity: true } } : s
      )));
      await showAlert(t('activity_cleared_success'));
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, t('error_clearing_activity')),{ title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const logout = async () => {
    // Revoke the token on the server so a copied token stops working too.
    // Ignore failures (already expired, server offline): we log out locally anyway.
    if (axios.defaults.headers.common['Authorization']) {
      try {
        await axios.post('/auth/logout/');
      } catch {
        // nothing to do
      }
    }
    clearLocalAppData({ keepPreferences: true });
    setIsAuthenticated(false);
    setHasCompletedSetup(false);
    setSessions([]);
    setDevices([]);
    setCafeItems([]);
    setInventoryCategories([]);
    setAnalytics(null);
    setUsers([]);
    setAuditLogs([]);
    setCurrentUser(null);
    setPermissions({});
    setFeatures({});
    setCurrencySettings(defaultCurrencySettings);
    setMonthlyExpenseSettings({});
    setMonthlyExpenses([]);
    await fetchBootstrapStatus();
  };

  // The token was revoked (password reset, account disabled or deleted) or expired.
  useEffect(() => {
    expireSessionRef.current = () => {
      // Drop the header first so parallel failures do not run this twice.
      delete axios.defaults.headers.common['Authorization'];
      logout();
      showAlert(t('session_expired_relogin'));
    };
  });

  useEffect(() => {
    const interceptor = axios.interceptors.response.use(
      (response) => response,
      (error) => {
        const sentToken = error.config?.headers?.Authorization;
        const url = error.config?.url || '';
        if (
          error.response?.status === 401
          && sentToken
          && sentToken === axios.defaults.headers.common['Authorization']
          && !rotatingTokenRef.current
          && !/\/auth\/(login|logout|bootstrap)/.test(url)
        ) {
          expireSessionRef.current();
        }
        return Promise.reject(error);
      },
    );
    return () => axios.interceptors.response.eject(interceptor);
  }, []);

  // An idle screen sends no requests, so check the token regularly. This also
  // picks up permission changes made by the owner.
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    const check = async () => {
      try {
        const res = await axios.get('/auth/me/');
        const next = res.data.permissions || {};
        setPermissions((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      } catch {
        // A 401 is handled by the interceptor; ignore a briefly offline server.
      }
    };
    const timer = setInterval(check, 10000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [isAuthenticated]);

  // Initialize bootstrap status, then restore session only if system is already set up
  useEffect(() => {
    const init = async () => {
      const status = await fetchBootstrapStatus({ clearOnSetup: true });
      if (status.needs_setup) return;
      const token = localStorage.getItem('gamehub_token');
      if (token) {
        axios.defaults.headers.common['Authorization'] = `Token ${token}`;
        setIsAuthenticated(true);
        await fetchData();
      }
    };
    init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const completeSetup = () => {
    if (currentUser?.id) {
      localStorage.setItem(setupStorageKey(currentUser.id), 'true');
    }
    localStorage.setItem('gamehub_setup_complete', 'true');
    setHasCompletedSetup(true);
  };

  const isStationActive = useCallback((stationId) => {
    return sessions.some(s => !s.endTime && s.stationId === stationId);
  }, [sessions]);

  const addSession = async (sessionData) => {
    try {
      // sessionData from UI: { name, sessionType, durationHours, stationId, deviceType, pricePerHour, fixedPrice }
      const res = await axios.post('/sessions/', sessionData);
      setSessions(prev => [normalizeSession(res.data), ...prev]);
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error starting session'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const bulkStartSessions = async (payload) => {
    try {
      const res = await axios.post('/sessions/bulk_start/', payload);
      const created = Array.isArray(res.data?.sessions) ? res.data.sessions.map(normalizeSession) : [];
      if (created.length > 0) {
        setSessions(prev => [...created.reverse(), ...prev]);
      }
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error starting sessions'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const mergeGroupSessionsIntoState = (updatedList = []) => {
    const normalized = updatedList.map(normalizeSession);
    const byId = new Map(normalized.map((s) => [s.id, s]));
    setSessions((prev) => {
      const existingIds = new Set(prev.map((s) => s.id));
      const updatedExisting = prev.map((s) => (byId.has(s.id) ? byId.get(s.id) : s));
      const newlyAdded = normalized.filter((s) => !existingIds.has(s.id));
      return [...newlyAdded, ...updatedExisting];
    });
  };

  const addStationToGroup = async (groupId, payload) => {
    try {
      const res = await axios.post('/sessions/group_add_station/', { groupId, ...payload });
      mergeGroupSessionsIntoState(res.data?.sessions || []);
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error adding station to group'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const removeStationFromGroup = async (sessionId, reason = '') => {
    try {
      const res = await axios.post('/sessions/group_remove_station/', { sessionId, reason });
      const removedId = res.data?.removedSessionId ?? sessionId;
      const remaining = (res.data?.sessions || []).map(normalizeSession);
      const byId = new Map(remaining.map((s) => [s.id, s]));
      setSessions((prev) =>
        prev
          .filter((s) => s.id !== removedId)
          .map((s) => (byId.has(s.id) ? byId.get(s.id) : s)),
      );
      try {
        const itemList = await fetchList('/inventory-items/');
        setCafeItems(itemList.map(item => normalizeCafeItem(item, currencySettings)));
      } catch {
        // Non-fatal if user cannot fetch inventory
      }
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error removing station from group'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const toggleGroupPause = async (groupId, action) => {
    try {
      const res = await axios.post('/sessions/group_toggle_pause/', { groupId, action });
      mergeGroupSessionsIntoState(res.data?.sessions || []);
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error updating group pause state'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const endGroupAll = async (groupId, paymentCurrency = null, discount = 0) => {
    try {
      const resolvedCurrency = paymentCurrency || baseCurrency;
      const res = await axios.post('/sessions/group_end_all/', {
        groupId,
        paymentCurrency: resolvedCurrency,
        discount,
      });
      mergeGroupSessionsIntoState(res.data?.sessions || []);
      return { success: true, data: res.data };
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error ending group session'), { title: t('dialog_error'), variant: 'danger' });
      return { success: false };
    }
  };

  const endSession = async (sessionId, discount = 0, paymentCurrency = null) => {
    try {
      const resolvedCurrency = paymentCurrency || baseCurrency;
      const res = await axios.post(`/sessions/${sessionId}/end/`, { discount, paymentCurrency: resolvedCurrency });
      // Update local state smoothly
      setSessions(prev => prev.map(s => s.id === sessionId ? normalizeSession(res.data) : s));
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error ending session'), { title: t('dialog_error'), variant: 'danger' });
    }
  };

  const deleteSession = async (sessionId, reason) => {
    try {
      const res = await axios.delete(`/sessions/${sessionId}/`, { data: { reason } });
      setSessions(prev => prev.map(s => s.id === sessionId ? normalizeSession(res.data) : s));
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error removing session'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const togglePauseSession = async (session) => {
    try {
      const action = session.isPaused ? 'resume' : 'pause';
      const res = await axios.post(`/sessions/${session.id}/${action}/`);
      setSessions(prev => prev.map(s => s.id === session.id ? normalizeSession(res.data) : s));
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error pausing/resuming session'), { title: t('dialog_error'), variant: 'danger' });
    }
  };

  const extendSession = async (sessionId, payload) => {
    try {
      const res = await axios.post(`/sessions/${sessionId}/extend/`, payload);
      setSessions(prev => prev.map(s => s.id === sessionId ? normalizeSession(res.data) : s));
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error extending session'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const convertSessionToOpen = async (sessionId) => {
    const confirmed = await showConfirm({
      title: t('convert_to_open'),
      message: t('confirm_convert_to_open'),
      confirmText: t('convert_to_open'),
    });
    if (!confirmed) return false;
    try {
      const res = await axios.post(`/sessions/${sessionId}/convert_to_open/`);
      setSessions(prev => prev.map(s => s.id === sessionId ? normalizeSession(res.data) : s));
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error converting session'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const transferSessionStation = async (sessionId, payload) => {
    try {
      const res = await axios.post(`/sessions/${sessionId}/transfer_station/`, payload);
      setSessions(prev => prev.map(s => s.id === sessionId ? normalizeSession(res.data) : s));
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error transferring session'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const changeSessionTier = async (sessionId, pricingTierId = '') => {
    try {
      const res = await axios.post(`/sessions/${sessionId}/change_tier/`, { pricingTierId });
      setSessions(prev => prev.map(s => s.id === sessionId ? normalizeSession(res.data) : s));
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error changing pricing mode'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const addOrderToSession = async (sessionId, inventoryItemId, name, price, quantity = 1, options = {}) => {
    try {
      const payload = {
        quantity,
        ...(inventoryItemId ? { inventoryItemId } : {}),
        ...(name ? { name } : {}),
        ...(price !== undefined && price !== null ? { price } : {}),
        ...(options?.note ? { note: String(options.note).trim() } : {}),
        ...(options?.costPrice !== undefined && options?.costPrice !== null && options?.costPrice !== ''
          ? { costPrice: options.costPrice }
          : {}),
        ...(options?.priceCurrency ? { priceCurrency: options.priceCurrency } : {}),
      };
      const res = await axios.post(`/sessions/${sessionId}/add_order/`, payload);
      setSessions(prev => prev.map(s => s.id === sessionId ? normalizeSession(res.data) : s));
      // Refresh inventory items to reflect stock change
      const itemList = await fetchList('/inventory-items/');
      const mappedCafe = itemList.map(item => normalizeCafeItem(item, currencySettings));
      setCafeItems(mappedCafe);
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error adding order'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const removeOrderFromSession = async (sessionId, orderId, quantity) => {
    try {
      const res = await axios.post(`/sessions/${sessionId}/remove_order/`, {
        orderId,
        ...(quantity ? { quantity } : {}),
      });
      setSessions(prev => prev.map(s => s.id === sessionId ? normalizeSession(res.data) : s));
      // Refresh inventory items to reflect stock change
      const itemList = await fetchList('/inventory-items/');
      const mappedCafe = itemList.map(item => normalizeCafeItem(item, currencySettings));
      setCafeItems(mappedCafe);
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error removing order'), { title: t('dialog_error'), variant: 'danger' });
    }
  };


  const checkAutoEnd = useCallback(async () => {
    try {
      if (isAuthenticated) {
        const sessionsList = await fetchList('/sessions/', { params: { page_size: 100 } });
        setSessions(sessionsList.map(normalizeSession));
        try {
          const anRes = await axios.get('/analytics/', { params: { period: 'today' } });
          setAnalytics(anRes.data);
        } catch {
          setAnalytics(null);
        }
      }
    } catch {
      setSessions([]);
    }
  }, [isAuthenticated]);

  const saveSettings = async (newDevices, newCafeItems, newSystemName, newCurrencySettings = null) => {
    try {
      const centerName = newSystemName || systemName || 'Game Center';
      let effectiveBaseCurrency = baseCurrency;
      if (newCurrencySettings) {
        const currencyRes = await axios.patch('/currency-settings/', newCurrencySettings);
        const savedCurrency = currencyRes.data || defaultCurrencySettings;
        setCurrencySettings(savedCurrency);
        effectiveBaseCurrency = getBaseCurrency(savedCurrency);
      }
      
      const resource_types = newDevices.map(d => ({
        code: d.id,
        name: d.name,
        prefix: d.prefix,
        pricing_strategy: d.pricing_strategy || 'HOURLY',
        base_price: d.base_price || 0,
        color: d.color || '',
        category: d.category || '',
        pricing_tiers: (d.pricing_tiers || []).map(tier => ({
          id: tier.id || '',
          label: (tier.label || '').trim(),
          price: Number(tier.price || 0),
        })),
      }));

      const resource_units = [];
      newDevices.forEach(d => {
        const existingStations = d.stations || [];
        const unitCount = Math.max(1, parseInt(d.count, 10) || 1);
        for (let i = 1; i <= unitCount; i++) {
          const code = `${d.prefix}${i.toString().padStart(2, '0')}`;
          const existingStation = existingStations.find(station => station.code === code);
          resource_units.push({
            code,
            resource_type_code: d.id,
            display_name: existingStation?.displayName || `${d.name} ${i}`,
            status: existingStation?.status || 'ACTIVE',
          });
        }
      });

      const shouldSyncInventory = Array.isArray(newCafeItems);
      const categoryMap = new Map();
      if (shouldSyncInventory) {
        inventoryCategories.forEach((cat) => {
          categoryMap.set(cat.code, { name: cat.name, code: cat.code });
        });
        if (!categoryMap.has('CAFE')) {
          categoryMap.set('CAFE', { name: 'Cafe', code: 'CAFE' });
        }
      }
      const inventory_categories = shouldSyncInventory ? Array.from(categoryMap.values()) : [];
      const inventory_items = shouldSyncInventory
        ? newCafeItems.map((c) => ({
            name: c.name,
            sale_price: c.price,
            sale_price_currency: c.price_currency || effectiveBaseCurrency,
            cost_price: c.cost_price || 0,
            cost_price_currency: c.cost_currency || effectiveBaseCurrency,
            category_code: c.categoryCode || 'CAFE',
            quantity_in_stock: c.trackStock === false ? 0 : (c.stock !== undefined ? c.stock : 0),
            minimum_stock_level: c.trackStock === false ? 0 : (c.minStock !== undefined ? c.minStock : 0),
            track_stock: c.trackStock !== false,
            is_active: c.isActive !== false,
          }))
        : [];

      await axios.post('/setup/bulk/', {
        resource_types,
        resource_units,
        sync_inventory: shouldSyncInventory,
        inventory_categories,
        inventory_items,
        feature_flags: [
          { key: 'shop_name', enabled: true, config: { name: centerName } },
        ],
      });
      setSystemName(centerName);
      localStorage.setItem('gamehub_system_name', centerName);
      await fetchData();
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error saving settings'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const createInventoryCategory = async ({ name, code }) => {
    try {
      const res = await axios.post('/inventory-categories/', { name, code });
      setInventoryCategories(prev => [...prev, res.data].sort((a, b) => a.name.localeCompare(b.name)));
      return res.data;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error creating category'), { title: t('dialog_error'), variant: 'danger' });
      return null;
    }
  };

  const deleteInventoryCategory = async (category) => {
    if (!category?.id) return false;
    const confirmed = await showConfirm({
      title: t('dialog_delete'),
      message: t('confirm_delete_category').replace('{name}', category.name),
      confirmText: t('dialog_delete'),
      variant: 'danger',
    });
    if (!confirmed) return false;
    try {
      await axios.delete(`/inventory-categories/${category.id}/`);
      setInventoryCategories(prev => prev.filter(c => c.id !== category.id));
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error deleting category'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  // Saves one item. For an existing item only the fields that changed are sent,
  // so an edit never overwrites stock that moved because of a sale meanwhile.
  const saveInventoryItem = async (item, original = null) => {
    try {
      const canEditCatalog = isOwnerUser(currentUser);
      const toPayload = (source) => {
        const trackStock = source.trackStock !== false;
        return {
          name: source.name,
          category: source.categoryId,
          track_stock: trackStock,
          sale_price: Number(source.price || 0),
          cost_price: trackStock ? Number(source.cost_price || 0) : 0,
          quantity_in_stock: trackStock ? Number(source.stock || 0) : 0,
          minimum_stock_level: trackStock ? Number(source.minStock || 0) : 0,
          is_active: source.isActive !== false,
        };
      };

      const next = toPayload(item);
      const previous = original ? toPayload(original) : null;
      let payload = Object.fromEntries(
        Object.entries(next).filter(([key, value]) => !previous || previous[key] !== value),
      );
      if (!canEditCatalog) {
        payload = 'quantity_in_stock' in payload ? { quantity_in_stock: payload.quantity_in_stock } : {};
      }
      if ('sale_price' in payload) payload.sale_price_currency = baseCurrency;
      if ('cost_price' in payload) payload.cost_price_currency = baseCurrency;

      if (!original && !payload.category) {
        const categories = await fetchList('/inventory-categories/');
        let fallback = categories.find((category) => category.code === 'CAFE') || categories[0];
        if (!fallback) {
          const res = await axios.post('/inventory-categories/', { name: 'Cafe', code: 'CAFE' });
          fallback = res.data;
        }
        payload.category = fallback.id;
      }

      if (original) {
        if (Object.keys(payload).length === 0) return true;
        await axios.patch(`/inventory-items/${original.id}/`, payload);
      } else {
        await axios.post('/inventory-items/', payload);
      }
      await fetchData();
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error saving inventory'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const deleteInventoryItem = async (item) => {
    if (!item) return false;
    const itemName = item.name || t('item_name');
    const confirmed = await showConfirm({
      title: t('dialog_delete'),
      message: t('confirm_delete_inventory_item').replace('{item}', itemName),
      confirmText: t('dialog_delete'),
      variant: 'danger',
    });
    if (!confirmed) return false;
    if (!item.id) return true;

    try {
      await axios.delete(`/inventory-items/${item.id}/`);
      setCafeItems(prev => prev.filter(existing => existing.id !== item.id));
      await fetchData();
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error deleting inventory item'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const saveMonthlyExpenseSettings = async (settings) => {
    try {
      const res = await axios.patch('/monthly-expense-settings/', settings);
      setMonthlyExpenseSettings(res.data || {});
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error saving monthly expense settings'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const saveMonthlyExpense = async (expense) => {
    try {
      const res = await axios.post('/monthly-expenses/', expense);
      setMonthlyExpenses(prev => {
        const next = prev.filter(item => item.month !== res.data.month);
        return [res.data, ...next];
      });
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error saving monthly expenses'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const saveCurrencySettings = async (settings) => {
    try {
      const currencyRes = await axios.patch('/currency-settings/', settings);
      setCurrencySettings(currencyRes.data || defaultCurrencySettings);
      await fetchData();
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error saving currency settings'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  const correctSession = async (sessionId, correction) => {
    try {
      const res = await axios.post(`/sessions/${sessionId}/correct/`, correction);
      setSessions(prev => prev.map(s => s.id === sessionId ? normalizeSession(res.data) : s));
      const itemList = await fetchList('/inventory-items/', { params: { include_inactive: 'true' } });
      setCafeItems(itemList.map(item => normalizeCafeItem(item, currencySettings)));
      await checkAutoEnd();
      return true;
    } catch (e) {
      await showAlert(apiErrorMessage(e, 'Error correcting session'), { title: t('dialog_error'), variant: 'danger' });
      return false;
    }
  };

  return (
    <AppContext.Provider value={{
      sessions, devices, cafeItems, inventoryCategories, analytics, darkMode, isAuthenticated, hasCompletedSetup,
      bootstrapStatus, users, auditLogs, currentUser, permissions, features, systemName, language,
      currencySettings, baseCurrency, formatBaseMoney, monthlyExpenseSettings, monthlyExpenses,
      toggleDarkMode, toggleLanguage, login, logout, bootstrapOwner, fetchBootstrapStatus, completeSetup,
      addSession, bulkStartSessions, addStationToGroup, removeStationFromGroup, toggleGroupPause, endGroupAll, endSession, deleteSession, togglePauseSession,
      extendSession, convertSessionToOpen, transferSessionStation, changeSessionTier,
      addOrderToSession, removeOrderFromSession, checkAutoEnd, saveSettings,
      refundSale,
      saveMonthlyExpenseSettings, saveMonthlyExpense, saveCurrencySettings, correctSession,
      createInventoryCategory, deleteInventoryCategory,
      saveInventoryItem, deleteInventoryItem, isStationActive, makeDirectSale, addUser, updateUser, deleteUser, updateOwnProfile, clearAuditLogs,
      clearAllActivity,
      fetchData,
      showAlert, showConfirm, t
    }}>
      {children}
      <AppDialog dialog={dialog} onResolve={resolveDialog} t={t} />
    </AppContext.Provider>
  );
};
