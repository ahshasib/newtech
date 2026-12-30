import { Link } from 'react-router-dom';
import { Heart, ShoppingCart, Eye, Star } from 'lucide-react';
import ProductVisual from '../common/ProductVisual.jsx';
import { formatBDT } from '../../lib/utils.js';
import { useStore } from '../../context/StoreContext.jsx';
import { useLanguage } from '../../context/LanguageContext.jsx';

function resolveCardBadge(product) {
  const raw = typeof product.badge === 'string' ? product.badge.trim() : '';
  if (raw) return raw;
  if (product.trending) return 'Trending';
  if (product.flashSale) return 'Flash Sale';
  if (product.newArrival) return 'New Arrival';
  if (product.bestSelling) return 'Best Selling';
  if (product.onlineExclusive) return 'Exclusive';
  if (product.featured) return 'Featured';
  return '';
}

function getBadgeToneClass(label) {
  const key = label.toLowerCase();
  if (key.includes('flash') || key.includes('limited')) {
    return 'bg-gradient-to-r from-orange-50 to-amber-50/90 border-orange-200/85 text-orange-700 dark:from-orange-500/16 dark:to-amber-500/12 dark:border-orange-400/35 dark:text-orange-300';
  }
  if (key.includes('new')) {
    return 'bg-gradient-to-r from-cyan-50 to-sky-100/85 border-cyan-200/85 text-cyan-800 dark:from-cyan-500/18 dark:to-sky-500/14 dark:border-cyan-400/35 dark:text-cyan-300';
  }
  if (key.includes('best') || key.includes('top') || key.includes('choice')) {
    return 'bg-gradient-to-r from-indigo-50 to-blue-100/80 border-indigo-200/85 text-indigo-700 dark:from-indigo-500/18 dark:to-blue-500/14 dark:border-indigo-400/35 dark:text-indigo-300';
  }
  if (key.includes('official')) {
    return 'bg-gradient-to-r from-emerald-50 to-teal-50/90 border-emerald-200/85 text-emerald-700 dark:from-emerald-500/16 dark:to-teal-500/12 dark:border-emerald-400/35 dark:text-emerald-300';
  }
  if (key.includes('exclusive')) {
    return 'bg-gradient-to-r from-slate-100 to-sky-50 border-slate-200/90 text-slate-700 dark:from-slate-700/45 dark:to-sky-900/35 dark:border-slate-500/40 dark:text-sky-200';
  }
  return 'bg-gradient-to-r from-sky-50 to-blue-100/75 border-sky-200/85 text-[#0b5cc4] dark:from-sky-500/18 dark:to-blue-500/14 dark:border-sky-400/35 dark:text-sky-300';
}

export default function ProductCard({ product, onQuickView }) {
  const { addToCart, toggleWishlist, wishlist } = useStore();
  const { t } = useLanguage();
  const isSaved = wishlist.includes(product.id);
  const inStock = product.stock > 0;
  const badgeLabel = resolveCardBadge(product);
  const ratingValue = Number.isFinite(Number(product.rating)) ? Number(product.rating) : 0;

  return (
    <article className="product-card-wave group flex flex-col h-full rounded-2xl overflow-hidden">
      {/* Creative curved/wave showcase stage */}
      <div className="relative aspect-[4/3] product-stage-surface px-4 pt-4 pb-6 overflow-hidden">
        {/* Subtle decorative curve glow behind media */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-8 -right-8 w-28 h-28 rounded-full bg-sky-400/16 blur-2xl transition-opacity duration-300 opacity-75 group-hover:opacity-100"
        />

        <Link to={`/product/${product.slug}`} className="relative block w-full h-full">
          <ProductVisual
            product={product}
            className="w-full h-full transition-transform duration-300 ease-out group-hover:scale-[1.045]"
          />
        </Link>

        {product.discount > 0 && (
          <span className="absolute top-2.5 left-2.5 z-20 px-2 py-[3px] text-[10.5px] sm:text-[11px] font-bold tracking-[0.01em] font-tabular text-white bg-gradient-to-r from-[#ea580c] to-[#f97316] rounded-lg shadow-sm ring-1 ring-white/25">
            -{product.discount}%
          </span>
        )}

        <div className="absolute top-2.5 right-2.5 z-20 flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => toggleWishlist(product)}
            aria-label={isSaved ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
            className={`w-8 h-8 flex items-center justify-center rounded-xl border backdrop-blur-md transition-all duration-200 shadow-2xs ${
              isSaved
                ? 'bg-rose-50/95 border-rose-200/90 text-rose-600'
                : 'bg-white/90 border-white/80 text-slate-600 hover:text-[#0b63ce] hover:border-sky-300 hover:bg-white'
            }`}
          >
            <Heart className="w-4 h-4" fill={isSaved ? 'currentColor' : 'none'} />
          </button>
          {onQuickView && (
            <button
              type="button"
              onClick={() => onQuickView(product)}
              aria-label={`Quick view ${product.name}`}
              className="w-8 h-8 flex items-center justify-center rounded-xl border bg-white/90 backdrop-blur-md border-white/80 text-slate-600 hover:text-[#0b63ce] hover:border-sky-300 hover:bg-white shadow-2xs transition-all duration-200 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
            >
              <Eye className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Restrained wave contour bridging media stage into card body */}
        <svg
          aria-hidden="true"
          viewBox="0 0 360 28"
          preserveAspectRatio="none"
          className="pointer-events-none absolute bottom-0 left-0 right-0 w-full h-5 sm:h-6 z-10"
        >
          <path
            d="M0,14 C75,28 155,0 245,12 C295,19 332,16 360,8 L360,28 L0,28 Z"
            fill="var(--card-wave-fill)"
          />
          <path
            d="M0,14 C75,28 155,0 245,12 C295,19 332,16 360,8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
            className="text-sky-300/75 dark:text-sky-400/65 transition-colors duration-300 group-hover:text-sky-500/90"
          />
        </svg>
      </div>

      {/* Content */}
      <div className="relative z-10 flex flex-1 flex-col bg-white dark:bg-[#0e1625] px-3 sm:px-3.5 pt-1.5 pb-3.5 sm:pb-4 gap-1.5 sm:gap-2 transition-colors duration-200">
        {/* Brand + dynamic pill badge row */}
        <div className="flex items-center justify-between gap-1.5 min-w-0 min-h-[20px]">
          <span className="min-w-0 text-[11px] sm:text-[11.5px] font-bold uppercase tracking-[0.055em] text-slate-600 dark:text-slate-300 truncate leading-none">
            {product.brand}
          </span>
          {badgeLabel && (
            <span
              title={badgeLabel}
              className={`shrink-0 max-w-[58%] truncate rounded-full border px-1.5 sm:px-2 py-[3px] sm:py-[3.5px] text-[9px] sm:text-[10px] font-semibold leading-none tracking-[0.01em] ${getBadgeToneClass(badgeLabel)}`}
            >
              {badgeLabel}
            </span>
          )}
        </div>

        {/* Product title */}
        <Link
          to={`/product/${product.slug}`}
          className="text-[13px] sm:text-[14px] font-semibold text-slate-900 dark:text-slate-100 leading-[1.35] tracking-[-0.01em] line-clamp-2 min-h-[2.25rem] sm:min-h-[2.38rem] hover:text-[#0b63ce] dark:hover:text-sky-400 transition-colors"
        >
          {product.name}
        </Link>

        {/* Price, stock, rating & CTA anchored cleanly to bottom */}
        <div className="mt-auto pt-1 flex flex-col gap-2">
          <div className="flex items-baseline gap-1.5 sm:gap-2 flex-wrap">
            <span className="text-[15px] sm:text-base font-extrabold font-mono font-tabular tracking-[-0.02em] text-slate-900 dark:text-white leading-none">
              {formatBDT(product.price)}
            </span>
            {product.originalPrice > product.price && (
              <span className="text-[11px] sm:text-[11.5px] font-mono font-tabular text-slate-400 dark:text-slate-500 line-through leading-none">
                {formatBDT(product.originalPrice)}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5 text-[10.5px] sm:text-[11px]">
            <span
              className={`inline-flex items-center gap-1.5 min-w-0 font-medium truncate ${
                product.preOrder
                  ? 'text-[#0b63ce] dark:text-sky-400'
                  : inStock
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  product.preOrder
                    ? 'bg-sky-500'
                    : inStock
                      ? 'bg-emerald-500'
                      : 'bg-rose-500'
                }`}
              />
              <span className="truncate">
                {product.preOrder ? t('card.preOrder') : inStock ? `${t('card.inStock')} (${product.stock})` : t('card.outOfStock')}
              </span>
            </span>

            <span className="inline-flex items-center gap-1 shrink-0 font-semibold font-tabular text-slate-700 dark:text-slate-200 leading-none">
              <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" aria-hidden="true" />
              <span>{ratingValue.toFixed(1)}</span>
            </span>
          </div>

          <button
            type="button"
            disabled={!inStock && !product.preOrder}
            onClick={() => addToCart(product, { openDrawer: true })}
            className="btn-premium-cart w-full mt-0.5 h-[38px] sm:h-[40px] px-2.5 sm:px-3 rounded-xl text-[12px] sm:text-[12.5px] tracking-[0.005em]"
          >
            <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{product.preOrder ? t('card.preOrder') : inStock ? t('card.addToCart') : t('card.unavailable')}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
