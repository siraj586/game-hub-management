import { DEVICE_COLOR_OPTIONS } from '../utils/helpers';

const DeviceColorPicker = ({ value = '', onChange, t }) => (
  <div className="pt-3 border-t border-gray-200/70 dark:border-gray-700/70">
    <p className="text-[11px] font-extrabold uppercase tracking-wider text-gray-400 mb-2">
      <i className="fas fa-palette me-1.5" />
      {t('session_card_color')}
    </p>
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => onChange('')}
        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
          !value
            ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300'
            : 'dark:border-gray-700 border-gray-200 text-gray-500 dark:text-gray-400 hover:border-gray-400'
        }`}
      >
        {t('color_auto')}
      </button>
      {DEVICE_COLOR_OPTIONS.map((opt) => {
        const selected = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            title={opt.id}
            aria-label={opt.id}
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-transform ${
              selected ? 'ring-2 ring-offset-2 ring-indigo-500 dark:ring-offset-gray-800 scale-110' : 'hover:scale-105'
            }`}
            style={{ backgroundColor: opt.swatch }}
          >
            {selected && <i className="fas fa-check text-white text-[10px]" />}
          </button>
        );
      })}
    </div>
  </div>
);

export default DeviceColorPicker;
