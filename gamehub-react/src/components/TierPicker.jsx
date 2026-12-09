import { formatCurrencyAmount } from '../utils/currency';
import {
  CONTROLLER_COUNTS,
  MATRIX_IDS,
  comboPrice,
  formatTierName,
  isMatrixTierId,
  parseTierId,
  tierIdForLevel,
} from '../utils/pricing';

const ACTIVE = {
  rose: 'bg-rose-500 text-white border-rose-500 shadow-sm',
  indigo: 'bg-indigo-600 text-white border-indigo-600 shadow-sm',
  cyan: 'bg-cyan-600 text-white border-cyan-600 shadow-sm',
  amber: 'bg-amber-500 text-white border-amber-500 shadow-sm',
};
const IDLE =
  'dark:bg-gray-800 bg-gray-50 dark:border-gray-700 border-gray-300 dark:text-gray-200 text-gray-700';

const Option = ({ active, accent, disabled, onClick, title, price }) => (
  <button
    type="button"
    aria-pressed={active}
    disabled={disabled}
    onClick={onClick}
    className={`flex-1 min-w-0 px-2 py-2 rounded-xl border text-xs font-bold transition flex flex-col items-center gap-0.5 disabled:opacity-40 disabled:cursor-not-allowed ${
      active ? ACTIVE[accent] : IDLE
    }`}
  >
    <span>{title}</span>
    {price !== undefined && <span className="font-mono text-[11px] opacity-80">{price}</span>}
  </button>
);

const TierPicker = ({
  tiers = [],
  basePrice = 0,
  isConsole = false,
  value = '',
  onChange,
  baseCurrency,
  accent = 'rose',
  t,
}) => {
  const customTiers = tiers.filter((tier) => !isMatrixTierId(tier.id));
  const hasVip = tiers.some((tier) => Object.values(MATRIX_IDS.vip).includes(tier.id));
  if (!isConsole && !hasVip && customTiers.length === 0) return null;

  const selected = parseTierId(value);
  const level = selected?.level;
  const players = selected?.players;
  const money = (amount) =>
    amount === null ? t('tier_not_priced') : formatCurrencyAmount(amount, baseCurrency);

  return (
    <div className="space-y-2">
      <p className="text-xs font-bold dark:text-gray-300 text-gray-700">{t('pricing_mode')}</p>

      {(hasVip || !isConsole) && (
        <div className="flex gap-2">
          {['standard', 'vip'].filter((item) => item === 'standard' || hasVip).map((item) => (
            <Option
              key={item}
              accent={accent}
              active={level === item}
              onClick={() => onChange(tierIdForLevel(tiers, basePrice, item, players || 2))}
              title={item === 'vip' ? 'VIP' : t('standard_rate')}
              price={isConsole ? undefined : money(comboPrice(tiers, basePrice, item, 2))}
            />
          ))}
        </div>
      )}

      {isConsole && (
        <div className="flex gap-2">
          {CONTROLLER_COUNTS.map((count) => {
            const price = comboPrice(tiers, basePrice, level || 'standard', count);
            return (
              <Option
                key={count}
                accent={accent}
                active={players === count}
                disabled={price === null}
                onClick={() => onChange(MATRIX_IDS[level || 'standard'][count])}
                title={t(`controllers_${count}`)}
                price={money(price)}
              />
            );
          })}
        </div>
      )}

      {customTiers.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {customTiers.map((tier) => (
            <button
              key={tier.id}
              type="button"
              aria-pressed={value === tier.id}
              onClick={() => onChange(tier.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                value === tier.id ? ACTIVE[accent] : IDLE
              }`}
            >
              {formatTierName(tier.label, t)} ({formatCurrencyAmount(tier.price || 0, baseCurrency)})
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default TierPicker;
