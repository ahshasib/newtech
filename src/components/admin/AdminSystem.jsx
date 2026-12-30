import { useState, useEffect, useCallback } from 'react';
import {
  Bell,
  Shield,
  Save,
  CheckCheck,
  BarChart3,
  History,
  MessageCircle,
  Search,
  UserPlus,
  UserCog,
  Loader2,
  ExternalLink,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext.jsx';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { apiClient } from '../../lib/apiClient.js';
import { formatBDT, getStatusStyles, isWhatsAppConfigured } from '../../lib/utils.js';
import ConfirmDialog from '../common/ConfirmDialog.jsx';

const DEFAULT_NOTIFICATIONS_CONFIG = {
  orderPlacedEmail: true,
  lowStockAlert: true,
  resellerApplicationAlert: true,
  dailyDigest: false,
};

const ROLE_OPTIONS = ['customer', 'reseller', 'admin'];

function stripStoreName(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const { storeName: _ignored, ...rest } = obj;
  return rest;
}

export default function AdminSystem({ mode = 'settings', onNavigateContent }) {
  const {
    user,
    siteSettings,
    updateSiteSettings,
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    activityLogs,
    loginHistory,
    orders,
    allProducts,
    resellers,
    backendReady,
  } = useStore();
  const { isBn } = useLanguage();

  // Store Settings state (persisted in site_settings.store_profile via server API)
  const [storeForm, setStoreForm] = useState({
    hotline: siteSettings?.hotline || '',
    whatsappNumber: siteSettings?.whatsappNumber || '',
    whatsappDefaultMessage: siteSettings?.whatsappDefaultMessage || '',
  });
  const [notifConfig, setNotifConfig] = useState({
    ...DEFAULT_NOTIFICATIONS_CONFIG,
    ...(siteSettings?.notificationsConfig || {}),
  });
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsLoadError, setSettingsLoadError] = useState('');
  const [storeSaving, setStoreSaving] = useState(false);
  const [storeFeedback, setStoreFeedback] = useState({ type: '', text: '' });
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifFeedback, setNotifFeedback] = useState({ type: '', text: '' });
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);

  const [remoteLogs, setRemoteLogs] = useState(null);

  // Protected Grant Admin Access state (existing admins only — unchanged)
  const [adminSearch, setAdminSearch] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [grantNote, setGrantNote] = useState('');
  const [grantTarget, setGrantTarget] = useState(null);
  const [grantBusy, setGrantBusy] = useState(false);
  const [grantFeedback, setGrantFeedback] = useState({ type: '', text: '' });

  // User Role Management state (backed by POST /api/admin/users/:id/role)
  const [roleSearch, setRoleSearch] = useState('');
  const [roleResults, setRoleResults] = useState([]);
  const [searchingRoleUsers, setSearchingRoleUsers] = useState(false);
  const [roleSearchError, setRoleSearchError] = useState('');
  const [roleNote, setRoleNote] = useState('');
  const [pendingRoleChange, setPendingRoleChange] = useState(null); // { user, nextRole }
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleFeedback, setRoleFeedback] = useState({ type: '', text: '' });

  const loadSettingsFromServer = useCallback(async () => {
    if (mode !== 'settings') return;
    if (!backendReady) {
      setSettingsLoadError(
        isBn
          ? 'ডাটাবেস ব্যাকএন্ড সংযুক্ত নয়। সেটিংস লোড বা সংরক্ষণ করতে Supabase সংযোগ প্রয়োজন।'
          : 'Database backend is not ready. Supabase connection is required to load or save settings.'
      );
      return;
    }
    setSettingsLoading(true);
    setSettingsLoadError('');
    try {
      const [profileRes, notifRes] = await Promise.allSettled([
        apiClient.get('/api/admin/settings/store_profile'),
        apiClient.get('/api/admin/settings/notifications_config'),
      ]);

      const errors = [];

      if (profileRes.status === 'fulfilled' && profileRes.value?.ok) {
        const cleanProfile = stripStoreName(profileRes.value.storeProfile);
        setStoreForm({
          hotline: cleanProfile.hotline ?? '',
          whatsappNumber: cleanProfile.whatsappNumber ?? '',
          whatsappDefaultMessage: cleanProfile.whatsappDefaultMessage ?? '',
        });
        updateSiteSettings(cleanProfile, { silent: true, persistLocal: false });
      } else {
        const errMsg =
          profileRes.status === 'rejected'
            ? profileRes.reason?.message
            : profileRes.value?.error;
        errors.push(errMsg || 'Failed to load store_profile from database.');
      }

      if (notifRes.status === 'fulfilled' && notifRes.value?.ok) {
        const cfg = {
          ...DEFAULT_NOTIFICATIONS_CONFIG,
          ...(notifRes.value.notificationsConfig || {}),
        };
        setNotifConfig(cfg);
        updateSiteSettings({ notificationsConfig: cfg }, { silent: true, persistLocal: false });
      } else {
        const errMsg =
          notifRes.status === 'rejected'
            ? notifRes.reason?.message
            : notifRes.value?.error;
        errors.push(errMsg || 'Failed to load notifications_config from database.');
      }

      if (errors.length > 0) {
        setSettingsLoadError(errors.join(' '));
      }
    } finally {
      setSettingsLoading(false);
    }
  }, [mode, backendReady, isBn, updateSiteSettings]);

  useEffect(() => {
    if (mode === 'settings') {
      loadSettingsFromServer();
    }
  }, [mode, loadSettingsFromServer]);

  // Search users for Grant Admin Access (existing behavior preserved)
  useEffect(() => {
    if (mode !== 'settings' || !backendReady) {
      setSearchResults([]);
      return;
    }
    const q = adminSearch.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearchingUsers(true);
      try {
        const res = await apiClient.get(`/api/admin/users?q=${encodeURIComponent(q)}&limit=10`);
        if (!cancelled && res?.ok && Array.isArray(res.users)) {
          setSearchResults(res.users);
        }
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearchingUsers(false);
      }
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, backendReady, adminSearch]);

  // Search users for User Role Management
  useEffect(() => {
    if (mode !== 'settings' || !backendReady) {
      setRoleResults([]);
      setRoleSearchError('');
      return;
    }
    const q = roleSearch.trim();
    if (q.length < 2) {
      setRoleResults([]);
      setRoleSearchError('');
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearchingRoleUsers(true);
      setRoleSearchError('');
      try {
        const res = await apiClient.get(`/api/admin/users?q=${encodeURIComponent(q)}&limit=10`);
        if (!cancelled && res?.ok && Array.isArray(res.users)) {
          setRoleResults(res.users);
        } else if (!cancelled) {
          setRoleResults([]);
          setRoleSearchError(res?.error || 'Could not search users.');
        }
      } catch (err) {
        if (!cancelled) {
          setRoleResults([]);
          setRoleSearchError(err?.message || 'Could not search users.');
        }
      } finally {
        if (!cancelled) setSearchingRoleUsers(false);
      }
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, backendReady, roleSearch]);

  const handleSaveStoreSettings = async () => {
    if (!backendReady) {
      setStoreFeedback({
        type: 'error',
        text: isBn
          ? 'ডাটাবেস ব্যাকএন্ড সংযুক্ত নয়।'
          : 'Database backend is not connected.',
      });
      setConfirmSaveOpen(false);
      return;
    }
    setStoreSaving(true);
    setStoreFeedback({ type: '', text: '' });
    try {
      const payload = {
        hotline: String(storeForm.hotline || '').trim(),
        whatsappNumber: String(storeForm.whatsappNumber || '').trim(),
        whatsappDefaultMessage: String(storeForm.whatsappDefaultMessage || '').trim(),
      };
      const res = await apiClient.put('/api/admin/settings/store_profile', {
        value: payload,
        isPublic: true,
      });
      if (!res?.ok) {
        setStoreFeedback({
          type: 'error',
          text: res?.error || (isBn ? 'স্টোর সেটিংস সংরক্ষণ করা যায়নি।' : 'Failed to save store settings.'),
        });
        return;
      }
      const savedProfile = stripStoreName(res.setting?.value || payload);
      setStoreForm({
        hotline: savedProfile.hotline ?? '',
        whatsappNumber: savedProfile.whatsappNumber ?? '',
        whatsappDefaultMessage: savedProfile.whatsappDefaultMessage ?? '',
      });
      updateSiteSettings(savedProfile, { silent: true, persistLocal: false });
      setStoreFeedback({
        type: 'success',
        text: isBn
          ? 'স্টোর সেটিংস Supabase ডাটাবেসে সংরক্ষিত হয়েছে।'
          : 'Store settings saved to Supabase database.',
      });
    } catch (err) {
      setStoreFeedback({
        type: 'error',
        text: err?.message || (isBn ? 'স্টোর সেটিংস সংরক্ষণ করা যায়নি।' : 'Failed to save store settings.'),
      });
    } finally {
      setStoreSaving(false);
      setConfirmSaveOpen(false);
    }
  };

  const handleToggleNotification = async (key, checked) => {
    if (!backendReady) {
      setNotifFeedback({
        type: 'error',
        text: isBn ? 'ডাটাবেস ব্যাকএন্ড সংযুক্ত নয়।' : 'Database backend is not connected.',
      });
      return;
    }
    const previousCfg = { ...notifConfig };
    const nextCfg = { ...notifConfig, [key]: Boolean(checked) };
    setNotifSaving(true);
    setNotifFeedback({ type: '', text: '' });
    try {
      const res = await apiClient.put('/api/admin/settings/notifications_config', {
        value: nextCfg,
        isPublic: false,
      });
      if (!res?.ok) {
        setNotifConfig(previousCfg);
        setNotifFeedback({
          type: 'error',
          text: res?.error || (isBn ? 'নোটিফিকেশন পছন্দ সংরক্ষণ করা যায়নি।' : 'Failed to save notification preferences.'),
        });
        return;
      }
      const savedCfg = {
        ...DEFAULT_NOTIFICATIONS_CONFIG,
        ...(res.setting?.value || nextCfg),
      };
      setNotifConfig(savedCfg);
      updateSiteSettings({ notificationsConfig: savedCfg }, { silent: true, persistLocal: false });
      setNotifFeedback({
        type: 'success',
        text: isBn
          ? 'নোটিফিকেশন পছন্দসমূহ ব্যক্তিগত ডাটাবেস সেটিংসে সংরক্ষিত হয়েছে।'
          : 'Notification preferences saved privately to Supabase.',
      });
    } catch (err) {
      setNotifConfig(previousCfg);
      setNotifFeedback({
        type: 'error',
        text: err?.message || (isBn ? 'নোটিফিকেশন পছন্দ সংরক্ষণ করা যায়নি।' : 'Failed to save notification preferences.'),
      });
    } finally {
      setNotifSaving(false);
    }
  };

  const syncUserRoleInLists = (targetId, nextRole) => {
    setSearchResults((prev) => prev.map((u) => (u.id === targetId ? { ...u, role: nextRole } : u)));
    setRoleResults((prev) => prev.map((u) => (u.id === targetId ? { ...u, role: nextRole } : u)));
  };

  const handleConfirmGrantAdmin = async () => {
    if (!grantTarget) return;
    setGrantBusy(true);
    setGrantFeedback({ type: '', text: '' });
    try {
      const res = await apiClient.post(`/api/admin/users/${grantTarget.id}/grant-admin`, {
        note: grantNote.trim(),
      });
      if (!res?.ok) {
        setGrantFeedback({
          type: 'error',
          text: res?.error || (isBn ? 'অ্যাডমিন অ্যাক্সেস দেওয়া যায়নি।' : 'Could not grant admin role.'),
        });
      } else {
        setGrantFeedback({
          type: 'success',
          text: isBn
            ? `${grantTarget.email} কে অ্যাডমিন রোল প্রদান করা হয়েছে এবং অডিট লগে রেকর্ড করা হয়েছে।`
            : `Admin access granted to ${grantTarget.email} and recorded in the audit log.`,
        });
        syncUserRoleInLists(grantTarget.id, 'admin');
        setGrantNote('');
      }
    } catch (err) {
      setGrantFeedback({
        type: 'error',
        text: err?.message || (isBn ? 'অ্যাডমিন অ্যাক্সেস দেওয়া যায়নি।' : 'Could not grant admin role.'),
      });
    } finally {
      setGrantBusy(false);
      setGrantTarget(null);
    }
  };

  const handleConfirmRoleChange = async () => {
    if (!pendingRoleChange) return;
    const { target, nextRole } = pendingRoleChange;
    setRoleBusy(true);
    setRoleFeedback({ type: '', text: '' });
    try {
      const res = await apiClient.post(`/api/admin/users/${target.id}/role`, {
        role: nextRole,
        note: roleNote.trim(),
      });
      if (!res?.ok) {
        setRoleFeedback({
          type: 'error',
          text: res?.error || (isBn ? 'ব্যবহারকারীর রোল পরিবর্তন করা যায়নি।' : 'Could not change user role.'),
        });
        return;
      }
      const updatedRole = res.result?.newRole || nextRole;
      syncUserRoleInLists(target.id, updatedRole);
      setRoleNote('');
      setRoleFeedback({
        type: 'success',
        text: isBn
          ? `${target.email} এর রোল ${target.role} থেকে ${updatedRole}-এ পরিবর্তন করা হয়েছে এবং অডিট লগে রেকর্ড করা হয়েছে।`
          : `Role for ${target.email} updated from ${target.role} to ${updatedRole} and recorded in the audit log.`,
      });
    } catch (err) {
      setRoleFeedback({
        type: 'error',
        text: err?.message || (isBn ? 'ব্যবহারকারীর রোল পরিবর্তন করা যায়নি।' : 'Could not change user role.'),
      });
    } finally {
      setRoleBusy(false);
      setPendingRoleChange(null);
    }
  };

  const getRoleChangeMessage = () => {
    if (!pendingRoleChange) return '';
    const { target, nextRole } = pendingRoleChange;
    const who = `${target.full_name || target.email} (${target.email})`;
    if (nextRole === 'admin' && target.role === 'reseller') {
      return isBn
        ? `${who}-কে reseller থেকে পূর্ণ admin অ্যাক্সেস দেওয়া হবে। বিদ্যমান রিসেলার প্রোফাইল, ওয়ালেট ব্যালেন্স ও অর্ডার হিস্টোরি অক্ষত থাকবে।`
        : `Promote ${who} from reseller to full administrator? Existing reseller profile, wallet balances, orders, and withdrawal history will be preserved.`;
    }
    if (nextRole === 'admin') {
      return isBn
        ? `${who}-কে পূর্ণ অ্যাডমিন অ্যাক্সেস প্রদান করা হবে। এই পরিবর্তনটি অডিট লগে সংরক্ষিত হবে।`
        : `Grant full administrator privileges to ${who}? This change is recorded in the audit log.`;
    }
    if (target.role === 'admin') {
      return isBn
        ? `${who}-এর অ্যাডমিন অ্যাক্সেস প্রত্যাহার করে ${nextRole} রোল দেওয়া হবে। সর্বশেষ সক্রিয় অ্যাডমিনকে ডিমোট করা যাবে না।`
        : `Revoke administrator privileges from ${who} and change role to ${nextRole}? The last active administrator cannot be demoted.`;
    }
    if (target.role === 'reseller' && nextRole === 'customer') {
      return isBn
        ? `${who}-কে reseller থেকে customer-এ পরিবর্তন করা হবে। কোনো পেন্ডিং উইথড্রয়াল থাকলে পরিবর্তন বাতিল হবে। রিসেলার ইতিহাস সংরক্ষিত থাকবে এবং রিসেলার প্রোফাইল Suspended হবে।`
        : `Change ${who} from reseller to customer? Demotion is blocked if pending withdrawal requests exist. Historical orders, earnings, and withdrawals remain preserved while the reseller profile is suspended.`;
    }
    return isBn
      ? `${who}-কে customer থেকে reseller-এ পরিবর্তন করা হবে। একটি সক্রিয় রিসেলার প্রোফাইল তৈরি বা পুনরায় সক্রিয় করা হবে।`
      : `Promote ${who} from customer to reseller? An active reseller profile will be created or reactivated.`;
  };

  useEffect(() => {
    if (mode !== 'logs' || !backendReady) {
      setRemoteLogs(null);
      return;
    }
    let cancelled = false;
    apiClient
      .get('/api/admin/logs?limit=200')
      .then((res) => {
        if (!cancelled && res?.ok && Array.isArray(res.logs)) {
          setRemoteLogs(
            res.logs.map((l) => ({
              id: l.id,
              actor: l.actor_name || 'Admin',
              role: l.actor_role || 'admin',
              action: l.action,
              target: l.description || l.target || '',
              timestamp: (l.created_at || '').replace('T', ' ').slice(0, 19),
            }))
          );
        }
      })
      .catch(() => {
        if (!cancelled) setRemoteLogs(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, backendReady]);

  const inputCls =
    'w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0a111f] text-sm text-slate-900 dark:text-slate-100';

  if (mode === 'notifications') {
    const unread = notifications.filter((n) => !n.read).length;
    return (
      <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#0b63ce] dark:text-sky-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {isBn ? `নোটিফিকেশন (${unread} অপঠিত)` : `Notifications (${unread} unread)`}
            </h3>
          </div>
          {notifications.length > 0 && (
            <button type="button" onClick={markAllNotificationsRead} className="text-xs font-semibold text-[#0b63ce] dark:text-sky-400 inline-flex items-center gap-1 hover:underline">
              <CheckCheck className="w-4 h-4" /> {isBn ? 'সব পঠিত চিহ্নিত করুন' : 'Mark all read'}
            </button>
          )}
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {notifications.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => markNotificationRead(n.id)}
              className={`w-full text-left px-5 py-4 flex items-start justify-between gap-3 transition-colors ${
                n.read ? 'opacity-70' : 'bg-blue-50/40 dark:bg-sky-950/20'
              }`}
            >
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{n.title}</p>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{n.message}</p>
              </div>
              <span className="text-[11px] text-slate-400 shrink-0">{n.time}</span>
            </button>
          ))}
          {notifications.length === 0 && (
            <p className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              {isBn ? 'কোনো নতুন নোটিফিকেশন নেই।' : 'No notifications right now.'}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'logs') {
    const displayedLogs = remoteLogs !== null ? remoteLogs : activityLogs;
    return (
      <div className="space-y-5">
        <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
            <History className="w-4 h-4 text-[#0b63ce] dark:text-sky-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {isBn ? 'অ্যাডমিন অডিট ও অ্যাক্টিভিটি লগ' : 'Admin Audit & Activity Logs'}
            </h3>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {displayedLogs.map((l) => (
              <div key={l.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                <div>
                  <span className="font-bold text-slate-900 dark:text-slate-100">{l.actor}</span>
                  <span className="text-slate-400 mx-1.5">({l.role})</span>
                  <span className="font-semibold text-[#0b63ce] dark:text-sky-400">{l.action}</span>
                  <span className="text-slate-600 dark:text-slate-400 ml-1.5">— {l.target}</span>
                </div>
                <span className="font-mono text-slate-400 shrink-0">{l.timestamp}</span>
              </div>
            ))}
            {displayedLogs.length === 0 && (
              <p className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {isBn ? 'এখনো কোনো অডিট লগ রেকর্ড হয়নি।' : 'No admin audit logs recorded yet.'}
              </p>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {isBn ? 'সেশন লগইন হিস্টোরি' : 'Session Login History'}
            </h3>
          </div>
          <div className="touch-scroll-x">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-slate-50 dark:bg-[#0a111f] text-xs text-slate-500 text-left">
                <tr>
                  <th className="px-5 py-3 font-semibold">{isBn ? 'ব্যবহারকারী' : 'User'}</th>
                  <th className="px-4 py-3 font-semibold">{isBn ? 'ভূমিকা' : 'Role'}</th>
                  <th className="px-4 py-3 font-semibold">{isBn ? 'ডিভাইস' : 'Device'}</th>
                  <th className="px-4 py-3 font-semibold">{isBn ? 'উৎস' : 'Source'}</th>
                  <th className="px-5 py-3 font-semibold text-right">{isBn ? 'সময়' : 'Time'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loginHistory.map((h) => (
                  <tr key={h.id}>
                    <td className="px-5 py-3 text-xs"><p className="font-semibold">{h.user}</p><p className="text-slate-400">{h.email}</p></td>
                    <td className="px-4 py-3 text-xs capitalize">{h.role}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{h.device}</td>
                    <td className="px-4 py-3 text-xs font-mono text-slate-500">{h.ip}</td>
                    <td className="px-5 py-3 text-xs font-mono text-right text-slate-500">{h.timestamp}</td>
                  </tr>
                ))}
                {loginHistory.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-400">
                      {isBn ? 'কোনো লগইন রেকর্ড নেই।' : 'No login events recorded yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'analytics') {
    const gross = orders.reduce((s, o) => s + Number(o.total || o.sellingPriceTotal || 0), 0);
    const resellerGross = orders.filter((o) => o.type === 'reseller').reduce((s, o) => s + Number(o.sellingPriceTotal || o.total || 0), 0);
    const inventoryVal = allProducts.reduce((s, p) => s + Number(p.price || 0) * Number(p.stock || 0), 0);
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
            <p className="text-xs text-slate-500">{isBn ? 'মোট অর্ডার মূল্য' : 'Total Order Value'}</p>
            <p className="text-2xl font-bold font-mono text-[#0b63ce] dark:text-sky-400 mt-1">{formatBDT(gross)}</p>
          </div>
          <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
            <p className="text-xs text-slate-500">{isBn ? 'রিসেলার চ্যানেল শেয়ার' : 'Reseller Channel Share'}</p>
            <p className="text-2xl font-bold font-mono text-emerald-600 mt-1">
              {gross > 0 ? Math.round((resellerGross / gross) * 100) : 0}%
            </p>
          </div>
          <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
            <p className="text-xs text-slate-500">{isBn ? 'আনুমানিক ইনভেন্টরি মূল্য' : 'Estimated Inventory Value'}</p>
            <p className="text-2xl font-bold font-mono text-slate-900 dark:text-slate-100 mt-1">{formatBDT(inventoryVal)}</p>
          </div>
        </div>
        <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#0b63ce] dark:text-sky-400" />
            {isBn ? 'অপারেশনাল সারসংক্ষেপ' : 'Operational Summary'}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {isBn
              ? `মোট ${allProducts.length}টি পণ্য, ${resellers.length}জন রিসেলার এবং ${orders.length}টি অর্ডার। ডেলিভারি সম্পন্ন: ${orders.filter((o) => o.status === 'Delivered').length}, বাতিল: ${orders.filter((o) => o.status === 'Cancelled').length}।`
              : `Active catalog contains ${allProducts.length} SKUs across ${resellers.length} registered reseller partners and ${orders.length} tracked orders. Status distribution: ${orders.filter((o) => o.status === 'Delivered').length} delivered, ${orders.filter((o) => ['Shipped', 'Out for Delivery'].includes(o.status)).length} in transit, ${orders.filter((o) => o.status === 'Cancelled').length} cancelled.`}
          </p>
        </div>
      </div>
    );
  }

  // Default: Admin Settings
  const waOk = isWhatsAppConfigured(storeForm.whatsappNumber);
  const activeStoreName = siteSettings?.storeName || 'TechVault';

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
      {/* Settings Load Error Banner */}
      <div className="xl:col-span-2 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl px-5 py-3.5">
        <div>
          <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
            {isBn ? 'অ্যাডমিন সেটিংস (Supabase সার্ভার-চালিত)' : 'Admin Settings (Server-Persisted)'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isBn
              ? 'স্টোর কনটাক্ট ও নোটিফিকেশন পছন্দসমূহ সরাসরি Supabase ডাটাবেসে সংরক্ষিত হয়।'
              : 'Store contact details and notification preferences are stored in Supabase — no browser localStorage persistence.'}
          </p>
        </div>
        <button
          type="button"
          onClick={loadSettingsFromServer}
          disabled={settingsLoading || storeSaving || notifSaving}
          className="btn-premium-outline px-3.5 py-2 rounded-lg text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${settingsLoading ? 'animate-spin' : ''}`} />
          {isBn ? 'ডাটাবেস থেকে রিলোড' : 'Reload from DB'}
        </button>
      </div>

      {settingsLoadError && (
        <div className="xl:col-span-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 p-3.5 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{settingsLoadError}</span>
        </div>
      )}

      {/* 1. Store Settings (store_profile) */}
      <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
          {isBn ? 'ওয়েবসাইট ও স্টোর সেটিংস' : 'Website & Store Settings'}
        </h3>

        {storeFeedback.text && (
          <div
            className={`p-3 rounded-xl text-xs font-medium border ${
              storeFeedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/40 text-rose-700 dark:text-rose-300'
            }`}
          >
            {storeFeedback.text}
          </div>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0a111f] p-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {isBn ? 'স্টোরের নাম (একক উৎস)' : 'Store Name (Branding)'}
            </p>
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {activeStoreName}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateContent?.()}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0b63ce] dark:text-sky-400 hover:underline"
          >
            <span>{isBn ? 'Website Content → Branding-এ পরিচালনা করুন' : 'Manage in Website Content → Branding'}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-500 mb-1">
            {isBn ? 'সাপোর্ট হটলাইন' : 'Support Hotline'}
          </label>
          <input
            value={storeForm.hotline}
            onChange={(e) => setStoreForm((prev) => ({ ...prev, hotline: e.target.value }))}
            placeholder="09638-224466"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-500 mb-1 flex items-center gap-1.5">
            <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
            {isBn ? 'হোয়াটসঅ্যাপ নম্বর' : 'Floating WhatsApp Number'}
          </label>
          <input
            value={storeForm.whatsappNumber}
            onChange={(e) => setStoreForm((prev) => ({ ...prev, whatsappNumber: e.target.value }))}
            placeholder="8801XXXXXXXXX"
            className={`${inputCls} font-mono`}
          />
          <p className="text-[11px] mt-1 text-slate-500">
            {isBn ? 'অবস্থা:' : 'Status:'}{' '}
            <span className={`px-1.5 py-0.5 rounded font-semibold ${getStatusStyles(waOk ? 'Active' : 'Pending')}`}>
              {waOk ? (isBn ? 'সেট করা আছে' : 'Configured') : (isBn ? 'কনফিগার করা হয়নি' : 'Not configured')}
            </span>
          </p>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-500 mb-1">
            {isBn ? 'ডিফল্ট হোয়াটসঅ্যাপ বার্তা' : 'Default WhatsApp Message'}
          </label>
          <input
            value={storeForm.whatsappDefaultMessage}
            onChange={(e) => setStoreForm((prev) => ({ ...prev, whatsappDefaultMessage: e.target.value }))}
            className={inputCls}
          />
        </div>
        <button
          type="button"
          disabled={storeSaving || settingsLoading || !backendReady}
          onClick={() => setConfirmSaveOpen(true)}
          className="btn-premium-primary px-5 py-2.5 rounded-xl text-xs disabled:opacity-50"
        >
          {storeSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {isBn ? 'সেটিংস সংরক্ষণ করুন' : 'Save Settings'}
        </button>
      </div>

      {/* 2. Notification Preferences (private site_settings.notifications_config) & Security Note */}
      <div className="bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#0b63ce] dark:text-sky-400" />
            {isBn ? 'নোটিফিকেশন পছন্দসমূহ ও নিরাপত্তা' : 'Notification Preferences & Security'}
          </h3>
          {notifSaving && <Loader2 className="w-4 h-4 animate-spin text-[#0b63ce]" />}
        </div>

        <p className="text-[11px] rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 px-3 py-2">
          {isBn
            ? 'দ্রষ্টব্য: এগুলো কেবল কনফিগারেশন পছন্দ হিসেবে ব্যক্তিগতভাবে সংরক্ষিত হয়। স্বয়ংক্রিয় ইমেইল, সতর্কবার্তা বা দৈনিক ডাইজেস্ট ডেলিভারি এখনো সক্রিয় নয়।'
            : 'Configuration preferences only: these flags are stored privately in Supabase for administrators. Automated email, alert, or daily digest delivery is not yet implemented.'}
        </p>

        {notifFeedback.text && (
          <div
            className={`p-3 rounded-xl text-xs font-medium border ${
              notifFeedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/40 text-rose-700 dark:text-rose-300'
            }`}
          >
            {notifFeedback.text}
          </div>
        )}

        <div>
          {[
            { key: 'orderPlacedEmail', label: isBn ? 'নতুন অর্ডার এলে নোটিফাই করুন' : 'Notify on new customer/reseller orders' },
            { key: 'lowStockAlert', label: isBn ? 'স্টক ৫-এর নিচে নামলে সতর্ক করুন' : 'Alert when product stock drops below 5 units' },
            { key: 'resellerApplicationAlert', label: isBn ? 'রিসেলার আবেদন এলে জানান' : 'Notify on pending reseller applications' },
            { key: 'dailyDigest', label: isBn ? 'দৈনিক বিক্রয় সারসংক্ষেপ চালু করুন' : 'Enable daily sales summary digest' },
          ].map((item) => (
            <label key={item.key} className="flex items-center justify-between py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0 text-sm">
              <span className="text-slate-700 dark:text-slate-300 pr-3">{item.label}</span>
              <input
                type="checkbox"
                disabled={notifSaving || settingsLoading || !backendReady}
                checked={Boolean(notifConfig[item.key])}
                onChange={(e) => handleToggleNotification(item.key, e.target.checked)}
                className="w-4 h-4 accent-[#0b63ce] disabled:opacity-50"
              />
            </label>
          ))}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0a111f] p-3.5 text-xs text-slate-600 dark:text-slate-400 space-y-1">
          <p className="font-semibold text-slate-800 dark:text-slate-200">
            {isBn ? 'নিরাপত্তা তথ্য (শুধুমাত্র তথ্যমূলক)' : 'Security Preferences (Informational)'}
          </p>
          <p>
            {isBn
              ? 'কোনো কনফিগারযোগ্য নিরাপত্তা টগল বর্তমানে নেই। সমস্ত অ্যাডমিন API রুট সার্ভারে Supabase JWT এবং সক্রিয় অ্যাডমিন রোল যাচাই করে ও PostgreSQL RLS দ্বারা সুরক্ষিত।'
              : 'There are no configurable security settings here. All protected admin routes enforce Supabase JWT verification, active admin role checks server-side, and PostgreSQL RLS.'}
          </p>
        </div>
      </div>

      {/* 3. Grant Admin Access (Protected — Preserved Unchanged) */}
      <div className="xl:col-span-2 bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <UserPlus className="w-5 h-5 text-[#0b63ce] dark:text-sky-400 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {isBn ? 'অ্যাডমিন অ্যাক্সেস প্রদান করুন (সুরক্ষিত)' : 'Grant Admin Access (Protected)'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isBn
                ? 'শুধুমাত্র অনুমোদিত অ্যাডমিনিস্ট্রেটররাই যাচাইকৃত অ্যাকাউন্টকে অ্যাডমিন রোল দিতে পারেন। প্রতিটি পরিবর্তন অডিট লগে সংরক্ষিত হয়।'
                : 'Only authorized administrators can promote an existing verified user to Admin. Every role grant is permanently recorded in the audit log.'}
            </p>
          </div>
        </div>

        {grantFeedback.text && (
          <div
            className={`p-3 rounded-xl text-xs font-medium border ${
              grantFeedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/40 text-rose-700 dark:text-rose-300'
            }`}
          >
            {grantFeedback.text}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={adminSearch}
              onChange={(e) => setAdminSearch(e.target.value)}
              placeholder={isBn ? 'ইমেইল বা নাম দিয়ে ব্যবহারকারী খুঁজুন...' : 'Search user by email or name (min 2 chars)...'}
              className={`${inputCls} pl-9 pr-9`}
            />
            {searchingUsers && <Loader2 className="w-4 h-4 animate-spin text-[#0b63ce] absolute right-3 top-1/2 -translate-y-1/2" />}
          </div>
          <input
            type="text"
            value={grantNote}
            onChange={(e) => setGrantNote(e.target.value)}
            placeholder={isBn ? 'অডিট নোট / কারণ (ঐচ্ছিক)' : 'Audit note / reason (optional)'}
            className={inputCls}
          />
        </div>

        {searchResults.length > 0 && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {searchResults.map((u) => (
              <div key={u.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-slate-100 truncate">{u.full_name || 'User'}</p>
                  <p className="text-slate-500 break-all">{u.email}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${getStatusStyles(u.role === 'admin' ? 'Active' : 'Pending')}`}>
                    {u.role}
                  </span>
                  {u.role !== 'admin' && (
                    <button
                      type="button"
                      onClick={() => setGrantTarget(u)}
                      className="px-3 py-1.5 rounded-lg bg-[#0b63ce] text-white text-[11px] font-semibold hover:opacity-90"
                    >
                      {isBn ? 'অ্যাডমিন বানান' : 'Grant Admin'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. User Role Management (Protected Atomic RPC) */}
      <div className="xl:col-span-2 bg-white dark:bg-[#0e1625] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <UserCog className="w-5 h-5 text-[#0b63ce] dark:text-sky-400 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {isBn ? 'ব্যবহারকারী রোল ব্যবস্থাপনা' : 'User Role Management'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isBn
                ? 'সুরক্ষিত সার্ভার-সাইড RPC ব্যবহার করে customer, reseller ও admin রোল পরিবর্তন করুন। নিজের রোল পরিবর্তন ও সর্বশেষ সক্রিয় অ্যাডমিন ডিমোট করা নিষিদ্ধ।'
                : 'Change user roles across customer, reseller, and admin via protected atomic RPC. Self-role changes and demoting the last active administrator are blocked. Financial and order history are preserved.'}
            </p>
          </div>
        </div>

        {roleFeedback.text && (
          <div
            className={`p-3 rounded-xl text-xs font-medium border ${
              roleFeedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/40 text-rose-700 dark:text-rose-300'
            }`}
          >
            {roleFeedback.text}
          </div>
        )}

        {roleSearchError && (
          <div className="p-3 rounded-xl text-xs font-medium border bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/40 text-rose-700 dark:text-rose-300">
            {roleSearchError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={roleSearch}
              onChange={(e) => setRoleSearch(e.target.value)}
              placeholder={isBn ? 'রোল পরিবর্তনের জন্য ব্যবহারকারী খুঁজুন...' : 'Search user by email or name (min 2 chars)...'}
              className={`${inputCls} pl-9 pr-9`}
            />
            {searchingRoleUsers && <Loader2 className="w-4 h-4 animate-spin text-[#0b63ce] absolute right-3 top-1/2 -translate-y-1/2" />}
          </div>
          <input
            type="text"
            value={roleNote}
            onChange={(e) => setRoleNote(e.target.value)}
            placeholder={isBn ? 'রোল পরিবর্তনের অডিট নোট (ঐচ্ছিক)' : 'Audit note / reason (optional)'}
            className={inputCls}
          />
        </div>

        {roleResults.length > 0 && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {roleResults.map((u) => {
              const isSelf = Boolean(user?.id && u.id === user.id);
              return (
                <div key={u.id} className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {u.full_name || 'User'}
                      </p>
                      {isSelf && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          {isBn ? 'আপনার অ্যাকাউন্ট' : 'You'}
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${getStatusStyles(u.account_status || 'Pending')}`}>
                        {u.account_status || 'Unknown'}
                      </span>
                    </div>
                    <p className="text-slate-500 break-all">
                      {u.email}
                      {u.phone ? ` · ${u.phone}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="text-[11px] text-slate-500 mr-1">
                      {isBn ? 'বর্তমান:' : 'Role:'}{' '}
                      <strong className="uppercase text-slate-900 dark:text-slate-100">{u.role}</strong>
                    </span>
                    <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                      {ROLE_OPTIONS.map((roleOpt) => {
                        const isCurrent = u.role === roleOpt;
                        const disabled = isCurrent || isSelf || roleBusy;
                        return (
                          <button
                            key={roleOpt}
                            type="button"
                            disabled={disabled}
                            onClick={() => setPendingRoleChange({ target: u, nextRole: roleOpt })}
                            className={`px-2.5 py-1.5 text-[11px] font-semibold capitalize transition-colors border-r last:border-r-0 border-slate-200 dark:border-slate-700 ${
                              isCurrent
                                ? 'bg-slate-900 dark:bg-sky-600 text-white'
                                : 'bg-white dark:bg-[#0a111f] text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-slate-800 disabled:opacity-45 disabled:hover:bg-transparent'
                            }`}
                          >
                            {roleOpt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Confirm Save Store Settings */}
      <ConfirmDialog
        open={confirmSaveOpen}
        variant="primary"
        busy={storeSaving}
        title={isBn ? 'স্টোর সেটিংস সংরক্ষণ করবেন?' : 'Save Store Settings?'}
        message={
          isBn
            ? 'নতুন হটলাইন ও হোয়াটসঅ্যাপ তথ্য Supabase ডাটাবেসে সংরক্ষিত হবে।'
            : 'Updated hotline and WhatsApp settings will be saved to Supabase (Store Name is managed under Website Content → Branding).'
        }
        onCancel={() => {
          if (!storeSaving) setConfirmSaveOpen(false);
        }}
        onConfirm={handleSaveStoreSettings}
      />

      {/* Confirm Grant Admin Access (Preserved) */}
      <ConfirmDialog
        open={Boolean(grantTarget)}
        variant="warning"
        busy={grantBusy}
        title={isBn ? 'অ্যাডমিন রোল প্রদান করবেন?' : 'Grant Administrator Role?'}
        message={
          grantTarget
            ? isBn
              ? `${grantTarget.full_name || grantTarget.email} (${grantTarget.email})-কে পূর্ণ অ্যাডমিন অ্যাক্সেস প্রদান করা হবে। এই পরিবর্তনটি অডিট লগে সংরক্ষিত হবে।`
              : `Grant full administrator privileges to ${grantTarget.full_name || grantTarget.email} (${grantTarget.email})? This action is audited.`
            : ''
        }
        onCancel={() => {
          if (!grantBusy) setGrantTarget(null);
        }}
        onConfirm={handleConfirmGrantAdmin}
      />

      {/* Confirm User Role Change */}
      <ConfirmDialog
        open={Boolean(pendingRoleChange)}
        variant="warning"
        busy={roleBusy}
        title={
          pendingRoleChange
            ? isBn
              ? `রোল পরিবর্তন: ${pendingRoleChange.target.role} → ${pendingRoleChange.nextRole}`
              : `Change Role: ${pendingRoleChange.target.role} → ${pendingRoleChange.nextRole}`
            : ''
        }
        message={getRoleChangeMessage()}
        onCancel={() => {
          if (!roleBusy) setPendingRoleChange(null);
        }}
        onConfirm={handleConfirmRoleChange}
      />
    </div>
  );
}
