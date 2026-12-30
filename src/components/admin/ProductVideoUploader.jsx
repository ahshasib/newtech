import { useEffect, useRef, useState } from 'react';
import { Film, Loader2, RefreshCw, Trash2, UploadCloud } from 'lucide-react';
import { apiClient } from '../../lib/apiClient.js';
import { getSupabaseBrowserClient } from '../../lib/supabase/client.js';
import { useLanguage } from '../../context/LanguageContext.jsx';

const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/webm'];
const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB

function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function getSafePreviewUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (raw.startsWith('/') || /^https?:\/\//i.test(raw) || raw.startsWith('blob:')) {
    return raw;
  }
  return '';
}

export default function ProductVideoUploader({
  video = null,
  onChange,
  onTempUploaded,
  onRemove,
  productId = '',
  posterUrl = '',
  backendReady = false,
  disabled = false,
  label,
}) {
  const { isBn } = useLanguage();
  const inputRef = useRef(null);
  const blobUrlRef = useRef('');
  const [uploading, setUploading] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = '';
      }
    };
  }, []);

  const revokeLocalBlob = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = '';
    }
  };

  const handleFile = async (file) => {
    if (!file || uploading || disabled) return;
    setError('');

    const mimeType = String(file.type || '').toLowerCase();
    if (!ALLOWED_VIDEO_TYPES.includes(mimeType)) {
      setError(
        isBn
          ? 'শুধুমাত্র MP4 অথবা WebM ভিডিও আপলোড করা যাবে।'
          : 'Only MP4 or WebM video files are allowed.'
      );
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    if (file.size <= 0 || file.size > MAX_VIDEO_BYTES) {
      setError(
        isBn
          ? 'ভিডিও ফাইলের আকার সর্বোচ্চ ২৫ মেগাবাইট হতে পারে।'
          : 'Video file must be 25 MB or smaller.'
      );
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    setUploading(true);
    setProgressText(isBn ? 'আপলোড প্রস্তুত করা হচ্ছে...' : 'Preparing secure upload...');

    try {
      if (!backendReady) {
        revokeLocalBlob();
        const objectUrl = URL.createObjectURL(file);
        blobUrlRef.current = objectUrl;
        onChange?.({
          url: objectUrl,
          path: '',
          provider: 'external',
          mimeType,
          size: file.size,
          fileName: file.name,
        });
        return;
      }

      const supabase = getSupabaseBrowserClient();
      if (!supabase) {
        throw new Error(
          isBn
            ? 'Supabase ব্রাউজার ক্লায়েন্ট প্রস্তুত নয়।'
            : 'Supabase browser client is not configured.'
        );
      }

      // 1. Mint one-time signed upload target from admin-only Express endpoint
      const ticketRes = await apiClient.post('/api/admin/products/video-upload-url', {
        mimeType,
        fileSize: file.size,
        productId: productId || undefined,
      });

      if (!ticketRes?.ok || !ticketRes.upload?.path || !ticketRes.upload?.token) {
        throw new Error(
          ticketRes?.error || (isBn ? 'ভিডিও আপলোড URL তৈরি ব্যর্থ হয়েছে।' : 'Failed to create video upload URL.')
        );
      }

      const { bucket, path, token, publicUrl } = ticketRes.upload;

      // 2. Upload directly to Supabase Storage (bypasses Express body size limits)
      setProgressText(
        isBn
          ? `ভিডিও আপলোড হচ্ছে (${formatFileSize(file.size)})...`
          : `Uploading video (${formatFileSize(file.size)})...`
      );

      const { error: uploadErr } = await supabase.storage
        .from(bucket || 'product-videos')
        .uploadToSignedUrl(path, token, file, {
          contentType: mimeType,
          cacheControl: '31536000',
        });

      if (uploadErr) {
        throw new Error(uploadErr.message || (isBn ? 'ভিডিও আপলোড ব্যর্থ হয়েছে।' : 'Direct video upload failed.'));
      }

      revokeLocalBlob();
      onTempUploaded?.(path);
      onChange?.({
        url: publicUrl,
        path,
        provider: 'supabase',
        mimeType,
        size: file.size,
        fileName: file.name,
      });
    } catch (err) {
      setError(err?.message || (isBn ? 'ভিডিও আপলোড করতে সমস্যা হয়েছে।' : 'Failed to upload video.'));
    } finally {
      setUploading(false);
      setProgressText('');
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleRemove = () => {
    if (uploading || disabled) return;
    setError('');
    revokeLocalBlob();
    if (onRemove) {
      onRemove();
    } else {
      onChange?.(null);
    }
  };

  const previewUrl = getSafePreviewUrl(video?.url);
  const safePoster = getSafePreviewUrl(posterUrl);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
          <Film className="w-3.5 h-3.5 text-[#0b63ce] dark:text-sky-400" />
          {label || (isBn ? 'পণ্যের ভিডিও (ঐচ্ছিক)' : 'Product Video (Optional)')}
        </label>
        <span className="text-[11px] text-slate-400 dark:text-slate-500">
          {isBn ? 'MP4, WebM · সর্বোচ্চ ২৫ এমবি' : 'MP4, WebM · Max 25 MB'}
        </span>
      </div>

      {!previewUrl ? (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const dropped = e.dataTransfer?.files?.[0];
            if (dropped) handleFile(dropped);
          }}
          className="border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-[#0b63ce]/60 dark:hover:border-sky-500/60 rounded-xl p-4 bg-slate-50/70 dark:bg-[#0a111f] transition-colors flex flex-col sm:flex-row items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 text-center sm:text-left">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-sky-950/60 text-[#0b63ce] dark:text-sky-400 flex items-center justify-center shrink-0">
              {uploading ? <Loader2 className="w-5 h-5 animate-spin" /> : <UploadCloud className="w-5 h-5" />}
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {uploading
                  ? progressText || (isBn ? 'ভিডিও আপলোড হচ্ছে...' : 'Uploading video...')
                  : isBn
                    ? 'ঐচ্ছিক প্রোডাক্ট ভিডিও যোগ করুন (MP4 বা WebM)'
                    : 'Drop a product video here or browse (optional)'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {backendReady
                  ? isBn
                    ? 'ভিডিও ছাড়াও পণ্য সংরক্ষণ করা যাবে · সরাসরি Supabase Storage-এ আপলোড হবে'
                    : 'Products can be saved without a video · Uploads directly to Storage'
                  : isBn
                    ? 'প্রিভিউ মোড (Supabase সংযোগের পর স্থায়ীভাবে সংরক্ষিত হবে)'
                    : 'Preview mode (persisted once Storage migration 018 is applied)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={uploading || disabled}
            onClick={() => inputRef.current?.click()}
            className="btn-premium-outline px-3.5 py-2 rounded-lg text-xs whitespace-nowrap disabled:opacity-50"
          >
            {uploading ? (isBn ? 'আপলোড হচ্ছে...' : 'Uploading...') : (isBn ? 'ভিডিও নির্বাচন করুন' : 'Choose Video')}
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0e1625] overflow-hidden">
          <div className="bg-slate-950 aspect-video max-h-[260px] w-full flex items-center justify-center">
            <video
              key={previewUrl}
              src={previewUrl}
              poster={safePoster || undefined}
              controls
              preload="metadata"
              playsInline
              className="w-full h-full object-contain"
            />
          </div>
          <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div className="min-w-0">
              <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                {video?.fileName || video?.path?.split('/').pop() || (isBn ? 'সংযুক্ত পণ্যের ভিডিও' : 'Attached Product Video')}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {[
                  video?.mimeType === 'video/webm' ? 'WebM' : video?.mimeType === 'video/mp4' ? 'MP4' : '',
                  formatFileSize(video?.size),
                  uploading ? progressText : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || (isBn ? 'প্রস্তুত' : 'Ready')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={uploading || disabled}
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0b63ce] hover:text-[#0b63ce] disabled:opacity-50"
              >
                {uploading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                {isBn ? 'প্রতিস্থাপন' : 'Replace'}
              </button>
              <button
                type="button"
                disabled={uploading || disabled}
                onClick={handleRemove}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-50"
              >
                <Trash2 className="w-3 h-3" />
                {isBn ? 'মুছুন' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/webm"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      {error && (
        <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>
      )}
    </div>
  );
}
