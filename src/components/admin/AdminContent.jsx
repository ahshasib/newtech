import { useState, useEffect, useCallback } from 'react';
import {
  Save,
  Wrench,
  Globe,
  Image as ImageIcon,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Edit3,
  FileText,
  HelpCircle,
  X,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext.jsx';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { apiClient } from '../../lib/apiClient.js';
import ToggleSwitch from '../common/ToggleSwitch.jsx';
import ConfirmDialog from '../common/ConfirmDialog.jsx';
import ProductImageUploader from './ProductImageUploader.jsx';

const BACKDROP_OPTIONS = [
  { label: 'Dark Slate', value: 'bg-slate-900' },
  { label: 'Pure Black', value: 'bg-[#000000]' },
  { label: 'Warm Orange', value: 'bg-[#f97316]' },
  { label: 'Sky Gradient', value: 'bg-gradient-to-r from-[#cfe6ff] via-[#ebf5ff] to-[#dceeff]' },
  { label: 'Midnight Blue', value: 'bg-gradient-to-r from-[#0b1324] via-[#102a52] to-[#0b1324]' },
];

const EMPTY_SLIDE_FORM = {
  title: '',
  subtitle: '',
  description: '',
  ctaLabel: '',
  ctaLink: '/shop',
  backdrop: 'bg-slate-900',
  theme: 'dark',
  isActive: true,
  images: [],
};

const EMPTY_POLICY_FORM = {
  title: '',
  content: '',
  isActive: true,
};

const EMPTY_FAQ_FORM = {
  question: '',
  answer: '',
  isActive: true,
};

export default function AdminContent({ maintenanceOnly = false }) {
  const { siteSettings, updateSiteSettings, backendReady, showToast } = useStore();
  const { isBn } = useLanguage();

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmState, setConfirmState] = useState(null);

  // Storefront profile & maintenance fields
  const [profileForm, setProfileForm] = useState({
    announcement: siteSettings?.announcement || '',
    promoBannerText: siteSettings?.promoBannerText || '',
    address: siteSettings?.address || '',
    supportEmail: siteSettings?.supportEmail || '',
    maintenanceTitle: siteSettings?.maintenanceTitle || '',
    maintenanceMessage: siteSettings?.maintenanceMessage || '',
  });

  // Logo state (server-authoritative)
  const [logoState, setLogoState] = useState({
    storeName: siteSettings?.storeName || 'TechVault',
    logoUrl: siteSettings?.logoUrl || '',
    logoAlt: siteSettings?.logoAlt || 'TechVault',
    logoProvider: siteSettings?.logoProvider || '',
    logoPublicId: siteSettings?.logoPublicId || '',
  });
  const [logoDraftImages, setLogoDraftImages] = useState([]);

  // Hero slides state (server-authoritative)
  const [slides, setSlides] = useState([]);
  const [newSlide, setNewSlide] = useState(EMPTY_SLIDE_FORM);
  const [editingSlideId, setEditingSlideId] = useState(null);
  const [editSlideForm, setEditSlideForm] = useState(EMPTY_SLIDE_FORM);

  // Policies state (server-authoritative)
  const [policies, setPolicies] = useState([]);
  const [newPolicy, setNewPolicy] = useState(EMPTY_POLICY_FORM);
  const [editingPolicyId, setEditingPolicyId] = useState(null);
  const [editPolicyForm, setEditPolicyForm] = useState(EMPTY_POLICY_FORM);

  // FAQs state (server-authoritative)
  const [faqs, setFaqs] = useState([]);
  const [newFaq, setNewFaq] = useState(EMPTY_FAQ_FORM);
  const [editingFaqId, setEditingFaqId] = useState(null);
  const [editFaqForm, setEditFaqForm] = useState(EMPTY_FAQ_FORM);

  const inputCls =
    'w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0a111f] text-sm text-slate-900 dark:text-slate-100';
  const textareaCls =
    'w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0a111f] text-xs text-slate-900 dark:text-slate-100';

  const syncFromServerPayload = useCallback(
    (res) => {
      if (res.branding) {
        const b = res.branding;
        const nextStoreName = b.storeName || 'TechVault';
        setLogoState({ ...b, storeName: nextStoreName, logoAlt: nextStoreName });
        setLogoDraftImages(
          b.logoUrl
            ? [
                {
                  id: b.logoPublicId || 'site-logo',
                  url: b.logoUrl,
                  provider: b.logoProvider || 'supabase',
                  publicId: b.logoPublicId || '',
                  isPrimary: true,
                  altText: nextStoreName,
                },
              ]
            : []
        );
        updateSiteSettings(
          {
            storeName: nextStoreName,
            logoUrl: b.logoUrl || '',
            logoAlt: nextStoreName,
            logoProvider: b.logoProvider || '',
            logoPublicId: b.logoPublicId || '',
          },
          { silent: true, persistLocal: false }
        );
      }
      if (Array.isArray(res.heroSlides)) {
        setSlides(res.heroSlides);
        if (res.heroSlidesConfigured) {
          updateSiteSettings(
            { heroSlidesConfigured: true, heroSlides: res.heroSlides },
            { silent: true, persistLocal: false }
          );
        }
      }
      if (Array.isArray(res.policies)) {
        setPolicies(res.policies);
        updateSiteSettings({ storePolicies: res.policies }, { silent: true, persistLocal: false });
      }
      if (Array.isArray(res.faqs)) {
        setFaqs(res.faqs);
        updateSiteSettings({ storeFaqs: res.faqs }, { silent: true, persistLocal: false });
      }
      if (res.storeProfile && typeof res.storeProfile === 'object') {
        setProfileForm((prev) => ({
          ...prev,
          announcement: res.storeProfile.announcement ?? prev.announcement ?? '',
          promoBannerText: res.storeProfile.promoBannerText ?? prev.promoBannerText ?? '',
          address: res.storeProfile.address ?? prev.address ?? '',
          supportEmail: res.storeProfile.supportEmail ?? prev.supportEmail ?? '',
          maintenanceTitle: res.storeProfile.maintenanceTitle ?? prev.maintenanceTitle ?? '',
          maintenanceMessage: res.storeProfile.maintenanceMessage ?? prev.maintenanceMessage ?? '',
        }));
        const { storeName: _ignoredStoreName, ...cleanProfile } = res.storeProfile;
        updateSiteSettings(cleanProfile, { silent: true, persistLocal: false });
      }
    },
    [updateSiteSettings]
  );

  const loadServerContent = useCallback(async () => {
    if (!backendReady) {
      setLoadError(
        isBn
          ? 'Supabase সার্ভার সংযুক্ত নয়। পরিবর্তন সংরক্ষণ করতে ব্যাকএন্ড সংযোগ প্রয়োজন।'
          : 'Backend database is not connected. Connect Supabase to load and save Website Content.'
      );
      return;
    }
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiClient.get('/api/admin/content');
      if (!res?.ok) throw new Error(res?.error || 'Failed to load website content.');
      syncFromServerPayload(res);
    } catch (err) {
      setLoadError(err?.message || 'Failed to load website content.');
    } finally {
      setLoading(false);
    }
  }, [backendReady, isBn, syncFromServerPayload]);

  useEffect(() => {
    if (maintenanceOnly) return;
    loadServerContent();
  }, [maintenanceOnly, loadServerContent]);

  useEffect(() => {
    if (maintenanceOnly) {
      setProfileForm((prev) => ({
        ...prev,
        maintenanceTitle: siteSettings?.maintenanceTitle || '',
        maintenanceMessage: siteSettings?.maintenanceMessage || '',
      }));
    }
  }, [maintenanceOnly, siteSettings?.maintenanceTitle, siteSettings?.maintenanceMessage]);

  const executeConfirm = async () => {
    if (!confirmState) return;
    setBusy(true);
    try {
      await confirmState.action();
    } catch (err) {
      showToast(err?.message || (isBn ? 'সংরক্ষণ ব্যর্থ হয়েছে।' : 'Action failed.'), 'error');
    } finally {
      setBusy(false);
      setConfirmState(null);
    }
  };

  // ---- Maintenance Only View ----
  if (maintenanceOnly) {
    const saveMaintenanceProfile = async (patch, successMsg) => {
      if (!backendReady) {
        throw new Error(isBn ? 'সার্ভার সংযুক্ত নয়।' : 'Backend is not connected.');
      }
      const res = await apiClient.put('/api/admin/settings/store_profile', {
        value: patch,
        isPublic: true,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to save maintenance settings.');
      updateSiteSettings(res.setting?.value || patch, { silent: true, persistLocal: false });
      showToast(successMsg, 'success');
    };

    return (
      <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5 max-w-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Wrench className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {isBn ? 'ওয়েবসাইট রক্ষণাবেক্ষণ মোড' : 'Website Maintenance Mode'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isBn
                  ? 'সক্রিয় থাকলে সাধারণ ভিজিটররা রক্ষণাবেক্ষণ বার্তা দেখবেন, তবে অ্যাডমিনরা পূর্ণ অ্যাক্সেস পাবেন।'
                  : 'When enabled, regular visitors see the maintenance screen while Administrators keep full access.'}
              </p>
            </div>
          </div>
          <ToggleSwitch
            checked={Boolean(siteSettings.maintenanceMode)}
            onChange={(val) =>
              setConfirmState({
                title: val
                  ? isBn ? 'রক্ষণাবেক্ষণ মোড চালু করবেন?' : 'Enable Maintenance Mode?'
                  : isBn ? 'রক্ষণাবেক্ষণ মোড বন্ধ করবেন?' : 'Disable Maintenance Mode?',
                message: val
                  ? isBn ? 'সাধারণ ভিজিটররা সাময়িকভাবে স্টোরফ্রন্ট দেখতে পারবেন না।' : 'Public visitors will temporarily see the maintenance screen.'
                  : isBn ? 'স্টোরফ্রন্ট পুনরায় সবার জন্য উন্মুক্ত হবে।' : 'The storefront will immediately reopen to visitors.',
                variant: val ? 'warning' : 'primary',
                action: async () =>
                  saveMaintenanceProfile(
                    { maintenanceMode: val },
                    val ? 'Maintenance mode enabled' : 'Maintenance mode disabled'
                  ),
              })
            }
            label="Toggle global maintenance mode"
          />
        </div>

        <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              {isBn ? 'রক্ষণাবেক্ষণ শিরোনাম' : 'Maintenance Title'}
            </label>
            <input
              value={profileForm.maintenanceTitle}
              onChange={(e) => setProfileForm({ ...profileForm, maintenanceTitle: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              {isBn ? 'ভিজিটর বার্তা' : 'Visitor Announcement Message'}
            </label>
            <textarea
              rows={4}
              value={profileForm.maintenanceMessage}
              onChange={(e) => setProfileForm({ ...profileForm, maintenanceMessage: e.target.value })}
              className={textareaCls}
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              setConfirmState({
                title: isBn ? 'রক্ষণাবেক্ষণ বার্তা সংরক্ষণ করবেন?' : 'Save Maintenance Message?',
                message: isBn ? 'নতুন শিরোনাম ও বার্তা সংরক্ষিত হবে।' : 'Updated title and message will be saved to Supabase.',
                variant: 'primary',
                action: async () =>
                  saveMaintenanceProfile(
                    {
                      maintenanceTitle: profileForm.maintenanceTitle,
                      maintenanceMessage: profileForm.maintenanceMessage,
                    },
                    'Maintenance message saved'
                  ),
              })
            }
            className="btn-premium-primary px-5 py-2.5 rounded-xl text-xs disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> {isBn ? 'বার্তা সংরক্ষণ করুন' : 'Save Maintenance Message'}
          </button>
        </div>

        <ConfirmDialog
          open={Boolean(confirmState)}
          title={confirmState?.title || ''}
          message={confirmState?.message || ''}
          variant={confirmState?.variant || 'warning'}
          busy={busy}
          onCancel={() => {
            if (!busy) setConfirmState(null);
          }}
          onConfirm={executeConfirm}
        />
      </div>
    );
  }

  // ---- LOGO HANDLERS ----
  const saveLogo = async () => {
    const picked = logoDraftImages[0] || null;
    if (picked?.url && /^data:/i.test(picked.url)) {
      throw new Error('Base64 images cannot be saved. Upload the logo through server storage.');
    }
    const normalizedStoreName = (logoState.storeName || siteSettings?.storeName || 'TechVault').trim() || 'TechVault';
    const res = await apiClient.put('/api/admin/content/logo', {
      storeName: normalizedStoreName,
      logoUrl: picked?.url || '',
      logoAlt: normalizedStoreName,
      logoProvider: picked?.url ? (picked.provider === 'cloudinary' ? 'cloudinary' : picked.provider === 'supabase' ? 'supabase' : 'external') : '',
      logoPublicId: picked?.url ? (picked.publicId || '') : '',
    });
    if (!res?.ok) throw new Error(res?.error || 'Failed to save logo.');
    const b = res.branding;
    const savedStoreName = b.storeName || normalizedStoreName;
    setLogoState({ ...b, storeName: savedStoreName, logoAlt: savedStoreName });
    updateSiteSettings(
      {
        storeName: savedStoreName,
        logoUrl: b.logoUrl || '',
        logoAlt: savedStoreName,
        logoProvider: b.logoProvider || '',
        logoPublicId: b.logoPublicId || '',
      },
      { silent: true, persistLocal: false }
    );
    showToast(isBn ? 'লোগো সফলভাবে সংরক্ষিত হয়েছে।' : 'Website logo saved to database.', 'success');
  };

  const deleteLogo = async () => {
    const res = await apiClient.delete('/api/admin/content/logo');
    if (!res?.ok) throw new Error(res?.error || 'Failed to delete logo.');
    const b = res.branding;
    setLogoState(b);
    setLogoDraftImages([]);
    updateSiteSettings(
      { logoUrl: '', logoProvider: '', logoPublicId: '' },
      { silent: true, persistLocal: false }
    );
    showToast(isBn ? 'লোগো মুছে ফেলা হয়েছে।' : 'Website logo removed.', 'success');
  };

  // ---- HERO SLIDE HANDLERS ----
  const handleCreateSlide = async (e) => {
    e.preventDefault();
    if (!backendReady) {
      showToast('Backend database is not connected.', 'error');
      return;
    }
    const img = newSlide.images[0];
    if (!img?.url) {
      showToast(isBn ? 'প্রথমে একটি হিরো ইমেজ আপলোড করুন।' : 'Please upload a hero image first.', 'error');
      return;
    }
    if (!newSlide.title.trim()) {
      showToast(isBn ? 'স্লাইডের শিরোনাম দিন।' : 'Please enter a slide heading.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.post('/api/admin/content/hero-slides', {
        title: newSlide.title.trim(),
        subtitle: newSlide.subtitle.trim(),
        description: newSlide.description.trim(),
        ctaLabel: newSlide.ctaLabel.trim(),
        ctaLink: newSlide.ctaLink.trim() || '/shop',
        image: img.url,
        provider: img.provider === 'cloudinary' ? 'cloudinary' : img.provider === 'supabase' ? 'supabase' : 'external',
        publicId: img.publicId || '',
        backdrop: newSlide.backdrop,
        theme: newSlide.theme,
        isActive: newSlide.isActive,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to add hero slide.');
      setSlides(res.heroSlides || []);
      updateSiteSettings({ heroSlidesConfigured: true, heroSlides: res.heroSlides || [] }, { silent: true, persistLocal: false });
      setNewSlide(EMPTY_SLIDE_FORM);
      showToast(isBn ? 'নতুন হিরো স্লাইড যোগ করা হয়েছে।' : 'Hero slide added.', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to add hero slide.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const startEditSlide = (slide) => {
    setEditingSlideId(slide.id);
    setEditSlideForm({
      title: slide.title || '',
      subtitle: slide.subtitle || '',
      description: slide.description || '',
      ctaLabel: slide.ctaLabel || '',
      ctaLink: slide.ctaLink || '/shop',
      backdrop: slide.backdrop || 'bg-slate-900',
      theme: slide.theme === 'light' ? 'light' : 'dark',
      isActive: slide.isActive !== false,
      images: slide.image
        ? [
            {
              id: slide.publicId || slide.id,
              url: slide.image,
              provider: slide.provider || 'external',
              publicId: slide.publicId || '',
              isPrimary: true,
              altText: slide.title || 'Slide image',
            },
          ]
        : [],
    });
  };

  const handleSaveEditSlide = async () => {
    const img = editSlideForm.images[0];
    if (!img?.url) {
      showToast(isBn ? 'স্লাইড ইমেজ খালি রাখা যাবে না।' : 'Slide image cannot be empty.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.patch(`/api/admin/content/hero-slides/${encodeURIComponent(editingSlideId)}`, {
        title: editSlideForm.title.trim(),
        subtitle: editSlideForm.subtitle.trim(),
        description: editSlideForm.description.trim(),
        ctaLabel: editSlideForm.ctaLabel.trim(),
        ctaLink: editSlideForm.ctaLink.trim() || '/shop',
        image: img.url,
        provider: img.provider === 'cloudinary' ? 'cloudinary' : img.provider === 'supabase' ? 'supabase' : 'external',
        publicId: img.publicId || '',
        backdrop: editSlideForm.backdrop,
        theme: editSlideForm.theme,
        isActive: editSlideForm.isActive,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to update hero slide.');
      setSlides(res.heroSlides || []);
      updateSiteSettings({ heroSlidesConfigured: true, heroSlides: res.heroSlides || [] }, { silent: true, persistLocal: false });
      setEditingSlideId(null);
      showToast(isBn ? 'হিরো স্লাইড আপডেট হয়েছে।' : 'Hero slide updated.', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to update hero slide.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSlide = async (slide, nextActive) => {
    setBusy(true);
    try {
      const res = await apiClient.patch(`/api/admin/content/hero-slides/${encodeURIComponent(slide.id)}`, {
        isActive: nextActive,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to update slide visibility.');
      setSlides(res.heroSlides || []);
      updateSiteSettings({ heroSlidesConfigured: true, heroSlides: res.heroSlides || [] }, { silent: true, persistLocal: false });
      showToast(nextActive ? 'Slide enabled' : 'Slide hidden from homepage', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to update slide visibility.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReorderSlides = async (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= slides.length) return;
    const copy = [...slides];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    setBusy(true);
    try {
      const res = await apiClient.put('/api/admin/content/hero-slides/reorder', {
        orderedIds: copy.map((s) => s.id),
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to reorder slides.');
      setSlides(res.heroSlides || []);
      updateSiteSettings({ heroSlidesConfigured: true, heroSlides: res.heroSlides || [] }, { silent: true, persistLocal: false });
      showToast('Slide order saved', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to reorder slides.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSlide = async (slideId) => {
    const res = await apiClient.delete(`/api/admin/content/hero-slides/${encodeURIComponent(slideId)}`);
    if (!res?.ok) throw new Error(res?.error || 'Failed to delete hero slide.');
    setSlides(res.heroSlides || []);
    updateSiteSettings({ heroSlidesConfigured: true, heroSlides: res.heroSlides || [] }, { silent: true, persistLocal: false });
    if (editingSlideId === slideId) setEditingSlideId(null);
    showToast('Hero slide deleted', 'success');
  };

  // ---- POLICY HANDLERS ----
  const handleCreatePolicy = async (e) => {
    e.preventDefault();
    if (!newPolicy.title.trim() || !newPolicy.content.trim()) {
      showToast('Policy title and content are required.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.post('/api/admin/content/policies', {
        title: newPolicy.title.trim(),
        content: newPolicy.content.trim(),
        isActive: newPolicy.isActive,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to add policy.');
      setPolicies(res.policies || []);
      updateSiteSettings({ storePolicies: res.policies || [] }, { silent: true, persistLocal: false });
      setNewPolicy(EMPTY_POLICY_FORM);
      showToast('Policy added', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to add policy.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditPolicy = async () => {
    if (!editPolicyForm.title.trim() || !editPolicyForm.content.trim()) {
      showToast('Policy title and content are required.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.patch(`/api/admin/content/policies/${encodeURIComponent(editingPolicyId)}`, {
        title: editPolicyForm.title.trim(),
        content: editPolicyForm.content.trim(),
        isActive: editPolicyForm.isActive,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to update policy.');
      setPolicies(res.policies || []);
      updateSiteSettings({ storePolicies: res.policies || [] }, { silent: true, persistLocal: false });
      setEditingPolicyId(null);
      showToast('Policy updated', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to update policy.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePolicy = async (policy, nextActive) => {
    setBusy(true);
    try {
      const res = await apiClient.patch(`/api/admin/content/policies/${encodeURIComponent(policy.id)}`, {
        isActive: nextActive,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to update policy status.');
      setPolicies(res.policies || []);
      updateSiteSettings({ storePolicies: res.policies || [] }, { silent: true, persistLocal: false });
      showToast(nextActive ? 'Policy published' : 'Policy hidden', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to update policy status.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReorderPolicies = async (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= policies.length) return;
    const copy = [...policies];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    setBusy(true);
    try {
      const res = await apiClient.put('/api/admin/content/policies/reorder', {
        orderedIds: copy.map((p) => p.id),
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to reorder policies.');
      setPolicies(res.policies || []);
      updateSiteSettings({ storePolicies: res.policies || [] }, { silent: true, persistLocal: false });
      showToast('Policy order saved', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to reorder policies.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePolicy = async (policyId) => {
    const res = await apiClient.delete(`/api/admin/content/policies/${encodeURIComponent(policyId)}`);
    if (!res?.ok) throw new Error(res?.error || 'Failed to delete policy.');
    setPolicies(res.policies || []);
    updateSiteSettings({ storePolicies: res.policies || [] }, { silent: true, persistLocal: false });
    if (editingPolicyId === policyId) setEditingPolicyId(null);
    showToast('Policy deleted', 'success');
  };

  // ---- FAQ HANDLERS ----
  const handleCreateFaq = async (e) => {
    e.preventDefault();
    if (!newFaq.question.trim() || !newFaq.answer.trim()) {
      showToast('Question and answer are required.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.post('/api/admin/content/faqs', {
        question: newFaq.question.trim(),
        answer: newFaq.answer.trim(),
        isActive: newFaq.isActive,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to add FAQ.');
      setFaqs(res.faqs || []);
      updateSiteSettings({ storeFaqs: res.faqs || [] }, { silent: true, persistLocal: false });
      setNewFaq(EMPTY_FAQ_FORM);
      showToast('FAQ added', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to add FAQ.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditFaq = async () => {
    if (!editFaqForm.question.trim() || !editFaqForm.answer.trim()) {
      showToast('Question and answer are required.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.patch(`/api/admin/content/faqs/${encodeURIComponent(editingFaqId)}`, {
        question: editFaqForm.question.trim(),
        answer: editFaqForm.answer.trim(),
        isActive: editFaqForm.isActive,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to update FAQ.');
      setFaqs(res.faqs || []);
      updateSiteSettings({ storeFaqs: res.faqs || [] }, { silent: true, persistLocal: false });
      setEditingFaqId(null);
      showToast('FAQ updated', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to update FAQ.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleFaq = async (faq, nextActive) => {
    setBusy(true);
    try {
      const res = await apiClient.patch(`/api/admin/content/faqs/${encodeURIComponent(faq.id)}`, {
        isActive: nextActive,
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to update FAQ status.');
      setFaqs(res.faqs || []);
      updateSiteSettings({ storeFaqs: res.faqs || [] }, { silent: true, persistLocal: false });
      showToast(nextActive ? 'FAQ published' : 'FAQ hidden', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to update FAQ status.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReorderFaqs = async (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= faqs.length) return;
    const copy = [...faqs];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    setBusy(true);
    try {
      const res = await apiClient.put('/api/admin/content/faqs/reorder', {
        orderedIds: copy.map((f) => f.id),
      });
      if (!res?.ok) throw new Error(res?.error || 'Failed to reorder FAQs.');
      setFaqs(res.faqs || []);
      updateSiteSettings({ storeFaqs: res.faqs || [] }, { silent: true, persistLocal: false });
      showToast('FAQ order saved', 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to reorder FAQs.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteFaq = async (faqId) => {
    const res = await apiClient.delete(`/api/admin/content/faqs/${encodeURIComponent(faqId)}`);
    if (!res?.ok) throw new Error(res?.error || 'Failed to delete FAQ.');
    setFaqs(res.faqs || []);
    updateSiteSettings({ storeFaqs: res.faqs || [] }, { silent: true, persistLocal: false });
    if (editingFaqId === faqId) setEditingFaqId(null);
    showToast('FAQ deleted', 'success');
  };

  // ---- STOREFRONT PROFILE HANDLER ----
  const saveStoreProfile = async () => {
    const res = await apiClient.put('/api/admin/settings/store_profile', {
      value: {
        announcement: profileForm.announcement.trim(),
        promoBannerText: profileForm.promoBannerText.trim(),
        address: profileForm.address.trim(),
        supportEmail: profileForm.supportEmail.trim(),
      },
      isPublic: true,
    });
    if (!res?.ok) throw new Error(res?.error || 'Failed to save storefront details.');
    updateSiteSettings(res.setting?.value || {}, { silent: true, persistLocal: false });
    showToast(isBn ? 'স্টোরফ্রন্ট তথ্য সংরক্ষিত হয়েছে।' : 'Storefront details saved to database.', 'success');
  };

  return (
    <div className="space-y-6">
      {/* Status Banner / Reload */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            {isBn ? 'ওয়েবসাইট কন্টেন্ট ব্যবস্থাপনা' : 'Website Content Management'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isBn
              ? 'লোগো, হিরো স্লাইড, স্টোর নীতিমালা ও FAQ সরাসরি Supabase ডাটাবেসে সংরক্ষিত হয়।'
              : 'Logo, hero slides, store policies, and FAQs are persisted directly in Supabase Database.'}
          </p>
        </div>
        <button
          type="button"
          onClick={loadServerContent}
          disabled={loading || busy}
          className="btn-premium-outline px-3.5 py-2 rounded-lg text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {isBn ? 'রিফ্রেশ' : 'Reload from DB'}
        </button>
      </div>

      {loadError && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 p-3.5 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}

      {/* 1. Website Logo Management */}
      <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#0b63ce] dark:text-sky-400" />
              {isBn ? 'ওয়েবসাইট লোগো ব্যবস্থাপনা' : 'Website Logo Management'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isBn
                ? 'এই লোগোটি ওয়েবসাইটের নেভবার ও ফুটারে প্রদর্শিত হবে। মুছে ফেললে ডিফল্ট TechVault লেখা দেখানো হবে।'
                : 'Displayed dynamically in the public Header and Footer. Remove it to show the default TechVault wordmark.'}
            </p>
          </div>
          {logoState.logoUrl && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setConfirmState({
                  title: isBn ? 'ওয়েবসাইট লোগো মুছে ফেলবেন?' : 'Delete Website Logo?',
                  message: isBn
                    ? 'ডাটাবেস ও স্টোরেজ থেকে বর্তমান লোগোটি সরানো হবে এবং ডিফল্ট টেক্সট লোগো দেখাবে।'
                    : 'This removes the stored logo from Supabase and restores the default wordmark.',
                  variant: 'danger',
                  action: deleteLogo,
                })
              }
              className="text-xs font-semibold text-rose-600 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {isBn ? 'লোগো মুছে ফেলুন' : 'Delete Logo'}
            </button>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-500 mb-1">
            {isBn ? 'স্টোর নাম (একক মূল উৎস)' : 'Store Name (Single Source of Truth)'}
          </label>
          <input
            value={logoState.storeName || ''}
            onChange={(e) => setLogoState((prev) => ({ ...prev, storeName: e.target.value }))}
            className={inputCls}
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {isBn
              ? 'পাবলিক হেডার/ফুটারের টেক্সট লোগো এবং লোগো ইমেজের Alt টেক্সট স্বয়ংক্রিয়ভাবে এই স্টোর নাম ব্যবহার করবে।'
              : 'Used as the public store name text fallback and automatically as the logo alt text across Header and Footer.'}
          </p>
        </div>

        <ProductImageUploader
          images={logoDraftImages}
          onChange={setLogoDraftImages}
          folder="logo"
          multiple={false}
          backendReady={backendReady}
          requireRemoteUpload
          label={isBn ? 'লোগো ছবি আপলোড / প্রতিস্থাপন করুন' : 'Upload / Replace Website Logo'}
        />

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={busy || !backendReady}
            onClick={() =>
              setConfirmState({
                title: isBn ? 'ওয়েবসাইট লোগো সংরক্ষণ করবেন?' : 'Save Website Logo?',
                message: isBn
                  ? 'নতুন লোগোটি Supabase-এ সংরক্ষিত হয়ে হেডার ও ফুটারে সাথে সাথে আপডেট হবে।'
                  : 'The new logo reference will be saved in Supabase and applied immediately across Header and Footer.',
                variant: 'primary',
                action: saveLogo,
              })
            }
            className="btn-premium-primary px-5 py-2.5 rounded-xl text-xs disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> {isBn ? 'লোগো সংরক্ষণ করুন' : 'Save Website Logo'}
          </button>
        </div>
      </div>

      {/* 2. Hero Section & Slide Management */}
      <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {isBn ? 'হিরো সেকশন ও স্লাইড ব্যবস্থাপনা' : 'Hero Section & Slide Management'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isBn
              ? 'প্রতিটি পরিবর্তন সরাসরি ডাটাবেসে সংরক্ষিত হয়। পাবলিক হোমপেজে কেবল সক্রিয় স্লাইডগুলো দেখানো হয়।'
              : 'Every add, edit, toggle, reorder, or delete saves directly to Supabase. Only active slides appear on the homepage.'}
          </p>
        </div>

        {/* Add New Slide Form */}
        <form
          onSubmit={handleCreateSlide}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0a111f] p-4 space-y-3"
        >
          <p className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-[#0b63ce]" />
            {isBn ? 'নতুন হিরো স্লাইড যোগ করুন' : 'Add New Hero Slide'}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              value={newSlide.title}
              onChange={(e) => setNewSlide({ ...newSlide, title: e.target.value })}
              placeholder={isBn ? 'শিরোনাম (আবশ্যিক)' : 'Slide Heading *'}
              className={inputCls}
            />
            <input
              value={newSlide.subtitle}
              onChange={(e) => setNewSlide({ ...newSlide, subtitle: e.target.value })}
              placeholder={isBn ? 'সাবটাইটেল (ঐচ্ছিক)' : 'Subtitle (optional)'}
              className={inputCls}
            />
            <input
              value={newSlide.ctaLabel}
              onChange={(e) => setNewSlide({ ...newSlide, ctaLabel: e.target.value })}
              placeholder={isBn ? 'বাটন লেখা (যেমন Shop Now)' : 'Button Text (optional, e.g. Shop Now)'}
              className={inputCls}
            />
            <input
              value={newSlide.ctaLink}
              onChange={(e) => setNewSlide({ ...newSlide, ctaLink: e.target.value })}
              placeholder={isBn ? 'বাটন URL (যেমন /shop)' : 'Button URL (e.g. /shop)'}
              className={inputCls}
            />
            <select
              value={newSlide.backdrop}
              onChange={(e) => setNewSlide({ ...newSlide, backdrop: e.target.value })}
              className={inputCls}
            >
              {BACKDROP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Backdrop: {opt.label}
                </option>
              ))}
            </select>
            <select
              value={newSlide.theme}
              onChange={(e) => setNewSlide({ ...newSlide, theme: e.target.value })}
              className={inputCls}
            >
              <option value="dark">Theme: Dark (light text)</option>
              <option value="light">Theme: Light (dark text)</option>
            </select>
          </div>
          <textarea
            rows={2}
            value={newSlide.description}
            onChange={(e) => setNewSlide({ ...newSlide, description: e.target.value })}
            placeholder={isBn ? 'সংক্ষিপ্ত বিবরণ (ঐচ্ছিক)' : 'Description (optional)'}
            className={textareaCls}
          />
          <ProductImageUploader
            images={newSlide.images}
            onChange={(imgs) => setNewSlide((prev) => ({ ...prev, images: imgs }))}
            folder="hero"
            multiple={false}
            backendReady={backendReady}
            requireRemoteUpload
            label={isBn ? 'হিরো ব্যানার ছবি *' : 'Hero Banner Image *'}
          />
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <ToggleSwitch
                checked={newSlide.isActive}
                onChange={(val) => setNewSlide((prev) => ({ ...prev, isActive: val }))}
                label="New slide active"
              />
              {newSlide.isActive ? (isBn ? 'সক্রিয়' : 'Active immediately') : (isBn ? 'খসড়া (লুকানো)' : 'Hidden draft')}
            </label>
            <button
              type="submit"
              disabled={busy || !backendReady}
              className="btn-premium-primary px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> {isBn ? 'স্লাইড সংরক্ষণ করুন' : 'Create Hero Slide'}
            </button>
          </div>
        </form>

        {/* Slides List */}
        {slides.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
            {isBn ? 'কোনো হিরো স্লাইড পাওয়া যায়নি। উপরে থেকে নতুন স্লাইড যোগ করুন।' : 'No hero slides configured in database yet. Add one above.'}
          </p>
        ) : (
          <div className="space-y-3">
            {slides.map((s, i) => {
              const isEditing = editingSlideId === s.id;
              return (
                <div
                  key={s.id}
                  className={`rounded-xl border overflow-hidden ${
                    s.isActive !== false
                      ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0a111f]'
                      : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-100/50 dark:bg-[#0a111f]/50 opacity-80'
                  }`}
                >
                  <div className="p-3.5 flex flex-col md:flex-row gap-4">
                    <div className="relative md:w-56 h-32 shrink-0 rounded-lg overflow-hidden bg-slate-900">
                      <img src={s.image} alt={s.title} className="w-full h-full object-cover" />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-950/80 text-white text-[10px] font-bold">
                        #{i + 1} {s.isActive === false ? '· Hidden' : ''}
                      </span>
                    </div>

                    {isEditing ? (
                      <div className="flex-1 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            value={editSlideForm.title}
                            onChange={(e) => setEditSlideForm({ ...editSlideForm, title: e.target.value })}
                            placeholder="Heading *"
                            className={inputCls}
                          />
                          <input
                            value={editSlideForm.subtitle}
                            onChange={(e) => setEditSlideForm({ ...editSlideForm, subtitle: e.target.value })}
                            placeholder="Subtitle"
                            className={inputCls}
                          />
                          <input
                            value={editSlideForm.ctaLabel}
                            onChange={(e) => setEditSlideForm({ ...editSlideForm, ctaLabel: e.target.value })}
                            placeholder="Button text"
                            className={inputCls}
                          />
                          <input
                            value={editSlideForm.ctaLink}
                            onChange={(e) => setEditSlideForm({ ...editSlideForm, ctaLink: e.target.value })}
                            placeholder="Button URL (/shop)"
                            className={inputCls}
                          />
                          <select
                            value={editSlideForm.backdrop}
                            onChange={(e) => setEditSlideForm({ ...editSlideForm, backdrop: e.target.value })}
                            className={inputCls}
                          >
                            {BACKDROP_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                Backdrop: {opt.label}
                              </option>
                            ))}
                          </select>
                          <select
                            value={editSlideForm.theme}
                            onChange={(e) => setEditSlideForm({ ...editSlideForm, theme: e.target.value })}
                            className={inputCls}
                          >
                            <option value="dark">Theme: Dark (light text)</option>
                            <option value="light">Theme: Light (dark text)</option>
                          </select>
                        </div>
                        <textarea
                          rows={2}
                          value={editSlideForm.description}
                          onChange={(e) => setEditSlideForm({ ...editSlideForm, description: e.target.value })}
                          placeholder="Description"
                          className={textareaCls}
                        />
                        <ProductImageUploader
                          images={editSlideForm.images}
                          onChange={(imgs) => setEditSlideForm((prev) => ({ ...prev, images: imgs }))}
                          folder="hero"
                          multiple={false}
                          backendReady={backendReady}
                          requireRemoteUpload
                          label="Replace Slide Image"
                        />
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleSaveEditSlide}
                            className="btn-premium-primary px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Save className="w-3.5 h-3.5" /> Save Changes
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setEditingSlideId(null)}
                            className="btn-premium-outline px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1"
                          >
                            <X className="w-3.5 h-3.5" /> Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex-1 flex flex-col justify-between gap-2 min-w-0">
                        <div className="space-y-1">
                          <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">{s.title}</p>
                          {s.subtitle && (
                            <p className="text-xs font-medium text-sky-700 dark:text-sky-400">{s.subtitle}</p>
                          )}
                          {s.description && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{s.description}</p>
                          )}
                          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            Link: {s.ctaLink || '/shop'} {s.ctaLabel ? `· CTA: "${s.ctaLabel}"` : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                            <ToggleSwitch
                              checked={s.isActive !== false}
                              onChange={(val) => handleToggleSlide(s, val)}
                              label="Toggle slide visibility"
                            />
                            {s.isActive !== false ? 'Active' : 'Hidden'}
                          </label>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => startEditSlide(s)}
                              className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              disabled={busy || i === 0}
                              onClick={() => handleReorderSlides(i, -1)}
                              className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center disabled:opacity-30"
                              title="Move up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy || i === slides.length - 1}
                              onClick={() => handleReorderSlides(i, 1)}
                              className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center disabled:opacity-30"
                              title="Move down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setConfirmState({
                                  title: 'Delete Hero Slide?',
                                  message: `Delete "${s.title}" permanently from Supabase?`,
                                  variant: 'danger',
                                  action: async () => handleDeleteSlide(s.id),
                                })
                              }
                              className="w-8 h-8 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 flex items-center justify-center hover:bg-rose-50 dark:hover:bg-rose-950/50"
                              title="Delete slide"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Store Policies Management */}
      <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#0b63ce] dark:text-sky-400" />
            {isBn ? 'স্টোর নীতিমালা ব্যবস্থাপনা' : 'Store Policies Management'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isBn
              ? 'নীতিমালা যোগ, সম্পাদনা, মুছে ফেলা, ক্রম পরিবর্তন এবং প্রকাশ/গোপন করুন।'
              : 'Add, edit, delete, reorder, and enable/disable store policies persisted in Supabase.'}
          </p>
        </div>

        <form
          onSubmit={handleCreatePolicy}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0a111f] p-4 space-y-3"
        >
          <input
            value={newPolicy.title}
            onChange={(e) => setNewPolicy({ ...newPolicy, title: e.target.value })}
            placeholder={isBn ? 'নীতিমালার শিরোনাম (যেমন Return & Refund Policy)' : 'Policy Title (e.g. Return & Refund Policy) *'}
            className={inputCls}
          />
          <textarea
            rows={3}
            value={newPolicy.content}
            onChange={(e) => setNewPolicy({ ...newPolicy, content: e.target.value })}
            placeholder={isBn ? 'নীতিমালার বিস্তারিত লিখুন...' : 'Policy Content *'}
            className={textareaCls}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <ToggleSwitch
                checked={newPolicy.isActive}
                onChange={(val) => setNewPolicy((prev) => ({ ...prev, isActive: val }))}
                label="New policy active"
              />
              {newPolicy.isActive ? 'Published' : 'Hidden'}
            </label>
            <button
              type="submit"
              disabled={busy || !backendReady}
              className="btn-premium-primary px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> Add Policy
            </button>
          </div>
        </form>

        {policies.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-5 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
            No store policies configured in database yet.
          </p>
        ) : (
          <div className="space-y-3">
            {policies.map((p, i) => {
              const isEditing = editingPolicyId === p.id;
              return (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0a111f] p-4 space-y-3"
                >
                  {isEditing ? (
                    <>
                      <input
                        value={editPolicyForm.title}
                        onChange={(e) => setEditPolicyForm({ ...editPolicyForm, title: e.target.value })}
                        className={inputCls}
                      />
                      <textarea
                        rows={4}
                        value={editPolicyForm.content}
                        onChange={(e) => setEditPolicyForm({ ...editPolicyForm, content: e.target.value })}
                        className={textareaCls}
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleSaveEditPolicy}
                          className="btn-premium-primary px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" /> Save Policy
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setEditingPolicyId(null)}
                          className="btn-premium-outline px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" /> Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            #{i + 1} · {p.title}
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 whitespace-pre-line">
                            {p.content}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <ToggleSwitch
                            checked={p.isActive !== false}
                            onChange={(val) => handleTogglePolicy(p, val)}
                            label="Toggle policy active"
                          />
                          {p.isActive !== false ? 'Published' : 'Hidden'}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setEditingPolicyId(p.id);
                              setEditPolicyForm({
                                title: p.title || '',
                                content: p.content || '',
                                isActive: p.isActive !== false,
                              });
                            }}
                            className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>
                          <button
                            type="button"
                            disabled={busy || i === 0}
                            onClick={() => handleReorderPolicies(i, -1)}
                            className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy || i === policies.length - 1}
                            onClick={() => handleReorderPolicies(i, 1)}
                            className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setConfirmState({
                                title: 'Delete Policy?',
                                message: `Delete "${p.title}" permanently from Supabase?`,
                                variant: 'danger',
                                action: async () => handleDeletePolicy(p.id),
                              })
                            }
                            className="w-8 h-8 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 flex items-center justify-center hover:bg-rose-50 dark:hover:bg-rose-950/50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. FAQs Management */}
      <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-[#0b63ce] dark:text-sky-400" />
            {isBn ? 'সাধারণ প্রশ্নাবলী (FAQ) ব্যবস্থাপনা' : 'Frequently Asked Questions (FAQs)'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isBn
              ? 'FAQ যোগ, সম্পাদনা, মুছে ফেলা, ক্রম পরিবর্তন এবং প্রকাশ/গোপন করুন।'
              : 'Add, edit, delete, reorder, and enable/disable FAQs persisted in Supabase.'}
          </p>
        </div>

        <form
          onSubmit={handleCreateFaq}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0a111f] p-4 space-y-3"
        >
          <input
            value={newFaq.question}
            onChange={(e) => setNewFaq({ ...newFaq, question: e.target.value })}
            placeholder={isBn ? 'প্রশ্ন লিখুন *' : 'Question *'}
            className={inputCls}
          />
          <textarea
            rows={3}
            value={newFaq.answer}
            onChange={(e) => setNewFaq({ ...newFaq, answer: e.target.value })}
            placeholder={isBn ? 'উত্তর লিখুন *' : 'Answer *'}
            className={textareaCls}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <ToggleSwitch
                checked={newFaq.isActive}
                onChange={(val) => setNewFaq((prev) => ({ ...prev, isActive: val }))}
                label="New FAQ active"
              />
              {newFaq.isActive ? 'Published' : 'Hidden'}
            </label>
            <button
              type="submit"
              disabled={busy || !backendReady}
              className="btn-premium-primary px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> Add FAQ
            </button>
          </div>
        </form>

        {faqs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-5 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
            No FAQs configured in database yet.
          </p>
        ) : (
          <div className="space-y-3">
            {faqs.map((f, i) => {
              const isEditing = editingFaqId === f.id;
              return (
                <div
                  key={f.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0a111f] p-4 space-y-3"
                >
                  {isEditing ? (
                    <>
                      <input
                        value={editFaqForm.question}
                        onChange={(e) => setEditFaqForm({ ...editFaqForm, question: e.target.value })}
                        className={inputCls}
                      />
                      <textarea
                        rows={3}
                        value={editFaqForm.answer}
                        onChange={(e) => setEditFaqForm({ ...editFaqForm, answer: e.target.value })}
                        className={textareaCls}
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleSaveEditFaq}
                          className="btn-premium-primary px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" /> Save FAQ
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setEditingFaqId(null)}
                          className="btn-premium-outline px-4 py-2 rounded-lg text-xs inline-flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" /> Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          #{i + 1} · {f.question}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 whitespace-pre-line">
                          {f.answer}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <ToggleSwitch
                            checked={f.isActive !== false}
                            onChange={(val) => handleToggleFaq(f, val)}
                            label="Toggle FAQ active"
                          />
                          {f.isActive !== false ? 'Published' : 'Hidden'}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setEditingFaqId(f.id);
                              setEditFaqForm({
                                question: f.question || '',
                                answer: f.answer || '',
                                isActive: f.isActive !== false,
                              });
                            }}
                            className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>
                          <button
                            type="button"
                            disabled={busy || i === 0}
                            onClick={() => handleReorderFaqs(i, -1)}
                            className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy || i === faqs.length - 1}
                            onClick={() => handleReorderFaqs(i, 1)}
                            className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setConfirmState({
                                title: 'Delete FAQ?',
                                message: `Delete "${f.question}" permanently from Supabase?`,
                                variant: 'danger',
                                action: async () => handleDeleteFaq(f.id),
                              })
                            }
                            className="w-8 h-8 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 flex items-center justify-center hover:bg-rose-50 dark:hover:bg-rose-950/50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 5. Storefront Content & Contact Details */}
      <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#0b63ce] dark:text-sky-400" />
            {isBn ? 'স্টোরফ্রন্ট কন্টেন্ট ও যোগাযোগ তথ্য' : 'Storefront Content & Contact Details'}
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              {isBn ? 'হেডার ঘোষণা' : 'Header Announcement'}
            </label>
            <input
              value={profileForm.announcement}
              onChange={(e) => setProfileForm({ ...profileForm, announcement: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              {isBn ? 'প্রোমো ব্যানার লেখা' : 'Promo Banner Copy'}
            </label>
            <input
              value={profileForm.promoBannerText}
              onChange={(e) => setProfileForm({ ...profileForm, promoBannerText: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              {isBn ? 'ফুটার / শোরুম ঠিকানা' : 'Footer / Showroom Address'}
            </label>
            <input
              value={profileForm.address}
              onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              {isBn ? 'সাপোর্ট ইমেইল' : 'Support Email'}
            </label>
            <input
              value={profileForm.supportEmail}
              onChange={(e) => setProfileForm({ ...profileForm, supportEmail: e.target.value })}
              className={inputCls}
            />
          </div>
        </div>
        <button
          type="button"
          disabled={busy || !backendReady}
          onClick={() =>
            setConfirmState({
              title: isBn ? 'স্টোরফ্রন্ট তথ্য সংরক্ষণ করবেন?' : 'Save Storefront Details?',
              message: isBn
                ? 'ঘোষণা ও যোগাযোগের তথ্য Supabase-এ সংরক্ষিত হবে।'
                : 'Announcements and contact details will be saved to Supabase.',
              variant: 'primary',
              action: saveStoreProfile,
            })
          }
          className="btn-premium-primary px-5 py-2.5 rounded-xl text-xs disabled:opacity-50"
        >
          <Save className="w-4 h-4" /> {isBn ? 'তথ্য সংরক্ষণ করুন' : 'Save Storefront Details'}
        </button>
      </div>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        variant={confirmState?.variant || 'warning'}
        busy={busy}
        onCancel={() => {
          if (!busy) setConfirmState(null);
        }}
        onConfirm={executeConfirm}
      />
    </div>
  );
}
