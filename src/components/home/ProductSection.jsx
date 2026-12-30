import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import ProductCard from '../products/ProductCard.jsx';
import { useLanguage } from '../../context/LanguageContext.jsx';
import SectionHeading, { getSectionUnderlineClass } from './SectionHeading.jsx';

const SURFACE_STYLES = {
  default: '',
  flash:
    'rounded-3xl border border-sky-200/80 dark:border-sky-500/20 bg-gradient-to-br from-[#eff6ff] via-[#f5faff] to-[#e7f2ff] dark:from-[#0c1a30] dark:via-[#0d1c33] dark:to-[#0a1526] p-4 sm:p-6 lg:p-7',
  soft:
    'rounded-3xl border border-slate-200/80 dark:border-slate-800/80 bg-[#eef4fb]/75 dark:bg-[#0b1526]/80 p-4 sm:p-6 lg:p-7',
};

export default function ProductSection({
  id,
  title,
  subtitle,
  seeAllLink = '/shop',
  seeAllLabel,
  products = [],
  tabs,
  activeTab,
  onTabChange,
  onQuickView,
  headerRight,
  headingVariant,
  headingIcon,
  surfaceVariant = 'default',
}) {
  const { t } = useLanguage();
  const resolvedSeeAll = seeAllLabel || t('home.seeAll');
  const surfaceClass = SURFACE_STYLES[surfaceVariant] || '';

  return (
    <section id={id} className="max-w-[1380px] mx-auto px-4 mt-12">
      <div className={surfaceClass}>
      <div className="relative flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5 pb-3.5 border-b border-slate-200/90 dark:border-slate-800">
        {headingVariant ? (
          <SectionHeading
            title={title}
            subtitle={subtitle}
            icon={headingIcon}
            variant={headingVariant}
          />
        ) : (
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">{title}</h2>
            {subtitle && <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
          </div>
        )}
        {headingVariant && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute left-0 -bottom-px h-[2px] w-44 sm:w-64 rounded-full bg-gradient-to-r ${getSectionUnderlineClass(headingVariant)}`}
          />
        )}

        <div className="flex items-center gap-4 flex-wrap">
          {headerRight}
          {tabs && tabs.length > 0 && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#131d31] border border-transparent dark:border-slate-800 rounded-lg overflow-x-auto no-scrollbar">
              {tabs.map((tab) => {
                const isActive = activeTab === tab.value;
                const tabClass = `px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-white dark:bg-[#0e74e4] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#0b63ce] dark:hover:text-sky-300'
                }`;
                if (tab.to) {
                  return (
                    <Link
                      key={tab.value}
                      to={tab.to}
                      className={tabClass}
                    >
                      {tab.label}
                    </Link>
                  );
                }
                return (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => onTabChange?.(tab.value)}
                    className={tabClass}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}
          <Link
            to={seeAllLink}
            className="text-sm font-semibold text-[#0b63ce] dark:text-sky-400 hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            {resolvedSeeAll}
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {products.length === 0 ? (
        <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {t('shop.noProducts')}
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} onQuickView={onQuickView} />
          ))}
        </div>
      )}
      </div>
    </section>
  );
}
