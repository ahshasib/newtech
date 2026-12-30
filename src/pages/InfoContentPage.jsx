import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, FileText, HelpCircle, ArrowLeft } from 'lucide-react';
import { useStore } from '../context/StoreContext.jsx';

export default function InfoContentPage({ mode = 'policies' }) {
  const { siteSettings } = useStore();
  const [openFaqId, setOpenFaqId] = useState(null);

  const isPolicies = mode === 'policies';
  const items = isPolicies
    ? (Array.isArray(siteSettings?.storePolicies) ? siteSettings.storePolicies : [])
        .filter((p) => p && p.isActive !== false)
        .sort((a, b) => Number(a.displayOrder ?? 0) - Number(b.displayOrder ?? 0))
    : (Array.isArray(siteSettings?.storeFaqs) ? siteSettings.storeFaqs : [])
        .filter((f) => f && f.isActive !== false)
        .sort((a, b) => Number(a.displayOrder ?? 0) - Number(b.displayOrder ?? 0));

  return (
    <div className="max-w-4xl mx-auto px-4 py-10 space-y-6">
      <div className="space-y-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0b63ce] dark:text-sky-400 hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Home
        </Link>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2.5">
          {isPolicies ? (
            <FileText className="w-6 h-6 text-[#0b63ce] dark:text-sky-400" />
          ) : (
            <HelpCircle className="w-6 h-6 text-[#0b63ce] dark:text-sky-400" />
          )}
          {isPolicies ? 'Store Policies' : 'Frequently Asked Questions'}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {isPolicies
            ? 'Official warranty, shipping, privacy, and return guidelines.'
            : 'Quick answers about ordering, delivery, warranty, and reseller accounts.'}
        </p>
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1625] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          {isPolicies
            ? 'No published store policies are available right now.'
            : 'No published FAQs are available right now.'}
        </div>
      ) : isPolicies ? (
        <div className="space-y-4">
          {items.map((policy) => (
            <article
              key={policy.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1625] p-5 sm:p-6 space-y-2"
            >
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                {policy.title}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                {policy.content}
              </p>
            </article>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((faq) => {
            const isOpen = openFaqId === faq.id;
            return (
              <div
                key={faq.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1625] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left"
                >
                  <span className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                    {faq.question}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 pb-4 pt-1 border-t border-slate-100 dark:border-slate-800 text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                    {faq.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
