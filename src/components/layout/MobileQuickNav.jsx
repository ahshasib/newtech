import { Link, useLocation } from 'react-router-dom';
import { Award, Sparkles, Tag, Clock } from 'lucide-react';
import { QUICK_ACCESS_LINKS } from '../../data/categories.js';
import { useLanguage } from '../../context/LanguageContext.jsx';

export const QUICK_ICON_MAP = {
  brands: Award,
  exclusive: Sparkles,
  offers: Tag,
  preorder: Clock,
};

function isQuickLinkActive(key, pathname, searchParams) {
  if (pathname !== '/shop') return false;
  switch (key) {
    case 'brands':
      return searchParams.get('view') === 'brands';
    case 'exclusive':
      return searchParams.get('exclusive') === 'true';
    case 'offers':
      return Number(searchParams.get('minDiscount')) > 0;
    case 'preorder':
      return searchParams.get('preorder') === 'true';
    default:
      return false;
  }
}

export default function MobileQuickNav() {
  const { pathname, search } = useLocation();
  const { isBn, t } = useLanguage();

  // Keep Admin tables, forms, and drawers completely unobstructed
  if (pathname.startsWith('/admin')) return null;

  const searchParams = new URLSearchParams(search);

  return (
    <nav
      aria-label={t('nav.quickAccess')}
      className="tv-mobile-quick-nav xl:hidden fixed inset-x-3 z-40 mx-auto max-w-md rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-[#0c1424]/95 backdrop-blur-xl shadow-[0_8px_24px_-8px_rgba(15,23,42,0.14)] dark:shadow-[0_10px_28px_-8px_rgba(2,6,23,0.65)]"
    >
      <div className="grid grid-cols-4 gap-1 p-1.5">
        {QUICK_ACCESS_LINKS.map((item) => {
          const Icon = QUICK_ICON_MAP[item.key];
          const active = isQuickLinkActive(item.key, pathname, searchParams);
          const fullLabel = t(`nav.${item.key}`, item.label);
          const compactLabel =
            item.key === 'exclusive'
              ? isBn
                ? 'এক্সক্লুসিভ'
                : 'Exclusive'
              : fullLabel;

          return (
            <Link
              key={item.key}
              to={item.to}
              aria-label={fullLabel}
              aria-current={active ? 'page' : undefined}
              title={fullLabel}
              className={`group relative flex flex-col items-center justify-center gap-1 min-w-0 min-h-[54px] px-1 py-1.5 rounded-xl transition-colors duration-150 active:scale-[0.97] ${
                active
                  ? 'bg-sky-50 dark:bg-sky-500/15 text-[#0b63ce] dark:text-sky-300 ring-1 ring-sky-200/80 dark:ring-sky-400/30'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 hover:text-[#0b63ce] dark:hover:text-sky-300'
              }`}
            >
              {Icon && (
                <span
                  className={`flex items-center justify-center w-6 h-6 rounded-lg transition-colors duration-150 ${
                    active ? 'tv-quick-nav-icon-wrap--active' : 'tv-quick-nav-icon-wrap'
                  }`}
                >
                  <Icon
                    className={`w-[18px] h-[18px] shrink-0 transition-colors duration-150 ${
                      active ? 'tv-quick-nav-icon tv-quick-nav-icon--active' : 'tv-quick-nav-icon'
                    }`}
                    strokeWidth={active ? 2.1 : 1.85}
                  />
                </span>
              )}
              <span
                className={`w-full text-center text-[10.5px] sm:text-[11px] leading-tight truncate tracking-[-0.01em] ${
                  active ? 'font-bold' : 'font-semibold'
                }`}
              >
                {compactLabel}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
