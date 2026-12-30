-- =============================================================================
-- TechVault Migration 018: Optional Product Video Support
-- =============================================================================
-- Safe, additive, and idempotent.
-- Built strictly on migrations 001–017.
--
-- IMPORTANT:
--   - Review manually before applying in Supabase Dashboard -> SQL Editor.
--   - Does NOT modify migrations 001–017.
--   - Does NOT alter the existing `techvault-media` or `profile-media` buckets
--     or any existing image/profile storage policies.
--   - Does NOT alter `product_images`, `inventory_transactions`, `orders`,
--     reseller tables, or existing `public.products` RLS policies.
--
-- What this migration adds:
--   1. Optional single-video metadata columns on `public.products`:
--        - video_url text not null default ''
--        - video_path text not null default ''
--        - video_provider text not null default ''
--        - video_mime_type text not null default ''
--        - video_size integer not null default 0
--      with safe CHECK constraints and a partial index on video_path for fast
--      shared-reference checks prior to Storage deletion.
--   2. Dedicated public-read Supabase Storage bucket `product-videos`:
--        - public = true
--        - file_size_limit = 26214400 (25 MB)
--        - allowed_mime_types = array['video/mp4', 'video/webm']
--   3. Strict admin-only write/update/delete policies on `storage.objects`
--      for bucket `product-videos`, gated by `public.is_admin()`.
-- =============================================================================

-- =============================================================================
-- 1. OPTIONAL VIDEO METADATA COLUMNS ON public.products
-- =============================================================================
alter table public.products
  add column if not exists video_url text not null default '',
  add column if not exists video_path text not null default '',
  add column if not exists video_provider text not null default '',
  add column if not exists video_mime_type text not null default '',
  add column if not exists video_size integer not null default 0;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'chk_products_video_provider_valid'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint chk_products_video_provider_valid
      check (video_provider in ('', 'supabase', 'cloudinary', 'external'));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'chk_products_video_mime_valid'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint chk_products_video_mime_valid
      check (video_mime_type in ('', 'video/mp4', 'video/webm'));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'chk_products_video_size_valid'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint chk_products_video_size_valid
      check (video_size >= 0 and video_size <= 26214400);
  end if;
end;
$$;

-- Partial index to make shared-reference checks fast before deleting storage objects
create index if not exists idx_products_video_path
  on public.products (video_path)
  where video_path <> '';

-- =============================================================================
-- 2. DEDICATED SUPABASE STORAGE BUCKET: product-videos (25 MB, MP4 & WebM)
--    Keeps existing `techvault-media` (5 MB images) strictly untouched.
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-videos',
  'product-videos',
  true,
  26214400, -- 25 MB limit
  array['video/mp4', 'video/webm']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Public read access for customer Product Details Page playback
drop policy if exists product_videos_public_read on storage.objects;
create policy product_videos_public_read on storage.objects
  for select
  using (bucket_id = 'product-videos');

-- Admin-only upload access (direct signed upload using authenticated admin JWT)
drop policy if exists product_videos_admin_insert on storage.objects;
create policy product_videos_admin_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'product-videos'
    and public.is_admin()
  );

-- Admin-only update access
drop policy if exists product_videos_admin_update on storage.objects;
create policy product_videos_admin_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'product-videos'
    and public.is_admin()
  )
  with check (
    bucket_id = 'product-videos'
    and public.is_admin()
  );

-- Admin-only delete access
drop policy if exists product_videos_admin_delete on storage.objects;
create policy product_videos_admin_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'product-videos'
    and public.is_admin()
  );

-- Refresh PostgREST schema cache so new columns are visible immediately
notify pgrst, 'reload schema';
