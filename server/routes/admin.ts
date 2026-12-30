import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Router } from 'express';
import { requireAuth, requireRole } from '../auth.ts';
import {
  bannerUpsertSchema,
  brandPatchSchema,
  brandingSettingSchema,
  categoryPatchSchema,
  changeUserRoleSchema,
  contentReorderSchema,
  couponSchema,
  formatZodError,
  heroSlideCreateSchema,
  heroSlidePatchSchema,
  heroSlidesSettingSchema,
  homepageSectionsSettingSchema,
  imageUploadSchema,
  inventoryAdjustSchema,
  inventoryConfigSchema,
  notificationsConfigSettingSchema,
  partialReturnSchema,
  productImageAttachSchema,
  productPatchSchema,
  productUpsertSchema,
  productVideoDiscardSchema,
  productVideoUploadRequestSchema,
  resellerProductAssignSchema,
  storeFaqCreateSchema,
  storeFaqPatchSchema,
  storeFaqsSettingSchema,
  storePoliciesSettingSchema,
  storePolicyCreateSchema,
  storePolicyPatchSchema,
  storeProfileSettingSchema,
  updateOrderTrackingSchema,
  variantSaveSchema,
  walletAdjustmentSchema,
  withdrawalReviewSchema,
} from '../validation.ts';
import {
  mapBrandRow,
  mapCategoryRow,
  mapInventoryTransactionRow,
  mapOrderRow,
  mapProductRow,
  mapResellerSaleRow,
  mapWalletTransactionRow,
  mapWithdrawalRequestRow,
} from '../mappers.ts';
import { isPermissionDeniedError, isSchemaMissingError } from '../supabase.ts';
import { logAdminAction } from '../audit.ts';
import {
  createProductVideoUploadTarget,
  deleteStoredImage,
  deleteStoredProductVideoIfUnreferenced,
  handleAdminImageUpload,
  isValidProductVideoPath,
  isValidSupabaseVideoUrl,
  resolveProfileMediaUrls,
} from '../upload.ts';

export const adminRouter = Router();

// Every admin route requires a verified Supabase session with role === 'admin'
adminRouter.use(requireAuth, requireRole('admin'));

function sanitizeSearch(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/[%_,()]/g, '')
    .slice(0, 100);
}

async function getLowStockThreshold(client: SupabaseClient): Promise<number> {
  const { data } = await client
    .from('site_settings')
    .select('value')
    .eq('key', 'inventory_config')
    .maybeSingle();
  const raw = Number((data?.value as Record<string, unknown> | null)?.lowStockThreshold);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 10_000) {
    return Math.floor(raw);
  }
  return 10;
}

async function getWalletConfig(client: SupabaseClient) {
  const { data } = await client
    .from('site_settings')
    .select('value')
    .eq('key', 'reseller_wallet_config')
    .maybeSingle();
  const val = (data?.value as Record<string, unknown> | null) || {};
  const days = Number(val.returnPeriodDays);
  const minAmt = Number(val.minWithdrawalAmount);
  return {
    commissionSettlementMode: String(val.commissionSettlementMode || 'option_b_reserved'),
    returnPeriodDays: Number.isFinite(days) && days >= 0 && days <= 365 ? Math.floor(days) : 7,
    minWithdrawalAmount: Number.isFinite(minAmt) && minAmt >= 0 ? minAmt : 100,
  };
}

async function resolveOrderDbId(client: SupabaseClient, orderIdOrNumber: string): Promise<string | null> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderIdOrNumber);
  if (isUuid) return orderIdOrNumber;
  const { data: found } = await client
    .from('orders')
    .select('id')
    .eq('order_number', orderIdOrNumber)
    .maybeSingle();
  return found?.id || null;
}

// ---- OVERVIEW ----
adminRouter.get('/overview', async (req, res) => {
  const client = req.auth!.client;
  const [ordersRes, productsRes, usersRes, resellersRes, reviewsRes, ticketsRes, lowStockThreshold] = await Promise.all([
    client.from('orders').select('order_status, total_amount, delivery_fee, refund_amount'),
    client.from('products').select('id, stock_quantity, is_active'),
    client.from('profiles').select('id, role'),
    client.from('reseller_profiles').select('id, reseller_status, total_earnings'),
    client.from('reviews').select('id, review_status'),
    client.from('support_tickets').select('id, status'),
    getLowStockThreshold(client),
  ]);

  const firstErr = ordersRes.error || productsRes.error;
  if (firstErr) {
    return res.status(isSchemaMissingError(firstErr) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(firstErr) ? 'Database schema not migrated yet.' : 'Failed to load overview.',
    });
  }

  const orders = ordersRes.data || [];
  const totalRevenue = orders
    .filter((o) => !['Cancelled', 'Refunded'].includes(o.order_status))
    .reduce((s, o) => s + Number(o.total_amount || 0), 0);

  return res.json({
    ok: true,
    metrics: {
      totalRevenue,
      totalOrders: orders.length,
      deliveredOrders: orders.filter((o) => o.order_status === 'Delivered').length,
      pendingOrders: orders.filter((o) => ['Order Placed', 'Order Confirmed', 'Processing'].includes(o.order_status)).length,
      totalProducts: (productsRes.data || []).length,
      lowStockThreshold,
      lowStockProducts: (productsRes.data || []).filter((p) => Number(p.stock_quantity) > 0 && Number(p.stock_quantity) <= lowStockThreshold).length,
      outOfStockProducts: (productsRes.data || []).filter((p) => Number(p.stock_quantity) <= 0).length,
      totalCustomers: (usersRes.data || []).filter((u) => u.role === 'customer').length,
      totalResellers: (resellersRes.data || []).length,
      pendingReviews: (reviewsRes.data || []).filter((r) => r.review_status === 'Pending').length,
      openTickets: (ticketsRes.data || []).filter((t) => t.status === 'Open').length,
    },
  });
});

// ---- SECURE ADMIN IMAGE UPLOADS (Cloudinary or Supabase Storage) ----
adminRouter.post('/uploads', async (req, res) => {
  const parsed = imageUploadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }

  try {
    const uploaded = await handleAdminImageUpload(
      req.auth!.client,
      parsed.data.dataUrl,
      parsed.data.folder
    );
    await logAdminAction(
      req,
      'upload_media',
      uploaded.publicId || parsed.data.folder,
      `Uploaded ${parsed.data.folder} image (${uploaded.provider}, ${Math.round(uploaded.size / 1024)} KB)`,
      { folder: parsed.data.folder, provider: uploaded.provider, mimeType: uploaded.mimeType, size: uploaded.size },
      'media',
      uploaded.publicId
    );
    return res.status(201).json({ ok: true, image: uploaded });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Image upload failed.',
    });
  }
});

// ---- SECURE ADMIN PRODUCT VIDEO SIGNED UPLOAD (Supabase Storage `product-videos`, 25 MB, MP4/WebM) ----
adminRouter.post('/products/video-upload-url', async (req, res) => {
  const parsed = productVideoUploadRequestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }

  try {
    const target = await createProductVideoUploadTarget(req.auth!.client, {
      mimeType: parsed.data.mimeType,
      fileSize: parsed.data.fileSize,
      productId: parsed.data.productId,
    });
    await logAdminAction(
      req,
      'create_product_video_upload_url',
      target.path,
      `Created signed upload target for product video (${target.mimeType}, ${Math.round(parsed.data.fileSize / 1024)} KB)`,
      { productId: parsed.data.productId || null, mimeType: target.mimeType, fileSize: parsed.data.fileSize },
      'product_video',
      target.path
    );
    return res.status(201).json({ ok: true, upload: target });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to prepare video upload.';
    const lower = message.toLowerCase();
    const status = lower.includes('permission') || lower.includes('denied')
      ? 403
      : lower.includes('bucket') && lower.includes('018')
      ? 503
      : 400;
    return res.status(status).json({ ok: false, error: message });
  }
});

adminRouter.delete('/products/video-object', async (req, res) => {
  const rawPath = String(req.query.path || req.body?.videoPath || '').trim();
  const parsed = productVideoDiscardSchema.safeParse({ videoPath: rawPath });
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  if (!isValidProductVideoPath(parsed.data.videoPath)) {
    return res.status(400).json({ ok: false, error: 'Invalid product video storage path.' });
  }

  // Never pass excludeProductId here so this endpoint can ONLY remove unattached draft uploads
  const result = await deleteStoredProductVideoIfUnreferenced(
    req.auth!.client,
    'supabase',
    parsed.data.videoPath
  );
  if (result.reason === 'still_referenced') {
    return res.status(409).json({ ok: false, error: 'Video is currently attached to a product and cannot be removed directly.' });
  }
  if (result.reason === 'reference_check_failed') {
    return res.status(500).json({ ok: false, error: 'Failed to verify video references before deletion.' });
  }
  return res.json({ ok: true, deleted: result.deleted });
});

function normalizeAndValidateVideoPatch(input: {
  videoUrl?: string;
  videoPath?: string;
  videoProvider?: '' | 'supabase' | 'cloudinary' | 'external';
  videoMimeType?: '' | 'video/mp4' | 'video/webm';
  videoSize?: number;
}): { ok: true; columns: Record<string, unknown> } | { ok: false; error: string } {
  const url = String(input.videoUrl ?? '').trim();
  if (!url) {
    return {
      ok: true,
      columns: {
        video_url: '',
        video_path: '',
        video_provider: '',
        video_mime_type: '',
        video_size: 0,
      },
    };
  }

  const provider = input.videoProvider || (input.videoPath ? 'supabase' : 'external');
  if (provider === 'supabase') {
    const videoPath = String(input.videoPath || '').trim();
    if (!isValidProductVideoPath(videoPath)) {
      return { ok: false, error: 'Invalid product video storage path.' };
    }
    if (!isValidSupabaseVideoUrl(url, videoPath)) {
      return { ok: false, error: 'Video URL does not match the Supabase product-videos storage path.' };
    }
    return {
      ok: true,
      columns: {
        video_url: url,
        video_path: videoPath,
        video_provider: 'supabase',
        video_mime_type: input.videoMimeType || '',
        video_size: Math.max(0, Math.floor(Number(input.videoSize || 0))),
      },
    };
  }

  return {
    ok: true,
    columns: {
      video_url: url,
      video_path: '',
      video_provider: provider,
      video_mime_type: input.videoMimeType || '',
      video_size: Math.max(0, Math.floor(Number(input.videoSize || 0))),
    },
  };
}

const PRODUCT_SECTION_FLAG_MAP: ReadonlyArray<readonly [string, string]> = [
  ['is_flash_sale', 'special_offers'],
  ['is_trending', 'trending_products'],
  ['is_new_arrival', 'new_arrivals'],
  ['is_best_selling', 'best_selling'],
  ['is_featured', 'featured_products'],
];

function buildHomepageSectionsFromFlags(flags: Record<string, unknown>): string[] {
  const sections: string[] = [];
  for (const [col, sectionId] of PRODUCT_SECTION_FLAG_MAP) {
    if (Boolean(flags[col])) sections.push(sectionId);
  }
  return sections;
}

function classifyProductDbError(
  error: { code?: string; message?: string; details?: string; hint?: string } | null | undefined,
  fallbackMessage = 'Database operation failed.'
): { status: number; message: string } {
  if (!error) return { status: 500, message: fallbackMessage };
  if (isSchemaMissingError(error)) {
    return { status: 503, message: 'Products database schema is missing a required table or column.' };
  }
  if (isPermissionDeniedError(error)) {
    return { status: 403, message: error.message || 'Permission denied for table products.' };
  }
  const code = String(error.code || '');
  if (code === 'PGRST116') {
    return { status: 404, message: 'Product not found.' };
  }
  if (code === '23505') {
    return { status: 409, message: error.message || 'A product with the same unique identifier already exists.' };
  }
  if (code === '23503') {
    return { status: 409, message: error.message || 'Product cannot be modified because it is referenced by other records.' };
  }
  if (code === '23514' || code === '22P02') {
    return { status: 400, message: error.message || 'Invalid product data.' };
  }
  return { status: 500, message: error.message || fallbackMessage };
}

function classifyInventoryRpcError(
  error: { code?: string; message?: string } | null | undefined
): { status: number; message: string } {
  if (!error) return { status: 400, message: 'Stock adjustment failed.' };
  if (isSchemaMissingError(error)) {
    return { status: 503, message: 'Inventory RPC is unavailable. Check database migrations.' };
  }
  const msg = String(error.message || '').trim();
  const lower = msg.toLowerCase();
  if (isPermissionDeniedError(error) || lower.includes('permission denied')) {
    return { status: 403, message: msg || 'Permission denied: authenticated administrator access required.' };
  }
  if (lower.includes('product not found') || lower.includes('variant not found')) {
    return { status: 404, message: msg };
  }
  if (lower.includes('active variants')) {
    return { status: 409, message: msg };
  }
  return { status: 400, message: msg || 'Stock adjustment failed.' };
}

// ---- PRODUCTS (With Server-Side Pagination — 10 per page default) ----
adminRouter.get('/products', async (req, res) => {
  const hasPaging = req.query.page !== undefined || req.query.pageSize !== undefined;
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const pageSize = Math.min(Math.max(1, Math.floor(Number(req.query.pageSize) || 10)), 100);
  const search = sanitizeSearch(req.query.search);
  const filter = String(req.query.filter || 'all').trim().toLowerCase();

  let query = req.auth!.client
    .from('products')
    .select('*, product_images(*)', { count: 'exact' })
    .order('created_at', { ascending: false });

  const lowStockThreshold = await getLowStockThreshold(req.auth!.client);

  if (search) {
    query = query.or(`name.ilike.%${search}%,brand_name.ilike.%${search}%,sku.ilike.%${search}%,category_slug.ilike.%${search}%`);
  }
  if (filter === 'visible') query = query.eq('is_active', true).neq('product_status', 'Archived');
  if (filter === 'hidden') query = query.eq('is_active', false);
  if (filter === 'archived') query = query.eq('product_status', 'Archived');
  if (filter === 'in_stock') query = query.gt('stock_quantity', 0);
  if (filter === 'low') query = query.gt('stock_quantity', 0).lte('stock_quantity', lowStockThreshold);
  if (filter === 'out') query = query.lte('stock_quantity', 0);

  if (hasPaging) {
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    query = query.range(from, to);
  }

  const { data, error, count } = await query;
  if (error) {
    console.error('[TechVault Admin Products] Failed to load products:', {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
      page,
      pageSize,
      filter,
    });
    const schemaMissing = isSchemaMissingError(error);
    const permissionDenied = isPermissionDeniedError(error);
    const status = schemaMissing ? 503 : permissionDenied ? 403 : 500;
    return res.status(status).json({
      ok: false,
      schemaReady: !schemaMissing,
      error: schemaMissing
        ? 'Products schema is missing required table or column. Run migration 012.'
        : permissionDenied
        ? 'Database permission denied while loading products.'
        : 'Failed to load products.',
    });
  }

  const productIds = (data || []).map((row) => String(row.id)).filter(Boolean);
  const activeVariantCounts = new Map<string, number>();
  if (productIds.length > 0) {
    const { data: variantRows, error: variantErr } = await req.auth!.client
      .from('product_variants')
      .select('product_id')
      .in('product_id', productIds)
      .eq('is_active', true);
    if (!variantErr && Array.isArray(variantRows)) {
      for (const vr of variantRows) {
        const pid = String(vr.product_id || '');
        if (!pid) continue;
        activeVariantCounts.set(pid, (activeVariantCounts.get(pid) || 0) + 1);
      }
    }
  }

  const total = count ?? (data || []).length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const products = (data || []).map((row) => {
    const mapped = mapProductRow(row, { includeResellerPrice: true });
    const images = Array.isArray(row.product_images)
      ? [...row.product_images].sort((a, b) => Number(a.display_order || 0) - Number(b.display_order || 0))
      : [];
    const activeVariantCount = activeVariantCounts.get(String(row.id)) || 0;
    return {
      ...mapped,
      images,
      activeVariantCount,
      hasActiveVariants: activeVariantCount > 0,
    };
  });

  return res.json({
    ok: true,
    products,
    items: products,
    total,
    page,
    pageSize,
    totalPages,
  });
});

adminRouter.post('/products', async (req, res) => {
  const parsed = productUpsertSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const p = parsed.data;
  const slug = (p.slug || p.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `product-${Date.now()}`;
  const id = p.id || `p-${Date.now()}`;
  const originalPrice = p.originalPrice ?? p.price;
  const discountPercent =
    originalPrice > p.price ? Math.round(((originalPrice - p.price) / originalPrice) * 100) : 0;

  const insertPayload: Record<string, unknown> = {
    id,
    slug,
    sku: p.sku || `TV-${p.category.slice(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
    name: p.name,
    brand_id: p.brand.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    brand_name: p.brand,
    category_slug: p.category,
    subcategory: p.subcategory || '',
    description: p.description || '',
    price: p.price,
    original_price: originalPrice,
    reseller_price: p.resellerPrice ?? Math.round(p.price * 0.9),
    discount_percent: discountPercent,
    stock_quantity: p.stock,
    badge: p.badge || '',
    visual_type: p.visualType || 'phone',
    image_url: p.image || '',
    colors: p.colors || ['Black', 'Silver'],
    storage_options: p.storage || ['Standard'],
    specifications: p.specifications || {},
    is_active: p.isActive !== false,
    is_featured: Boolean(p.featured),
    is_trending: Boolean(p.trending),
    is_new_arrival: Boolean(p.newArrival),
    is_best_selling: Boolean(p.bestSelling),
    is_flash_sale: Boolean(p.flashSale),
    homepage_sections: buildHomepageSectionsFromFlags({
      is_flash_sale: Boolean(p.flashSale),
      is_trending: Boolean(p.trending),
      is_new_arrival: Boolean(p.newArrival),
      is_best_selling: Boolean(p.bestSelling),
      is_featured: Boolean(p.featured),
    }),
    online_exclusive: Boolean(p.onlineExclusive),
    is_preorder: Boolean(p.preOrder),
    product_status: p.stock > 0 ? 'Active' : 'Out of Stock',
  };

  if (
    p.videoUrl !== undefined ||
    p.videoPath !== undefined ||
    p.videoProvider !== undefined ||
    p.videoMimeType !== undefined ||
    p.videoSize !== undefined
  ) {
    const validatedVideo = normalizeAndValidateVideoPatch({
      videoUrl: p.videoUrl,
      videoPath: p.videoPath,
      videoProvider: p.videoProvider,
      videoMimeType: p.videoMimeType,
      videoSize: p.videoSize,
    });
    if (!validatedVideo.ok) {
      return res.status(400).json({ ok: false, error: validatedVideo.error });
    }
    Object.assign(insertPayload, validatedVideo.columns);
  }

  const { data, error } = await req.auth!.client
    .from('products')
    .insert(insertPayload)
    .select('*')
    .single();

  if (error) {
    const mappedErr = classifyProductDbError(error, 'Failed to create product.');
    return res.status(mappedErr.status).json({ ok: false, error: mappedErr.message });
  }

  // Attach uploaded gallery images if provided in request
  const galleryInput = Array.isArray(req.body?.images) ? req.body.images : [];
  if (galleryInput.length > 0) {
    const validRows = galleryInput
      .slice(0, 12)
      .map((img: Record<string, unknown>, idx: number) => ({
        product_id: data.id,
        image_url: String(img.url || img.imageUrl || ''),
        alt_text: String(img.altText || p.name).slice(0, 200),
        provider: ['local', 'supabase', 'cloudinary', 'external'].includes(String(img.provider))
          ? String(img.provider)
          : 'supabase',
        public_id: String(img.publicId || '').slice(0, 300),
        display_order: idx,
        is_primary: Boolean(img.isPrimary) || (idx === 0 && !galleryInput.some((g: Record<string, unknown>) => g.isPrimary)),
        mime_type: String(img.mimeType || '').slice(0, 60),
        file_size: Math.max(0, Math.floor(Number(img.size || img.fileSize || 0))),
        uploaded_by: req.auth!.userId,
      }))
      .filter((r: { image_url: string }) => r.image_url.length > 4);

    if (validRows.length > 0) {
      const { error: imgErr } = await req.auth!.client.from('product_images').insert(validRows);
      if (!imgErr) {
        const primary = validRows.find((r: { is_primary: boolean }) => r.is_primary) || validRows[0];
        if (primary && !data.image_url) {
          await req.auth!.client.from('products').update({ image_url: primary.image_url }).eq('id', data.id);
          data.image_url = primary.image_url;
        }
      }
    }
  }

  await logAdminAction(
    req,
    'create_product',
    data.name,
    `Created product "${data.name}" (price: ${p.price}, stock: ${p.stock})`,
    { productId: data.id, price: p.price, resellerPrice: data.reseller_price, stock: p.stock },
    'product',
    data.id
  );

  return res.status(201).json({ ok: true, product: mapProductRow(data, { includeResellerPrice: true }) });
});

adminRouter.patch('/products/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!id) return res.status(400).json({ ok: false, error: 'Product ID is required.' });

  const parsed = productPatchSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const p = parsed.data;

  const { data: existing, error: fetchErr } = await req.auth!.client
    .from('products')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (fetchErr) {
    const mappedErr = classifyProductDbError(fetchErr, 'Failed to load product.');
    return res.status(mappedErr.status).json({ ok: false, error: mappedErr.message });
  }
  if (!existing) {
    return res.status(404).json({ ok: false, error: 'Product not found.' });
  }

  const patch: Record<string, unknown> = {};
  if (p.name !== undefined) patch.name = p.name;
  if (p.slug !== undefined) {
    const safeSlug = p.slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!safeSlug) return res.status(400).json({ ok: false, error: 'Invalid product slug.' });
    patch.slug = safeSlug;
  }
  if (p.sku !== undefined) patch.sku = p.sku;
  if (p.price !== undefined) patch.price = p.price;
  if (p.originalPrice !== undefined) patch.original_price = p.originalPrice;
  if (p.resellerPrice !== undefined) patch.reseller_price = p.resellerPrice;
  if (p.isActive !== undefined) patch.is_active = p.isActive;
  if (p.productStatus !== undefined) patch.product_status = p.productStatus;
  if (p.category !== undefined) patch.category_slug = p.category;
  if (p.subcategory !== undefined) patch.subcategory = p.subcategory;
  if (p.brand !== undefined) {
    patch.brand_name = p.brand;
    patch.brand_id = p.brand.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  }
  if (p.badge !== undefined) patch.badge = p.badge;
  if (p.visualType !== undefined) patch.visual_type = p.visualType;
  if (p.description !== undefined) patch.description = p.description;
  if (p.image !== undefined) patch.image_url = p.image;
  if (p.colors !== undefined) patch.colors = p.colors;
  if (p.storage !== undefined) patch.storage_options = p.storage;
  if (p.specifications !== undefined) patch.specifications = p.specifications;
  if (p.featured !== undefined) patch.is_featured = p.featured;
  if (p.trending !== undefined) patch.is_trending = p.trending;
  if (p.newArrival !== undefined) patch.is_new_arrival = p.newArrival;
  if (p.bestSelling !== undefined) patch.is_best_selling = p.bestSelling;
  if (p.flashSale !== undefined) patch.is_flash_sale = p.flashSale;
  if (p.onlineExclusive !== undefined) patch.online_exclusive = p.onlineExclusive;
  if (p.preOrder !== undefined) patch.is_preorder = p.preOrder;

  const videoFieldsTouched =
    p.videoUrl !== undefined ||
    p.videoPath !== undefined ||
    p.videoProvider !== undefined ||
    p.videoMimeType !== undefined ||
    p.videoSize !== undefined;
  let nextVideoPathForCleanupCheck: string | null = null;
  if (videoFieldsTouched) {
    const validatedVideo = normalizeAndValidateVideoPatch({
      videoUrl: p.videoUrl !== undefined ? p.videoUrl : existing.video_url,
      videoPath: p.videoPath !== undefined ? p.videoPath : p.videoUrl === '' ? '' : existing.video_path,
      videoProvider:
        p.videoProvider !== undefined
          ? p.videoProvider
          : p.videoUrl === ''
          ? ''
          : (existing.video_provider as '' | 'supabase' | 'cloudinary' | 'external') || '',
      videoMimeType:
        p.videoMimeType !== undefined
          ? p.videoMimeType
          : p.videoUrl === ''
          ? ''
          : (existing.video_mime_type as '' | 'video/mp4' | 'video/webm') || '',
      videoSize: p.videoSize !== undefined ? p.videoSize : p.videoUrl === '' ? 0 : Number(existing.video_size || 0),
    });
    if (!validatedVideo.ok) {
      return res.status(400).json({ ok: false, error: validatedVideo.error });
    }
    Object.assign(patch, validatedVideo.columns);
    nextVideoPathForCleanupCheck = String(validatedVideo.columns.video_path || '');
  }

  const sectionFlagsTouched =
    p.featured !== undefined ||
    p.trending !== undefined ||
    p.newArrival !== undefined ||
    p.bestSelling !== undefined ||
    p.flashSale !== undefined;
  if (sectionFlagsTouched) {
    patch.homepage_sections = buildHomepageSectionsFromFlags({
      is_flash_sale: p.flashSale !== undefined ? p.flashSale : existing.is_flash_sale,
      is_trending: p.trending !== undefined ? p.trending : existing.is_trending,
      is_new_arrival: p.newArrival !== undefined ? p.newArrival : existing.is_new_arrival,
      is_best_selling: p.bestSelling !== undefined ? p.bestSelling : existing.is_best_selling,
      is_featured: p.featured !== undefined ? p.featured : existing.is_featured,
    });
  }

  if (p.price !== undefined || p.originalPrice !== undefined) {
    const nextPrice = p.price !== undefined ? p.price : Number(existing.price || 0);
    const nextOriginalPrice =
      p.originalPrice !== undefined ? p.originalPrice : Number(existing.original_price ?? nextPrice);
    patch.discount_percent =
      nextOriginalPrice > nextPrice
        ? Math.round(((nextOriginalPrice - nextPrice) / nextOriginalPrice) * 100)
        : 0;
  }

  // Route actual stock changes through audited adjust_inventory_atomic RPC so variant
  // synchronization and inventory_transactions history are never bypassed.
  const currentStock = Number(existing.stock_quantity ?? 0);
  const hasStockEdit = p.stock !== undefined && Number(p.stock) !== currentStock;
  if (hasStockEdit) {
    const reason = (p.stockReason || 'Updated via product editor').trim().slice(0, 300);
    const { error: stockErr } = await req.auth!.client.rpc('adjust_inventory_atomic', {
      p_product_id: id,
      p_variant_id: null,
      p_new_stock: p.stock,
      p_reason: reason,
    });
    if (stockErr) {
      console.error('[TechVault Admin Products] Stock RPC failed:', {
        productId: id,
        code: stockErr.code,
        message: stockErr.message,
      });
      const mappedErr = classifyInventoryRpcError(stockErr);
      return res.status(mappedErr.status).json({
        ok: false,
        ...(mappedErr.status === 409 ? { code: 'ACTIVE_VARIANTS_STOCK_CONFLICT' } : {}),
        error: mappedErr.message,
      });
    }
  }

  let data = existing;
  if (Object.keys(patch).length > 0) {
    const updateRes = await req.auth!.client.from('products').update(patch).eq('id', id).select('*').single();
    if (updateRes.error) {
      console.error('[TechVault Admin Products] Failed to update product:', {
        productId: id,
        code: updateRes.error.code,
        message: updateRes.error.message,
        details: updateRes.error.details,
        hint: updateRes.error.hint,
      });
      const mappedErr = classifyProductDbError(updateRes.error, 'Failed to update product.');
      return res.status(mappedErr.status).json({ ok: false, error: mappedErr.message });
    }
    data = updateRes.data;
  } else if (hasStockEdit) {
    const refetchRes = await req.auth!.client.from('products').select('*').eq('id', id).single();
    if (refetchRes.error) {
      const mappedErr = classifyProductDbError(refetchRes.error, 'Failed to reload updated product.');
      return res.status(mappedErr.status).json({ ok: false, error: mappedErr.message });
    }
    data = refetchRes.data;
  }

  // Safely clean up replaced/removed Supabase video object only after DB update commits
  if (
    videoFieldsTouched &&
    existing.video_path &&
    nextVideoPathForCleanupCheck !== null &&
    existing.video_path !== nextVideoPathForCleanupCheck
  ) {
    await deleteStoredProductVideoIfUnreferenced(
      req.auth!.client,
      existing.video_provider || 'supabase',
      existing.video_path,
      id
    );
  }

  const changedFields = [...Object.keys(patch), ...(hasStockEdit ? ['stock_quantity'] : [])];
  await logAdminAction(
    req,
    'update_product',
    data.name,
    `Updated product "${data.name}" fields: ${changedFields.join(', ') || 'none'}`,
    { productId: id, changedFields, price: data.price, stock: data.stock_quantity },
    'product',
    id
  );

  return res.json({ ok: true, product: mapProductRow(data, { includeResellerPrice: true }) });
});

// ---- INVENTORY MANAGEMENT (Authoritative Stock, Variants, Reserved Units & Audit Ledger) ----
adminRouter.get('/inventory/config', async (req, res) => {
  const threshold = await getLowStockThreshold(req.auth!.client);
  return res.json({ ok: true, config: { lowStockThreshold: threshold } });
});

adminRouter.put('/inventory/config', async (req, res) => {
  const parsed = inventoryConfigSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const { data, error } = await req.auth!.client
    .from('site_settings')
    .upsert({
      key: 'inventory_config',
      value: { lowStockThreshold: parsed.data.lowStockThreshold },
      is_public: false,
    })
    .select('*')
    .single();

  if (error) return res.status(400).json({ ok: false, error: error.message });

  await logAdminAction(
    req,
    'update_inventory_config',
    'inventory_config',
    `Updated low-stock threshold to ${parsed.data.lowStockThreshold}`,
    { lowStockThreshold: parsed.data.lowStockThreshold },
    'setting',
    'inventory_config'
  );

  return res.json({ ok: true, config: data.value });
});

adminRouter.get('/inventory', async (req, res) => {
  const client = req.auth!.client;
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const pageSize = Math.min(Math.max(1, Math.floor(Number(req.query.pageSize) || 12)), 100);
  const search = sanitizeSearch(req.query.search).toLowerCase();
  const filter = String(req.query.filter || 'all').trim().toLowerCase();

  const [productsRes, variantsRes, openOrdersRes, lowStockThreshold] = await Promise.all([
    client
      .from('products')
      .select('id, sku, name, brand_name, category_slug, stock_quantity, price, reseller_price, image_url, is_active, product_status, updated_at, created_at')
      .order('updated_at', { ascending: false }),
    client
      .from('product_variants')
      .select('id, product_id, sku, color, storage, price_override, reseller_price_override, stock_quantity, is_active, created_at')
      .order('created_at', { ascending: true }),
    client
      .from('orders')
      .select('id, order_status, order_items(product_id, variant_id, quantity, returned_quantity)')
      .in('order_status', ['Order Placed', 'Order Confirmed', 'Processing', 'Ready to Ship']),
    getLowStockThreshold(client),
  ]);

  const firstErr = productsRes.error || variantsRes.error || openOrdersRes.error;
  if (firstErr) {
    const failedQuery = productsRes.error
      ? 'products'
      : variantsRes.error
      ? 'product_variants'
      : 'open_orders_reserved';
    console.error('[TechVault Admin Inventory] Failed to load inventory:', {
      failedQuery,
      code: firstErr.code,
      message: firstErr.message,
      details: firstErr.details,
      hint: firstErr.hint,
    });
    const schemaMissing = isSchemaMissingError(firstErr);
    const permissionDenied = isPermissionDeniedError(firstErr);
    const status = schemaMissing ? 503 : permissionDenied ? 403 : 500;
    return res.status(status).json({
      ok: false,
      schemaReady: !schemaMissing,
      error: schemaMissing
        ? 'Inventory schema is missing required table or column. Run migration 012.'
        : permissionDenied
        ? `Database permission denied while reading ${failedQuery}.`
        : 'Failed to load inventory.',
    });
  }

  // Compute reserved units from active unshipped orders (no duplicate stored column)
  const reservedByProduct = new Map<string, number>();
  const reservedByVariant = new Map<string, number>();
  for (const ord of openOrdersRes.data || []) {
    const items = Array.isArray(ord.order_items) ? ord.order_items : [];
    for (const item of items) {
      const remaining = Math.max(0, Number(item.quantity || 0) - Number(item.returned_quantity || 0));
      if (remaining <= 0) continue;
      if (item.product_id) {
        reservedByProduct.set(item.product_id, (reservedByProduct.get(item.product_id) || 0) + remaining);
      }
      if (item.variant_id) {
        reservedByVariant.set(item.variant_id, (reservedByVariant.get(item.variant_id) || 0) + remaining);
      }
    }
  }

  const variantsByProduct = new Map<string, Array<Record<string, unknown>>>();
  for (const v of variantsRes.data || []) {
    const vReserved = reservedByVariant.get(v.id) || 0;
    const vStock = Number(v.stock_quantity ?? 0);
    const list = variantsByProduct.get(v.product_id) || [];
    list.push({
      id: v.id,
      productId: v.product_id,
      sku: v.sku || '',
      color: v.color || '',
      storage: v.storage || '',
      label: [v.color, v.storage].filter(Boolean).join(' / ') || v.sku || 'Variant',
      priceOverride: v.price_override !== null ? Number(v.price_override) : null,
      resellerPriceOverride: v.reseller_price_override !== null ? Number(v.reseller_price_override) : null,
      stock: vStock,
      reservedStock: vReserved,
      availableStock: Math.max(0, vStock),
      isActive: v.is_active !== false,
      status: vStock <= 0 ? 'Out of Stock' : vStock <= lowStockThreshold ? 'Low Stock' : 'In Stock',
    });
    variantsByProduct.set(v.product_id, list);
  }

  const allItems = (productsRes.data || []).map((p) => {
    const allVariants = variantsByProduct.get(p.id) || [];
    const activeVariants = allVariants.filter((v) => v.isActive !== false);
    const hasVariants = activeVariants.length > 0;
    const currentStock = hasVariants
      ? activeVariants.reduce((sum, v) => sum + Number(v.stock || 0), 0)
      : Number(p.stock_quantity ?? 0);
    const reservedStock = reservedByProduct.get(p.id) || 0;
    const availableStock = Math.max(0, currentStock);
    const stockStatus =
      currentStock <= 0 ? 'Out of Stock' : currentStock <= lowStockThreshold ? 'Low Stock' : 'In Stock';

    return {
      id: p.id,
      sku: p.sku || '',
      name: p.name,
      brand: p.brand_name || '',
      category: p.category_slug || '',
      image: p.image_url || '',
      price: Number(p.price || 0),
      resellerPrice: Number(p.reseller_price || 0),
      isActive: p.is_active !== false,
      productStatus: p.product_status || 'Active',
      hasVariants,
      variantCount: allVariants.length,
      activeVariantCount: activeVariants.length,
      variants: allVariants,
      currentStock,
      reservedStock,
      availableStock,
      stockStatus,
      lowStock: currentStock > 0 && currentStock <= lowStockThreshold,
      outOfStock: currentStock <= 0,
      lastStockUpdate: p.updated_at || p.created_at || null,
    };
  });

  const summary = {
    totalProducts: allItems.length,
    inStockCount: allItems.filter((i) => i.currentStock > 0).length,
    lowStockCount: allItems.filter((i) => i.lowStock).length,
    outOfStockCount: allItems.filter((i) => i.outOfStock).length,
    variantProductCount: allItems.filter((i) => i.hasVariants).length,
    totalUnitsOnHand: allItems.reduce((s, i) => s + i.currentStock, 0),
    totalReservedUnits: allItems.reduce((s, i) => s + i.reservedStock, 0),
  };

  let filtered = allItems;
  if (search) {
    filtered = filtered.filter((i) => {
      const variantMatch = i.variants.some(
        (v) =>
          String(v.sku || '').toLowerCase().includes(search) ||
          String(v.label || '').toLowerCase().includes(search)
      );
      return (
        i.name.toLowerCase().includes(search) ||
        i.sku.toLowerCase().includes(search) ||
        i.brand.toLowerCase().includes(search) ||
        i.category.toLowerCase().includes(search) ||
        variantMatch
      );
    });
  }

  if (filter === 'in_stock') filtered = filtered.filter((i) => i.currentStock > 0);
  else if (filter === 'low') filtered = filtered.filter((i) => i.lowStock);
  else if (filter === 'out') filtered = filtered.filter((i) => i.outOfStock);
  else if (filter === 'variants') filtered = filtered.filter((i) => i.hasVariants);
  else if (filter === 'visible') filtered = filtered.filter((i) => i.isActive);
  else if (filter === 'hidden') filtered = filtered.filter((i) => !i.isActive);

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;

  return res.json({
    ok: true,
    lowStockThreshold,
    summary,
    items: filtered.slice(start, start + pageSize),
    total,
    page: safePage,
    pageSize,
    totalPages,
  });
});

adminRouter.post('/inventory/adjust', async (req, res) => {
  const parsed = inventoryAdjustSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const { data, error } = await req.auth!.client.rpc('adjust_inventory_atomic', {
    p_product_id: parsed.data.productId,
    p_variant_id: parsed.data.variantId || null,
    p_new_stock: parsed.data.newStock,
    p_reason: parsed.data.reason,
  });

  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || 'Failed to adjust inventory.',
    });
  }

  return res.json({ ok: true, result: data });
});

adminRouter.post('/inventory/variants', async (req, res) => {
  const parsed = variantSaveSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const { data, error } = await req.auth!.client.rpc('save_product_variant_atomic', {
    p_product_id: parsed.data.productId,
    p_variant_id: parsed.data.variantId || null,
    p_sku: parsed.data.sku || null,
    p_color: parsed.data.color || '',
    p_storage: parsed.data.storage || '',
    p_price_override: parsed.data.priceOverride ?? null,
    p_reseller_price_override: parsed.data.resellerPriceOverride ?? null,
    p_stock_quantity: parsed.data.stockQuantity,
    p_is_active: parsed.data.isActive !== false,
    p_reason: parsed.data.reason || 'Variant created/updated by admin',
  });

  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || 'Failed to save variant.',
    });
  }

  return res.status(parsed.data.variantId ? 200 : 201).json({ ok: true, result: data });
});

adminRouter.patch('/inventory/variants/:variantId', async (req, res) => {
  const variantId = String(req.params.variantId || '').trim();
  const parsed = variantSaveSchema.safeParse({ ...req.body, variantId });
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const { data, error } = await req.auth!.client.rpc('save_product_variant_atomic', {
    p_product_id: parsed.data.productId,
    p_variant_id: variantId,
    p_sku: parsed.data.sku || null,
    p_color: parsed.data.color || '',
    p_storage: parsed.data.storage || '',
    p_price_override: parsed.data.priceOverride ?? null,
    p_reseller_price_override: parsed.data.resellerPriceOverride ?? null,
    p_stock_quantity: parsed.data.stockQuantity,
    p_is_active: parsed.data.isActive !== false,
    p_reason: parsed.data.reason || 'Variant updated by admin',
  });

  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || 'Failed to update variant.',
    });
  }

  return res.json({ ok: true, result: data });
});

adminRouter.get('/inventory/history', async (req, res) => {
  const productId = String(req.query.productId || '').trim();
  const variantId = String(req.query.variantId || '').trim();
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 100), 300);

  let query = req.auth!.client
    .from('inventory_transactions')
    .select('*, products(name, sku), product_variants(sku, color, storage)')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (productId) query = query.eq('product_id', productId);
  if (variantId) query = query.eq('variant_id', variantId);

  const { data, error } = await query;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: isSchemaMissingError(error)
        ? 'Inventory history table not migrated yet. Run migration 012.'
        : 'Failed to load inventory history.',
    });
  }

  return res.json({ ok: true, transactions: (data || []).map(mapInventoryTransactionRow) });
});

adminRouter.delete('/products/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!id) {
    return res.status(400).json({ ok: false, error: 'Product ID is required.' });
  }

  let { data: existing, error: fetchErr } = await req.auth!.client
    .from('products')
    .select('id, name, product_status, video_path, video_provider, product_images(provider, public_id)')
    .eq('id', id)
    .maybeSingle();

  if (fetchErr && isSchemaMissingError(fetchErr)) {
    const fallbackRes = await req.auth!.client
      .from('products')
      .select('id, name, product_status, product_images(provider, public_id)')
      .eq('id', id)
      .maybeSingle();
    existing = fallbackRes.data
      ? { ...fallbackRes.data, video_path: '', video_provider: '' }
      : null;
    fetchErr = fallbackRes.error;
  }

  if (fetchErr) {
    console.error('[TechVault Admin Products] Failed to load product before delete:', {
      productId: id,
      code: fetchErr.code,
      message: fetchErr.message,
      details: fetchErr.details,
      hint: fetchErr.hint,
    });
    const mappedErr = classifyProductDbError(fetchErr, 'Failed to load product.');
    return res.status(mappedErr.status).json({ ok: false, error: mappedErr.message });
  }
  if (!existing) {
    return res.status(404).json({ ok: false, error: 'Product not found.' });
  }

  const { error } = await req.auth!.client.from('products').delete().eq('id', id);
  if (error) {
    console.error('[TechVault Admin Products] Failed to delete product:', {
      productId: id,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    if (String(error.code || '') === '23503') {
      return res.status(409).json({
        ok: false,
        code: 'PRODUCT_HAS_INVENTORY_HISTORY',
        canArchive: true,
        error:
          'This product cannot be deleted because it has inventory transaction history. Archive it instead to hide it from the storefront while preserving inventory and order records.',
      });
    }
    if (isPermissionDeniedError(error)) {
      return res.status(403).json({
        ok: false,
        error: error.message || 'Permission denied while deleting product.',
      });
    }
    const mappedErr = classifyProductDbError(error, 'Failed to delete product.');
    return res.status(mappedErr.status).json({ ok: false, error: mappedErr.message });
  }

  if (Array.isArray(existing.product_images)) {
    for (const img of existing.product_images) {
      if (img.public_id) {
        await deleteStoredImage(req.auth!.client, img.provider, img.public_id);
      }
    }
  }

  if (existing.video_path) {
    await deleteStoredProductVideoIfUnreferenced(
      req.auth!.client,
      existing.video_provider || 'supabase',
      existing.video_path,
      id
    );
  }

  await logAdminAction(
    req,
    'delete_product',
    existing.name || id,
    `Deleted product "${existing.name || id}"`,
    { productId: id },
    'product',
    id
  );

  return res.json({ ok: true });
});

// ---- PRODUCT IMAGES GALLERY CRUD ----
adminRouter.get('/products/:id/images', async (req, res) => {
  const productId = String(req.params.id || '').trim();
  const { data, error } = await req.auth!.client
    .from('product_images')
    .select('*')
    .eq('product_id', productId)
    .order('display_order', { ascending: true });
  if (error) return res.status(500).json({ ok: false, error: 'Failed to load product images.' });
  return res.json({ ok: true, images: data || [] });
});

adminRouter.post('/products/:id/images', async (req, res) => {
  const productId = String(req.params.id || '').trim();
  const parsed = productImageAttachSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const { count } = await req.auth!.client
    .from('product_images')
    .select('id', { count: 'exact', head: true })
    .eq('product_id', productId);

  const shouldBePrimary = parsed.data.isPrimary || (count || 0) === 0;
  if (shouldBePrimary) {
    await req.auth!.client
      .from('product_images')
      .update({ is_primary: false })
      .eq('product_id', productId);
  }

  const { data, error } = await req.auth!.client
    .from('product_images')
    .insert({
      product_id: productId,
      image_url: parsed.data.url,
      alt_text: parsed.data.altText,
      provider: parsed.data.provider,
      public_id: parsed.data.publicId,
      is_primary: shouldBePrimary,
      mime_type: parsed.data.mimeType,
      file_size: parsed.data.fileSize,
      display_order: count || 0,
      uploaded_by: req.auth!.userId,
    })
    .select('*')
    .single();

  if (error) return res.status(400).json({ ok: false, error: error.message });

  if (shouldBePrimary) {
    await req.auth!.client
      .from('products')
      .update({ image_url: parsed.data.url })
      .eq('id', productId);
  }

  await logAdminAction(
    req,
    'add_product_image',
    productId,
    `Added image to product ${productId}${shouldBePrimary ? ' (set as primary)' : ''}`,
    { imageId: data.id, provider: parsed.data.provider, isPrimary: shouldBePrimary },
    'product_image',
    data.id
  );

  return res.status(201).json({ ok: true, image: data });
});

adminRouter.patch('/products/:id/images/:imageId/primary', async (req, res) => {
  const productId = String(req.params.id || '').trim();
  const imageId = String(req.params.imageId || '').trim();

  await req.auth!.client
    .from('product_images')
    .update({ is_primary: false })
    .eq('product_id', productId);

  const { data, error } = await req.auth!.client
    .from('product_images')
    .update({ is_primary: true })
    .eq('id', imageId)
    .eq('product_id', productId)
    .select('*')
    .single();

  if (error) return res.status(400).json({ ok: false, error: error.message });

  await req.auth!.client
    .from('products')
    .update({ image_url: data.image_url })
    .eq('id', productId);

  await logAdminAction(
    req,
    'set_primary_product_image',
    productId,
    `Set primary image for product ${productId}`,
    { imageId },
    'product_image',
    imageId
  );

  return res.json({ ok: true, image: data });
});

adminRouter.delete('/products/:id/images/:imageId', async (req, res) => {
  const productId = String(req.params.id || '').trim();
  const imageId = String(req.params.imageId || '').trim();

  const { data: existing } = await req.auth!.client
    .from('product_images')
    .select('*')
    .eq('id', imageId)
    .eq('product_id', productId)
    .maybeSingle();

  if (!existing) return res.status(404).json({ ok: false, error: 'Image not found.' });

  const { error } = await req.auth!.client
    .from('product_images')
    .delete()
    .eq('id', imageId)
    .eq('product_id', productId);

  if (error) return res.status(400).json({ ok: false, error: error.message });

  if (existing.public_id) {
    await deleteStoredImage(req.auth!.client, existing.provider, existing.public_id);
  }

  // Promote next remaining image if deleted image was primary
  if (existing.is_primary) {
    const { data: nextImg } = await req.auth!.client
      .from('product_images')
      .select('*')
      .eq('product_id', productId)
      .order('display_order', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (nextImg) {
      await req.auth!.client.from('product_images').update({ is_primary: true }).eq('id', nextImg.id);
      await req.auth!.client.from('products').update({ image_url: nextImg.image_url }).eq('id', productId);
    } else {
      await req.auth!.client.from('products').update({ image_url: '' }).eq('id', productId);
    }
  }

  await logAdminAction(
    req,
    'delete_product_image',
    productId,
    `Deleted image from product ${productId}`,
    { imageId },
    'product_image',
    imageId
  );

  return res.json({ ok: true });
});

// ---- CATEGORIES ----
adminRouter.get('/categories', async (req, res) => {
  const { data, error } = await req.auth!.client
    .from('categories')
    .select('*')
    .order('display_order', { ascending: true });
  if (error) return res.status(500).json({ ok: false, error: 'Failed to load categories.' });
  return res.json({ ok: true, categories: (data || []).map(mapCategoryRow) });
});

adminRouter.patch('/categories/:slug', async (req, res) => {
  const parsed = categoryPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const patch: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.description !== undefined) patch.description = parsed.data.description;
  if (parsed.data.icon !== undefined) patch.icon = parsed.data.icon;
  if (parsed.data.image !== undefined) patch.image_url = parsed.data.image;
  if (parsed.data.bannerImage !== undefined) patch.banner_image_url = parsed.data.bannerImage;
  if (parsed.data.bannerTitle !== undefined) patch.banner_title = parsed.data.bannerTitle;
  if (parsed.data.bannerSubtitle !== undefined) patch.banner_subtitle = parsed.data.bannerSubtitle;
  if (parsed.data.isActive !== undefined) patch.is_active = parsed.data.isActive;
  if (parsed.data.displayOrder !== undefined) patch.display_order = parsed.data.displayOrder;

  const { data, error } = await req.auth!.client
    .from('categories')
    .update(patch)
    .eq('slug', String(req.params.slug))
    .select('*')
    .single();

  if (error) {
    return res.status(error.code === 'PGRST116' ? 404 : 400).json({
      ok: false,
      error: error.code === 'PGRST116' ? 'Category not found.' : error.message,
    });
  }

  await logAdminAction(
    req,
    'update_category',
    data.name,
    `Updated category "${data.name}" (${Object.keys(patch).join(', ')})`,
    { slug: data.slug, changedFields: Object.keys(patch) },
    'category',
    data.slug
  );

  return res.json({ ok: true, category: mapCategoryRow(data) });
});

// ---- BRANDS ----
adminRouter.get('/brands', async (req, res) => {
  const { data, error } = await req.auth!.client
    .from('brands')
    .select('*')
    .order('display_order', { ascending: true });
  if (error) return res.status(500).json({ ok: false, error: 'Failed to load brands.' });
  return res.json({ ok: true, brands: (data || []).map(mapBrandRow) });
});

adminRouter.patch('/brands/:id', async (req, res) => {
  const parsed = brandPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const patch: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.tagline !== undefined) patch.tagline = parsed.data.tagline;
  if (parsed.data.origin !== undefined) patch.origin = parsed.data.origin;
  if (parsed.data.logoUrl !== undefined) patch.logo_url = parsed.data.logoUrl;
  if (parsed.data.isActive !== undefined) patch.is_active = parsed.data.isActive;
  if (parsed.data.displayOrder !== undefined) patch.display_order = parsed.data.displayOrder;

  if (Object.keys(patch).length === 0) {
    return res.status(400).json({ ok: false, error: 'No valid brand fields provided to update.' });
  }

  const { data, error } = await req.auth!.client
    .from('brands')
    .update(patch)
    .eq('id', String(req.params.id))
    .select('*')
    .single();

  if (error) {
    if (error.code === 'PGRST116') {
      return res.status(404).json({ ok: false, error: 'Brand not found.' });
    }
    if (isPermissionDeniedError(error)) {
      return res.status(403).json({
        ok: false,
        error:
          'Permission denied for table brands. Grant UPDATE on public.brands to the authenticated role while keeping the admin-only RLS policy enabled.',
      });
    }
    return res.status(400).json({ ok: false, error: error.message });
  }

  await logAdminAction(
    req,
    'update_brand',
    data.name,
    `Updated brand "${data.name}" (${Object.keys(patch).join(', ')})`,
    { brandId: data.id, changedFields: Object.keys(patch) },
    'brand',
    data.id
  );

  return res.json({ ok: true, brand: mapBrandRow(data) });
});

// ---- ORDERS & TRACKING (Atomic RPC) ----
adminRouter.get('/orders', async (req, res) => {
  const { data, error } = await req.auth!.client
    .from('orders')
    .select('*, order_items(*), order_tracking_events(*)')
    .order('created_at', { ascending: false })
    .limit(500);

  if (error) {
    console.error('[TechVault Admin Orders] Failed to load orders:', {
      code: error.code || null,
      message: error.message || null,
    });
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: isSchemaMissingError(error) ? 'Database schema not migrated yet.' : 'Failed to load orders.',
    });
  }
  return res.json({
    ok: true,
    orders: (data || []).map((row) => mapOrderRow(row, { includeResellerFinancials: true })),
  });
});

adminRouter.patch('/orders/:id', async (req, res) => {
  const parsed = updateOrderTrackingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const orderIdOrNumber = String(req.params.id || '').trim();
  const dbId = await resolveOrderDbId(req.auth!.client, orderIdOrNumber);
  if (!dbId) return res.status(404).json({ ok: false, error: 'Order not found.' });

  const { data, error } = await req.auth!.client.rpc('transition_order_status_atomic', {
    p_order_id: dbId,
    p_next_status: parsed.data.status || 'Processing',
    p_courier_provider: parsed.data.courierProvider || null,
    p_tracking_number: parsed.data.trackingNumber || null,
    p_note: parsed.data.trackingNote || '',
    p_payment_confirmed: Boolean(parsed.data.paymentConfirmed),
    p_restore_inventory: Boolean(parsed.data.restoreInventory),
  });

  if (error) return res.status(400).json({ ok: false, error: error.message });

  await logAdminAction(
    req,
    'update_order_status',
    orderIdOrNumber,
    `Updated order ${orderIdOrNumber} status to "${parsed.data.status || 'Processing'}"`,
    {
      status: parsed.data.status,
      courierProvider: parsed.data.courierProvider || null,
      trackingNumber: parsed.data.trackingNumber || null,
      paymentConfirmed: Boolean(parsed.data.paymentConfirmed),
      restoreInventory: Boolean(parsed.data.restoreInventory),
    },
    'order',
    dbId
  );

  return res.json({ ok: true, result: data });
});

adminRouter.post('/orders/:id/confirm-payment', async (req, res) => {
  const orderIdOrNumber = String(req.params.id || '').trim();
  const dbId = await resolveOrderDbId(req.auth!.client, orderIdOrNumber);
  if (!dbId) return res.status(404).json({ ok: false, error: 'Order not found.' });

  const note = String(req.body?.note || '').trim().slice(0, 300);
  const { data, error } = await req.auth!.client.rpc('confirm_order_payment_atomic', {
    p_order_id: dbId,
    p_note: note,
  });

  if (error) return res.status(400).json({ ok: false, error: error.message || 'Payment confirmation failed.' });
  return res.json({ ok: true, result: data });
});

adminRouter.post('/orders/:id/restore-inventory', async (req, res) => {
  const orderIdOrNumber = String(req.params.id || '').trim();
  const dbId = await resolveOrderDbId(req.auth!.client, orderIdOrNumber);
  if (!dbId) return res.status(404).json({ ok: false, error: 'Order not found.' });

  const { data: orderRow, error: orderErr } = await req.auth!.client
    .from('orders')
    .select('id, order_status, inventory_restored_at')
    .eq('id', dbId)
    .maybeSingle();

  if (orderErr || !orderRow) {
    return res.status(404).json({ ok: false, error: 'Order not found.' });
  }
  if (orderRow.order_status === 'Failed Delivery') {
    return res.status(400).json({
      ok: false,
      error:
        'Stock cannot be automatically restored for Failed Delivery orders. Confirm the parcel physically returned to the warehouse, mark the order as Returned, and then restore stock.',
    });
  }
  if (orderRow.inventory_restored_at) {
    return res.status(400).json({
      ok: false,
      error: 'Inventory has already been restored for this order.',
    });
  }

  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  const { data, error } = await req.auth!.client.rpc('restore_order_inventory_atomic', {
    p_order_id: dbId,
    p_reason: reason,
  });

  if (error) return res.status(400).json({ ok: false, error: error.message || 'Inventory restore failed.' });
  return res.json({ ok: true, result: data });
});

adminRouter.post('/orders/:id/return', async (req, res) => {
  const parsed = partialReturnSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const orderIdOrNumber = String(req.params.id || '').trim();
  const dbId = await resolveOrderDbId(req.auth!.client, orderIdOrNumber);
  if (!dbId) return res.status(404).json({ ok: false, error: 'Order not found.' });

  const idempotencyKey = parsed.data.idempotencyKey || `ret-${crypto.randomUUID()}`;
  const rpcItems = parsed.data.items.map((item) => ({
    ...(item.orderItemId ? { order_item_id: item.orderItemId } : {}),
    ...(item.productId ? { product_id: item.productId } : {}),
    ...(item.variantId ? { variant_id: item.variantId } : {}),
    quantity: item.quantity,
  }));

  const { data, error } = await req.auth!.client.rpc('process_order_return_atomic', {
    p_order_id: dbId,
    p_idempotency_key: idempotencyKey,
    p_items: rpcItems,
    p_restore_inventory: parsed.data.restoreInventory !== false,
    p_reason: parsed.data.reason,
  });

  if (error) return res.status(400).json({ ok: false, error: error.message || 'Return processing failed.' });
  return res.json({ ok: true, result: data });
});

// ---- CUSTOMERS & USERS (Secure Backend Partial Case-Insensitive Search) ----
async function runCustomerQuery(
  req: import('express').Request,
  includePathColumns: boolean
) {
  const q = sanitizeSearch(req.query.q);
  const status = String(req.query.status || 'all').trim();
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 100), 200);
  const cols = includePathColumns
    ? 'id, email, full_name, phone, city, address, avatar_url, cover_url, avatar_path, cover_path, role, account_status, created_at'
    : 'id, email, full_name, phone, city, address, avatar_url, cover_url, role, account_status, created_at';

  let query = req.auth!.client
    .from('profiles')
    .select(cols)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (req.query.role) {
    const roleFilter = String(req.query.role).trim();
    if (['customer', 'reseller', 'admin'].includes(roleFilter)) {
      query = query.eq('role', roleFilter);
    }
  }
  if (status && status !== 'all') {
    query = query.eq('account_status', status);
  }
  if (q) {
    query = query.or(`full_name.ilike.%${q}%,city.ilike.%${q}%,phone.ilike.%${q}%,email.ilike.%${q}%`);
  }
  return query;
}

async function queryCustomers(req: import('express').Request, res: import('express').Response) {
  let result = await runCustomerQuery(req, true);
  if (result.error && (result.error.code === '42703' || /avatar_path|cover_path/i.test(result.error.message || ''))) {
    result = await runCustomerQuery(req, false);
  }
  const { data, error } = result;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? 'Database schema not migrated yet.' : 'Failed to search customers.',
    });
  }
  const rows = await Promise.all(
    (data || []).map(async (row) => {
      const media = await resolveProfileMediaUrls(req.auth!.client, row as unknown as Record<string, unknown>);
      return {
        ...(row as unknown as Record<string, unknown>),
        avatar_url: media.avatarUrl,
        cover_url: media.coverUrl,
      };
    })
  );
  return res.json({ ok: true, users: rows, customers: rows });
}

adminRouter.get('/users', queryCustomers);
adminRouter.get('/customers', (req, res) => {
  if (!req.query.role) req.query.role = 'customer';
  return queryCustomers(req, res);
});

// Admins are strictly forbidden from modifying customer/user personal profile details
const denyProfileEdit = (req: import('express').Request, res: import('express').Response) => {
  if (String(req.params.id || '') !== req.auth!.userId) {
    return res.status(403).json({
      ok: false,
      error: 'Forbidden: administrators cannot edit customer personal profile details.',
    });
  }
  return res.status(400).json({
    ok: false,
    error: 'Use /api/profile to update your own profile.',
  });
};
adminRouter.patch('/customers/:id', denyProfileEdit);
adminRouter.put('/customers/:id', denyProfileEdit);
adminRouter.patch('/users/:id', denyProfileEdit);
adminRouter.put('/users/:id', denyProfileEdit);

adminRouter.patch('/customers/:id/status', async (req, res) => {
  const status = String(req.body?.status || '').trim();
  if (!['Active', 'Pending Review', 'Suspended', 'Deactivated'].includes(status)) {
    return res.status(400).json({ ok: false, error: 'Invalid account status.' });
  }
  const id = String(req.params.id || '').trim();
  const { data, error } = await req.auth!.client
    .from('profiles')
    .update({ account_status: status })
    .eq('id', id)
    .select('id, email, full_name, phone, city, role, account_status')
    .single();
  if (error) return res.status(400).json({ ok: false, error: error.message });

  await logAdminAction(
    req,
    'update_customer_status',
    data.email || id,
    `Changed customer "${data.full_name || data.email}" status to ${status}`,
    { userId: id, status },
    'customer',
    id
  );
  return res.json({ ok: true, customer: data });
});

// ---- RESELLERS (Secure Backend Partial Case-Insensitive Search) ----
adminRouter.get('/resellers', async (req, res) => {
  const q = sanitizeSearch(req.query.q);
  const status = String(req.query.status || 'all').trim();

  const buildResellerQuery = (includePathCol: boolean) => {
    let query = req.auth!.client
      .from('reseller_profiles')
      .select(
        includePathCol
          ? '*, profiles(email, full_name, phone, city, avatar_url, avatar_path)'
          : '*, profiles(email, full_name, phone, city, avatar_url)'
      )
      .order('created_at', { ascending: false })
      .limit(200);
    if (status && status !== 'all') {
      query = query.eq('reseller_status', status);
    }
    return query;
  };

  let result = await buildResellerQuery(true);
  if (result.error && (result.error.code === '42703' || /avatar_path/i.test(result.error.message || ''))) {
    result = await buildResellerQuery(false);
  }
  const { data, error } = result;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? 'Database schema not migrated yet.' : 'Failed to load resellers.',
    });
  }

  let rows = data || [];
  if (q) {
    const needle = q.toLowerCase();
    rows = rows.filter((r) => {
      const p = (r.profiles || {}) as Record<string, string | undefined>;
      return [
        r.business_name,
        r.phone,
        r.city,
        r.reseller_code,
        p.full_name,
        p.email,
        p.phone,
        p.city,
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(needle));
    });
  }

  const hydratedRows = await Promise.all(
    rows.map(async (r) => {
      const p = r.profiles as Record<string, unknown> | null | undefined;
      if (!p) return r;
      const media = await resolveProfileMediaUrls(req.auth!.client, p);
      return { ...r, profiles: { ...p, avatar_url: media.avatarUrl } };
    })
  );

  return res.json({ ok: true, resellers: hydratedRows });
});

adminRouter.patch('/resellers/:id', async (req, res) => {
  const allowedStatus = ['Pending Review', 'Active', 'Suspended', 'Rejected'];
  const status = String(req.body?.status || '').trim();
  if (!allowedStatus.includes(status)) {
    return res.status(400).json({ ok: false, error: 'Invalid reseller status.' });
  }

  const resellerId = String(req.params.id || '').trim();
  const note = String(req.body?.note || '').trim().slice(0, 300);

  const { data, error } = await req.auth!.client.rpc('update_reseller_status_atomic', {
    p_reseller_id: resellerId,
    p_status: status,
    p_note: note,
  });

  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || 'Failed to update reseller status.',
    });
  }

  return res.json({ ok: true, reseller: data });
});

// ---- RESELLER WALLET CONFIG, RELEASES, ADJUSTMENTS & WITHDRAWALS ----
adminRouter.get('/wallet/config', async (req, res) => {
  const config = await getWalletConfig(req.auth!.client);
  return res.json({
    ok: true,
    schemaVersion: '010',
    features: {
      withdrawalsEnabled: true,
      reservedCommissionEnabled: false,
      twoStepPayoutConfirmationEnabled: false,
    },
    config,
  });
});

adminRouter.put('/wallet/config', async (_req, res) => {
  return res.status(503).json({
    ok: false,
    schemaReady: false,
    error: 'Return-window and withdrawal policy settings are not enabled on migrations 001–008.',
  });
});

adminRouter.post('/wallet/release-matured', async (_req, res) => {
  return res.status(503).json({
    ok: false,
    schemaReady: false,
    error: 'Reserved commission release requires a future wallet migration and is not enabled on migrations 001–008.',
  });
});

function roundMoney(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round(num * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function maskPayoutAccount(raw: unknown): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.length <= 4) return '****';
  if (val.length <= 7) {
    return `${val.slice(0, 2)}${'*'.repeat(val.length - 4)}${val.slice(-2)}`;
  }
  const hiddenCount = Math.min(6, Math.max(3, val.length - 7));
  return `${val.slice(0, 3)}${'*'.repeat(hiddenCount)}${val.slice(-4)}`;
}

function extractRefundReason(internalNotes: unknown): string {
  if (!Array.isArray(internalNotes)) return '';
  for (let i = internalNotes.length - 1; i >= 0; i -= 1) {
    const entry = internalNotes[i];
    const text =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
        ? String((entry as Record<string, unknown>).text ?? (entry as Record<string, unknown>).note ?? (entry as Record<string, unknown>).message ?? '')
        : '';
    const trimmed = text.trim();
    if (trimmed && /refund|return/i.test(trimmed)) {
      return trimmed.slice(0, 240);
    }
  }
  return '';
}

function formatWalletTypeLabel(txType: string): string {
  switch (txType) {
    case 'order_earning':
      return 'Commission Earned';
    case 'order_reversal':
      return 'Commission Reversal';
    case 'withdrawal_reserve':
      return 'Withdrawal Reserve';
    case 'withdrawal_release':
      return 'Withdrawal Release';
    case 'payout':
      return 'Reseller Payout';
    case 'bonus':
      return 'Bonus';
    case 'adjustment':
      return 'Adjustment';
    default:
      return txType
        ? txType.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
        : 'Wallet Transaction';
  }
}

async function fetchPagedRows<T>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message?: string; details?: string; hint?: string } | null }>,
  pageSize = 1000,
  maxPages = 10
): Promise<{ rows: T[]; truncated: boolean; error: { code?: string; message?: string; details?: string; hint?: string } | null }> {
  const rows: T[] = [];
  let truncated = false;
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) {
      return { rows: [], truncated: false, error };
    }
    const chunk = Array.isArray(data) ? data : [];
    rows.push(...chunk);
    if (chunk.length < pageSize) {
      return { rows, truncated: false, error: null };
    }
    if (page === maxPages - 1) {
      truncated = true;
    }
  }
  return { rows, truncated, error: null };
}

// ---- ADMIN FINANCE (Read-Only Live Ledger, Refunds, Commissions & Payouts) ----
adminRouter.get('/finance', async (req, res) => {
  const client = req.auth!.client;

  const [ordersRes, resellersRes, salesRes, txnsRes, withdrawalsRes] = await Promise.all([
    fetchPagedRows<Record<string, unknown>>((from, to) =>
      client
        .from('orders')
        .select(
          'id, order_number, order_type, customer_name, payment_method, payment_status, order_status, refund_status, refund_amount, delivery_fee, total_amount, reseller_id, internal_notes, created_at, updated_at'
        )
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)
    ),
    fetchPagedRows<Record<string, unknown>>((from, to) =>
      client
        .from('reseller_profiles')
        .select('id, user_id, reseller_code, business_name, phone, profiles(full_name, email)')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)
    ),
    fetchPagedRows<Record<string, unknown>>((from, to) =>
      client
        .from('reseller_sales')
        .select(
          'id, reseller_id, order_id, gross_sale, wholesale_cost, earning_amount, sale_status, credited_at, created_at, updated_at, orders(order_number, order_status, payment_status, total_amount)'
        )
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)
    ),
    fetchPagedRows<Record<string, unknown>>((from, to) =>
      client
        .from('wallet_transactions')
        .select('id, reseller_id, reference_id, transaction_type, amount, status, description, created_at')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)
    ),
    fetchPagedRows<Record<string, unknown>>((from, to) =>
      client
        .from('reseller_withdrawal_requests')
        .select(
          'id, withdrawal_number, reseller_id, user_id, amount, status, payout_method, payout_account, payment_reference, processed_by, processed_at, created_at, updated_at'
        )
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)
    ),
  ]);

  const queryErrors = [
    { query: 'orders', error: ordersRes.error },
    { query: 'reseller_profiles', error: resellersRes.error },
    { query: 'reseller_sales', error: salesRes.error },
    { query: 'wallet_transactions', error: txnsRes.error },
    { query: 'reseller_withdrawal_requests', error: withdrawalsRes.error },
  ].filter((entry) => entry.error);

  if (queryErrors.length > 0) {
    const first = queryErrors[0];
    console.error('[TechVault Admin Finance] Failed to load finance data:', {
      failingQueries: queryErrors.map((e) => ({
        query: e.query,
        code: e.error?.code,
        message: e.error?.message,
        details: e.error?.details,
        hint: e.error?.hint,
      })),
    });
    const schemaMissing = queryErrors.some((e) => isSchemaMissingError(e.error));
    return res.status(schemaMissing ? 503 : 500).json({
      ok: false,
      schemaReady: !schemaMissing,
      error: schemaMissing
        ? `Required database schema missing on ${first.query}. Ensure migrations 001–010 are applied.`
        : 'Failed to load finance dashboard data.',
    });
  }

  // Build lookup maps to avoid N+1 queries and ensure deterministic joins
  const resellerMap = new Map<
    string,
    { id: string; resellerCode: string; resellerName: string; businessName: string }
  >();
  for (const row of resellersRes.rows) {
    const id = String(row.id || '');
    if (!id) continue;
    const rawProfile = row.profiles;
    const profile = Array.isArray(rawProfile)
      ? (rawProfile[0] as Record<string, unknown> | undefined)
      : (rawProfile as Record<string, unknown> | null);
    const fullName = String(profile?.full_name || '').trim();
    const businessName = String(row.business_name || '').trim();
    const resellerCode = String(row.reseller_code || '').trim();
    resellerMap.set(id, {
      id,
      resellerCode,
      resellerName: fullName || businessName || resellerCode || 'Reseller',
      businessName: businessName || fullName || '',
    });
  }

  const withdrawalByNumber = new Map<string, Record<string, unknown>>();
  const seenWithdrawalIds = new Set<string>();
  const payouts: Array<{
    id: string;
    withdrawalNumber: string;
    resellerId: string;
    resellerCode: string;
    resellerName: string;
    amount: number;
    payoutMethod: string;
    payoutAccountMasked: string;
    status: string;
    paymentReference: string;
    processedAt: string | null;
    createdAt: string | null;
  }> = [];

  let pendingWithdrawalCount = 0;
  let pendingWithdrawalAmount = 0;
  let totalPaidWithdrawals = 0;
  let paidWithdrawalCount = 0;
  let rejectedWithdrawalCount = 0;

  for (const row of withdrawalsRes.rows) {
    const id = String(row.id || '');
    if (!id || seenWithdrawalIds.has(id)) continue;
    seenWithdrawalIds.add(id);

    const withdrawalNumber = String(row.withdrawal_number || id);
    withdrawalByNumber.set(withdrawalNumber, row);

    const resellerId = String(row.reseller_id || '');
    const reseller = resellerMap.get(resellerId);
    const amount = roundMoney(row.amount);
    const status = String(row.status || 'Pending');

    if (status === 'Pending') {
      pendingWithdrawalCount += 1;
      pendingWithdrawalAmount = roundMoney(pendingWithdrawalAmount + amount);
    } else if (status === 'Paid') {
      paidWithdrawalCount += 1;
      totalPaidWithdrawals = roundMoney(totalPaidWithdrawals + amount);
    } else if (status === 'Rejected') {
      rejectedWithdrawalCount += 1;
    }

    payouts.push({
      id,
      withdrawalNumber,
      resellerId,
      resellerCode: reseller?.resellerCode || '',
      resellerName: reseller?.resellerName || 'Reseller',
      amount,
      payoutMethod: String(row.payout_method || ''),
      payoutAccountMasked: maskPayoutAccount(row.payout_account),
      status,
      paymentReference: String(row.payment_reference || ''),
      processedAt: row.processed_at ? String(row.processed_at) : null,
      createdAt: row.created_at ? String(row.created_at) : null,
    });
  }

  // Deduplicate orders and compute KPIs + payment ledger + refund queue
  const seenOrderIds = new Set<string>();
  const seenLedgerKeys = new Set<string>();

  let collectedRevenue = 0;
  let paidOrderCount = 0;
  let outstandingPayments = 0;
  let pendingOrderCount = 0;
  let totalRefunds = 0;
  let refundCompletedCount = 0;
  let refundProcessingCount = 0;
  let deliveryRevenue = 0;

  const ledger: Array<{
    id: string;
    source: 'order' | 'wallet';
    date: string | null;
    transactionType: string;
    typeLabel: string;
    referenceId: string;
    orderId: string | null;
    withdrawalId: string | null;
    partyName: string;
    partyRole: 'customer' | 'reseller_order' | 'reseller';
    description: string;
    amount: number;
    status: string;
    paymentStatus: string;
    paymentMethod: string;
    paymentReference: string;
  }> = [];

  const refunds: Array<{
    id: string;
    orderId: string;
    customerName: string;
    orderAmount: number;
    refundAmount: number;
    refundStatus: string;
    reason: string;
    paymentMethod: string;
    updatedAt: string | null;
    refundReference: string;
  }> = [];

  for (const row of ordersRes.rows) {
    const id = String(row.id || '');
    if (!id || seenOrderIds.has(id)) continue;
    seenOrderIds.add(id);

    const orderNumber = String(row.order_number || id);
    const orderType = String(row.order_type || 'customer');
    const paymentStatus = String(row.payment_status || 'Pending');
    const orderStatus = String(row.order_status || 'Order Placed');
    const refundStatus = String(row.refund_status || 'None');
    const totalAmount = roundMoney(row.total_amount);
    const deliveryFee = roundMoney(row.delivery_fee);
    const refundAmount = roundMoney(row.refund_amount);
    const customerName = String(row.customer_name || '—').trim() || '—';
    const paymentMethod = String(row.payment_method || '').trim();
    const createdAt = row.created_at ? String(row.created_at) : null;
    const updatedAt = row.updated_at ? String(row.updated_at) : createdAt;

    deliveryRevenue = roundMoney(deliveryRevenue + deliveryFee);

    if (paymentStatus === 'Paid') {
      collectedRevenue = roundMoney(collectedRevenue + totalAmount);
      paidOrderCount += 1;
    } else if (paymentStatus === 'Pending') {
      outstandingPayments = roundMoney(outstandingPayments + totalAmount);
      pendingOrderCount += 1;
    }

    if (refundStatus !== 'None') {
      if (refundStatus === 'Refunded') {
        totalRefunds = roundMoney(totalRefunds + refundAmount);
        refundCompletedCount += 1;
      } else if (refundStatus === 'Refund Processing') {
        refundProcessingCount += 1;
      }
      refunds.push({
        id: `REF-${orderNumber}`,
        orderId: orderNumber,
        customerName,
        orderAmount: totalAmount,
        refundAmount,
        refundStatus,
        reason: extractRefundReason(row.internal_notes),
        paymentMethod: paymentMethod || '—',
        updatedAt,
        refundReference: '',
      });
    }

    const ledgerKey = `order:${id}`;
    if (!seenLedgerKeys.has(ledgerKey)) {
      seenLedgerKeys.add(ledgerKey);
      const displayStatus = paymentStatus === 'Paid' ? 'Success' : paymentStatus;
      ledger.push({
        id: `PAY-${orderNumber}`,
        source: 'order',
        date: paymentStatus === 'Paid' ? updatedAt : createdAt,
        transactionType: 'order_payment',
        typeLabel: orderType === 'reseller' ? 'Reseller Order Payment' : 'Order Payment',
        referenceId: orderNumber,
        orderId: orderNumber,
        withdrawalId: null,
        partyName: customerName,
        partyRole: orderType === 'reseller' ? 'reseller_order' : 'customer',
        description: `${orderType === 'reseller' ? 'Reseller' : 'Customer'} order payment (${orderStatus})`,
        amount: totalAmount,
        status: displayStatus,
        paymentStatus,
        paymentMethod: paymentMethod || '—',
        paymentReference: '',
      });
    }
  }

  // Add wallet_transactions to ledger (never added to customer collectedRevenue)
  for (const row of txnsRes.rows) {
    const id = String(row.id || '');
    if (!id) continue;
    const ledgerKey = `wallet:${id}`;
    if (seenLedgerKeys.has(ledgerKey)) continue;
    seenLedgerKeys.add(ledgerKey);

    const resellerId = String(row.reseller_id || '');
    const reseller = resellerMap.get(resellerId);
    const txType = String(row.transaction_type || '').trim();
    const referenceId = String(row.reference_id || '').trim();
    const isOrderTx = txType === 'order_earning' || txType === 'order_reversal';
    const isWithdrawalTx =
      txType === 'withdrawal_reserve' || txType === 'withdrawal_release' || txType === 'payout';
    const wdRow = isWithdrawalTx ? withdrawalByNumber.get(referenceId) : undefined;

    ledger.push({
      id: `WTX-${id.slice(0, 8).toUpperCase()}`,
      source: 'wallet',
      date: row.created_at ? String(row.created_at) : null,
      transactionType: txType || 'adjustment',
      typeLabel: formatWalletTypeLabel(txType),
      referenceId,
      orderId: isOrderTx && referenceId ? referenceId : null,
      withdrawalId: isWithdrawalTx && referenceId ? referenceId : null,
      partyName: reseller?.resellerName || 'Reseller',
      partyRole: 'reseller',
      description: String(row.description || formatWalletTypeLabel(txType)).trim(),
      amount: roundMoney(row.amount),
      status: String(row.status || 'Completed'),
      paymentStatus: '',
      paymentMethod: wdRow ? String(wdRow.payout_method || '') : '',
      paymentReference: wdRow ? String(wdRow.payment_reference || '') : '',
    });
  }

  ledger.sort((a, b) => {
    const timeA = a.date ? new Date(a.date).getTime() : 0;
    const timeB = b.date ? new Date(b.date).getTime() : 0;
    const safeA = Number.isFinite(timeA) ? timeA : 0;
    const safeB = Number.isFinite(timeB) ? timeB : 0;
    if (safeB !== safeA) return safeB - safeA;
    return b.id.localeCompare(a.id);
  });

  // Reseller commissions from public.reseller_sales (strictly separated from withdrawals)
  const seenSaleIds = new Set<string>();
  const commissions: Array<{
    id: string;
    resellerId: string;
    resellerCode: string;
    resellerName: string;
    orderId: string;
    orderValue: number;
    grossSale: number;
    wholesaleCost: number;
    commissionAmount: number;
    status: string;
    earningDate: string | null;
    createdAt: string | null;
    orderStatus: string;
    paymentStatus: string;
  }> = [];

  let totalEarnedCommissions = 0;
  let totalPendingCommissions = 0;
  let totalReversedCommissions = 0;

  for (const row of salesRes.rows) {
    const id = String(row.id || '');
    if (!id || seenSaleIds.has(id)) continue;
    seenSaleIds.add(id);

    const resellerId = String(row.reseller_id || '');
    const reseller = resellerMap.get(resellerId);
    const rawOrder = row.orders;
    const order = Array.isArray(rawOrder)
      ? (rawOrder[0] as Record<string, unknown> | undefined)
      : (rawOrder as Record<string, unknown> | null);
    const grossSale = roundMoney(row.gross_sale);
    const wholesaleCost = roundMoney(row.wholesale_cost);
    const commissionAmount = roundMoney(row.earning_amount);
    const status = String(row.sale_status || 'Pending');
    const orderValue = roundMoney(order?.total_amount ?? grossSale);

    if (status === 'Earned' || status === 'Paid') {
      totalEarnedCommissions = roundMoney(totalEarnedCommissions + commissionAmount);
    } else if (status === 'Pending' || status === 'Reserved') {
      totalPendingCommissions = roundMoney(totalPendingCommissions + commissionAmount);
    } else if (status === 'Reversed') {
      totalReversedCommissions = roundMoney(totalReversedCommissions + Math.abs(commissionAmount));
    }

    commissions.push({
      id,
      resellerId,
      resellerCode: reseller?.resellerCode || '',
      resellerName: reseller?.resellerName || 'Reseller',
      orderId: String(order?.order_number || row.order_id || ''),
      orderValue,
      grossSale,
      wholesaleCost,
      commissionAmount,
      status,
      earningDate: row.credited_at ? String(row.credited_at) : row.created_at ? String(row.created_at) : null,
      createdAt: row.created_at ? String(row.created_at) : null,
      orderStatus: String(order?.order_status || ''),
      paymentStatus: String(order?.payment_status || ''),
    });
  }

  return res.json({
    ok: true,
    summary: {
      collectedRevenue,
      paidOrderCount,
      outstandingPayments,
      pendingOrderCount,
      totalRefunds,
      refundCompletedCount,
      refundProcessingCount,
      pendingWithdrawals: pendingWithdrawalCount,
      pendingWithdrawalAmount,
      paidWithdrawalCount,
      totalPaidWithdrawals,
      rejectedWithdrawalCount,
      deliveryRevenue,
      totalEarnedCommissions,
      totalPendingCommissions,
      totalReversedCommissions,
    },
    pendingWithdrawalCount,
    ledger,
    refunds,
    commissions,
    payouts,
    meta: {
      truncated: {
        orders: ordersRes.truncated,
        resellers: resellersRes.truncated,
        sales: salesRes.truncated,
        walletTransactions: txnsRes.truncated,
        withdrawals: withdrawalsRes.truncated,
      },
      generatedAt: new Date().toISOString(),
    },
  });
});

adminRouter.get('/withdrawals', async (req, res) => {
  const status = String(req.query.status || 'all').trim();
  const resellerId = String(req.query.resellerId || '').trim();

  let query = req.auth!.client
    .from('reseller_withdrawal_requests')
    .select(
      'id, withdrawal_number, reseller_id, user_id, amount, status, payout_method, payout_account, note, payment_reference, admin_note, rejection_reason, processed_by, processed_at, created_at, updated_at, reseller_profiles(id, reseller_code, business_name, phone, profiles(full_name, email, phone))'
    )
    .order('created_at', { ascending: false })
    .limit(300);

  if (['Pending', 'Paid', 'Rejected'].includes(status)) {
    query = query.eq('status', status);
  }
  if (resellerId) {
    query = query.eq('reseller_id', resellerId);
  }

  const { data, error } = await query;
  if (error) {
    console.error('[TechVault Admin Withdrawals] Failed to load withdrawals:', {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      withdrawalsEnabled: !isSchemaMissingError(error),
      error: isSchemaMissingError(error)
        ? 'Withdrawal requests table missing. Apply migration 010_reseller_withdrawal_system.sql.'
        : 'Failed to load withdrawal requests.',
    });
  }

  return res.json({
    ok: true,
    withdrawalsEnabled: true,
    withdrawals: (data || []).map(mapWithdrawalRequestRow),
  });
});

adminRouter.post('/withdrawals/:id/review', async (req, res) => {
  const withdrawalId = String(req.params.id || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(withdrawalId)) {
    return res.status(400).json({ ok: false, error: 'Valid withdrawal UUID is required.' });
  }

  const parsed = withdrawalReviewSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }

  const { action, paymentReference, adminNote, rejectionReason } = parsed.data;
  const rpcName = action === 'mark_paid'
    ? 'admin_mark_withdrawal_paid_atomic'
    : 'admin_reject_withdrawal_atomic';
  const rpcArgs = action === 'mark_paid'
    ? {
        p_withdrawal_id: withdrawalId,
        p_payment_reference: paymentReference || '',
        p_admin_note: adminNote || '',
      }
    : {
        p_withdrawal_id: withdrawalId,
        p_rejection_reason: rejectionReason.trim(),
        p_admin_note: adminNote || '',
      };

  const { data, error } = await req.auth!.client.rpc(rpcName, rpcArgs);
  if (error) {
    console.error('[TechVault Admin Withdrawal Review] RPC error:', {
      withdrawalId,
      action,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: error.message || 'Failed to process withdrawal request.',
    });
  }

  const result = data || {};
  return res.json({
    ok: true,
    idempotentReplay: Boolean(result.idempotent_replay),
    withdrawal: result.request ? mapWithdrawalRequestRow(result.request) : null,
    availableBalance: Number(result.availableBalance ?? 0),
    reservedBalance: Number(result.reservedBalance ?? 0),
    withdrawnTotal: Number(result.withdrawnTotal ?? 0),
  });
});

// ---- RESELLER PRODUCT ASSIGNMENTS (public.reseller_products) ----
adminRouter.get('/resellers/:id/products', async (req, res) => {
  const resellerId = String(req.params.id || '').trim();
  if (!resellerId) return res.status(400).json({ ok: false, error: 'Reseller ID required.' });

  const client = req.auth!.client;
  const [resellerRes, productsRes, assignmentsRes] = await Promise.all([
    client.from('reseller_profiles').select('id').eq('id', resellerId).maybeSingle(),
    client
      .from('products')
      .select('id, name, sku, brand_name, category_slug, image_url, price, reseller_price, stock_quantity, is_active, product_status')
      .eq('is_active', true)
      .order('created_at', { ascending: false }),
    client
      .from('reseller_products')
      .select('id, product_id, custom_wholesale_price, is_enabled, created_at')
      .eq('reseller_id', resellerId),
  ]);

  if (resellerRes.error) {
    return res.status(isSchemaMissingError(resellerRes.error) ? 503 : 400).json({
      ok: false,
      error: resellerRes.error.message || 'Failed to verify reseller.',
    });
  }
  if (!resellerRes.data) {
    return res.status(404).json({ ok: false, error: 'Reseller profile not found.' });
  }

  const firstErr = productsRes.error || assignmentsRes.error;
  if (firstErr) {
    return res.status(isSchemaMissingError(firstErr) ? 503 : 500).json({
      ok: false,
      error: firstErr.message || 'Failed to load reseller product assignments.',
    });
  }

  const assignByProduct = new Map<string, {
    id: string;
    isEnabled: boolean;
    customWholesalePrice: number | null;
    createdAt: string | null;
  }>();
  for (const row of assignmentsRes.data || []) {
    assignByProduct.set(String(row.product_id), {
      id: String(row.id),
      isEnabled: row.is_enabled !== false,
      customWholesalePrice:
        row.custom_wholesale_price !== null && row.custom_wholesale_price !== undefined
          ? Number(row.custom_wholesale_price)
          : null,
      createdAt: row.created_at || null,
    });
  }

  const items = (productsRes.data || []).map((p) => {
    const price = Number(p.price || 0);
    const resellerPrice = Number(p.reseller_price || Math.round(price * 0.9));
    return {
      id: p.id,
      name: p.name,
      sku: p.sku || '',
      brand: p.brand_name || '',
      category: p.category_slug || '',
      image: p.image_url || '',
      price,
      resellerPrice,
      stock: Number(p.stock_quantity ?? 0),
      isActive: p.is_active !== false,
      productStatus: p.product_status || 'Active',
      assignment: assignByProduct.get(String(p.id)) || null,
    };
  });

  return res.json({ ok: true, resellerId, products: items });
});

adminRouter.put('/resellers/:id/products/:productId', async (req, res) => {
  const resellerId = String(req.params.id || '').trim();
  const productId = String(req.params.productId || '').trim();
  if (!resellerId || !productId) {
    return res.status(400).json({ ok: false, error: 'Reseller ID and Product ID are required.' });
  }

  const parsed = resellerProductAssignSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }

  const client = req.auth!.client;
  const [resellerRes, productRes] = await Promise.all([
    client.from('reseller_profiles').select('id, business_name').eq('id', resellerId).maybeSingle(),
    client.from('products').select('id, name').eq('id', productId).maybeSingle(),
  ]);

  if (!resellerRes.data) return res.status(404).json({ ok: false, error: 'Reseller profile not found.' });
  if (!productRes.data) return res.status(404).json({ ok: false, error: 'Product not found.' });

  const customPrice =
    parsed.data.customWholesalePrice === undefined || parsed.data.customWholesalePrice === null
      ? null
      : Number(parsed.data.customWholesalePrice);

  const { data, error } = await client
    .from('reseller_products')
    .upsert(
      {
        reseller_id: resellerId,
        product_id: productId,
        is_enabled: parsed.data.isEnabled !== false,
        custom_wholesale_price: customPrice,
      },
      { onConflict: 'reseller_id,product_id' }
    )
    .select('id, reseller_id, product_id, custom_wholesale_price, is_enabled, created_at')
    .single();

  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || 'Failed to save product assignment.',
    });
  }

  await logAdminAction(
    req,
    'assign_reseller_product',
    `${resellerRes.data.business_name || resellerId} → ${productRes.data.name}`,
    `Updated reseller product assignment (enabled: ${data.is_enabled}, custom_wholesale_price: ${data.custom_wholesale_price ?? 'default'})`,
    {
      resellerId,
      productId,
      isEnabled: data.is_enabled,
      customWholesalePrice: data.custom_wholesale_price,
    },
    'reseller_product',
    data.id
  );

  return res.json({
    ok: true,
    assignment: {
      id: data.id,
      resellerId: data.reseller_id,
      productId: data.product_id,
      isEnabled: data.is_enabled !== false,
      customWholesalePrice:
        data.custom_wholesale_price !== null && data.custom_wholesale_price !== undefined
          ? Number(data.custom_wholesale_price)
          : null,
      createdAt: data.created_at || null,
    },
  });
});

adminRouter.delete('/resellers/:id/products/:productId', async (req, res) => {
  const resellerId = String(req.params.id || '').trim();
  const productId = String(req.params.productId || '').trim();
  if (!resellerId || !productId) {
    return res.status(400).json({ ok: false, error: 'Reseller ID and Product ID are required.' });
  }

  const client = req.auth!.client;
  const { error } = await client
    .from('reseller_products')
    .delete()
    .eq('reseller_id', resellerId)
    .eq('product_id', productId);

  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || 'Failed to remove product assignment.',
    });
  }

  await logAdminAction(
    req,
    'unassign_reseller_product',
    `${resellerId} → ${productId}`,
    `Removed product "${productId}" assignment from reseller "${resellerId}"`,
    { resellerId, productId },
    'reseller_product',
    productId
  );

  return res.json({ ok: true });
});

adminRouter.get('/resellers/:id/wallet', async (req, res) => {
  const resellerId = String(req.params.id || '').trim();
  if (!resellerId) {
    return res.status(400).json({ ok: false, error: 'Reseller ID required.' });
  }
  const client = req.auth!.client;

  const [profileRes, salesRes, txnsRes, withdrawalsRes] = await Promise.all([
    client
      .from('reseller_profiles')
      .select(
        'id, reseller_code, business_name, available_balance, pending_earnings, total_earnings, reserved_balance, withdrawn_total, total_sales, total_orders, payout_method, payout_account, profiles(full_name, email, phone, city)'
      )
      .eq('id', resellerId)
      .maybeSingle(),
    client
      .from('reseller_sales')
      .select(
        'id, reseller_id, order_id, gross_sale, wholesale_cost, earning_amount, sale_status, credited_at, created_at, updated_at, orders(order_number, order_status, payment_status)'
      )
      .eq('reseller_id', resellerId)
      .order('created_at', { ascending: false })
      .limit(200),
    client
      .from('wallet_transactions')
      .select('id, reseller_id, reference_id, transaction_type, amount, status, description, created_at')
      .eq('reseller_id', resellerId)
      .order('created_at', { ascending: false })
      .limit(300),
    client
      .from('reseller_withdrawal_requests')
      .select(
        'id, withdrawal_number, reseller_id, user_id, amount, status, payout_method, payout_account, note, payment_reference, admin_note, rejection_reason, processed_by, processed_at, created_at, updated_at'
      )
      .eq('reseller_id', resellerId)
      .order('created_at', { ascending: false })
      .limit(200),
  ]);

  const queryErrors = [
    { query: 'reseller_profiles', error: profileRes.error },
    { query: 'reseller_sales', error: salesRes.error },
    { query: 'wallet_transactions', error: txnsRes.error },
    { query: 'reseller_withdrawal_requests', error: withdrawalsRes.error },
  ].filter((entry) => entry.error);

  if (queryErrors.length > 0) {
    const first = queryErrors[0];
    console.error('[TechVault Admin Reseller Wallet] Failed to load wallet:', {
      resellerId,
      failingQueries: queryErrors.map((e) => ({
        query: e.query,
        code: e.error?.code,
        message: e.error?.message,
        details: e.error?.details,
        hint: e.error?.hint,
      })),
    });
    return res.status(isSchemaMissingError(first.error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(first.error),
      error: isSchemaMissingError(first.error)
        ? `Migration 010 schema missing on ${first.query}. Apply 010_reseller_withdrawal_system.sql first.`
        : 'Failed to load reseller wallet.',
    });
  }

  if (!profileRes.data) {
    return res.status(404).json({ ok: false, error: 'Reseller not found.' });
  }

  const p = profileRes.data;
  const profileRow = Array.isArray(p.profiles) ? p.profiles[0] : p.profiles;
  return res.json({
    ok: true,
    schemaVersion: '010',
    wallet: {
      resellerId: p.id,
      resellerCode: p.reseller_code || '',
      businessName: p.business_name || profileRow?.full_name || '',
      email: profileRow?.email || '',
      availableBalance: Number(p.available_balance || 0),
      pendingEarnings: Number(p.pending_earnings || 0),
      totalEarnings: Number(p.total_earnings || 0),
      reservedBalance: Number(p.reserved_balance || 0),
      withdrawnTotal: Number(p.withdrawn_total || 0),
      totalSales: Number(p.total_sales || 0),
      totalOrders: Number(p.total_orders || 0),
      payoutMethod: p.payout_method || 'bKash',
      payoutAccount: p.payout_account || '',
    },
    features: {
      withdrawalsEnabled: true,
      reservedCommissionEnabled: false,
      twoStepPayoutConfirmationEnabled: false,
    },
    sales: (salesRes.data || []).map(mapResellerSaleRow),
    withdrawals: (withdrawalsRes.data || []).map(mapWithdrawalRequestRow),
    transactions: (txnsRes.data || []).map(mapWalletTransactionRow),
  });
});

adminRouter.post('/resellers/:id/wallet-adjustment', async (req, res) => {
  if (String(req.body?.transactionType || '').trim().toLowerCase() === 'payout') {
    return res.status(400).json({
      ok: false,
      error: 'Direct manual payouts are disabled. Use the reseller withdrawal request and Mark Paid workflow.',
    });
  }

  const parsed = walletAdjustmentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  const resellerId = String(req.params.id || '').trim();
  if (!resellerId) {
    return res.status(400).json({ ok: false, error: 'Reseller ID required.' });
  }

  const transactionType = parsed.data.transactionType || 'adjustment';
  const rawRef = (parsed.data.referenceId || parsed.data.idempotencyKey || '').trim();
  const referenceId = rawRef || `${transactionType.toUpperCase()}-${crypto.randomUUID()}`;
  const description = (parsed.data.description || parsed.data.reason || '').trim();

  const { data, error } = await req.auth!.client.rpc('record_reseller_wallet_adjustment_atomic', {
    p_reseller_id: resellerId,
    p_reference_id: referenceId,
    p_transaction_type: transactionType,
    p_amount: parsed.data.amount,
    p_description: description,
  });

  if (error) {
    console.error('[TechVault Admin Wallet Adjustment] RPC error:', {
      resellerId,
      transactionType,
      referenceId,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || 'Wallet adjustment failed.',
    });
  }

  return res.status(201).json({
    ok: true,
    result: data,
    referenceId,
    transactionType,
  });
});

// ---- RESELLER APPLICATIONS (Admin Review Queue + Atomic Approval RPC) ----
adminRouter.get('/reseller-applications', async (req, res) => {
  const q = sanitizeSearch(req.query.q);
  const status = String(req.query.status || 'all').trim().toLowerCase();

  let query = req.auth!.client
    .from('reseller_applications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);

  if (status && ['pending', 'approved', 'rejected'].includes(status)) {
    query = query.eq('application_status', status);
  }
  if (q) {
    query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,phone.ilike.%${q}%,business_name.ilike.%${q}%`);
  }

  const { data, error } = await query;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error)
        ? 'Reseller applications table not migrated yet. Run migration 008.'
        : 'Failed to load reseller applications.',
    });
  }

  return res.json({
    ok: true,
    applications: (data || []).map((row) => ({
      id: row.id,
      userId: row.user_id,
      fullName: row.full_name || '',
      businessName: row.business_name || '',
      email: row.email || '',
      phone: row.phone || '',
      division: row.division || '',
      city: row.city || '',
      address: row.address || '',
      status: row.application_status || 'pending',
      adminNote: row.admin_note || '',
      reviewedBy: row.reviewed_by || null,
      reviewedAt: row.reviewed_at || null,
      createdAt: row.created_at || '',
      updatedAt: row.updated_at || '',
    })),
  });
});

adminRouter.post('/reseller-applications/:id/review', async (req, res) => {
  const appId = String(req.params.id || '').trim();
  const decision = String(req.body?.decision || '').trim().toLowerCase();
  const note = String(req.body?.adminNote || '').trim().slice(0, 500);

  if (!['approved', 'rejected'].includes(decision)) {
    return res.status(400).json({ ok: false, error: 'Decision must be "approved" or "rejected".' });
  }

  const { data, error } = await req.auth!.client.rpc('review_reseller_application', {
    p_application_id: appId,
    p_decision: decision,
    p_admin_note: note,
  });

  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || 'Failed to review reseller application.',
    });
  }

  return res.json({ ok: true, result: data });
});

// ---- PROTECTED ADMIN ROLE GRANT (Existing Authorized Admin Only + Audit Log) ----
adminRouter.post('/users/:id/grant-admin', async (req, res) => {
  const targetUserId = String(req.params.id || '').trim();
  const note = String(req.body?.note || '').trim().slice(0, 300);

  if (!/^[0-9a-f-]{8,}$/i.test(targetUserId)) {
    return res.status(400).json({ ok: false, error: 'Valid user UUID required.' });
  }

  const { data, error } = await req.auth!.client.rpc('grant_admin_role', {
    p_target_user_id: targetUserId,
    p_note: note,
  });

  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || 'Failed to grant admin role.',
    });
  }

  return res.json({ ok: true, result: data });
});

// ---- PROTECTED ADMIN USER ROLE MANAGEMENT (Calls atomic SECURITY DEFINER RPC) ----
adminRouter.post('/users/:id/role', async (req, res) => {
  const targetUserId = String(req.params.id || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetUserId)) {
    return res.status(400).json({ ok: false, error: 'Valid user UUID required.' });
  }

  const parsed = changeUserRoleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }

  const { data, error } = await req.auth!.client.rpc('change_user_role_atomic', {
    p_target_user_id: targetUserId,
    p_new_role: parsed.data.role,
    p_note: parsed.data.note || '',
  });

  if (error) {
    const msg = error.message || 'Failed to update user role.';
    if (isSchemaMissingError(error) && /change_user_role_atomic/i.test(msg)) {
      return res.status(503).json({
        ok: false,
        error: 'Role management RPC is not installed yet. Apply migration 015_admin_user_role_management.sql in Supabase.',
      });
    }
    if (isPermissionDeniedError(error) || /forbidden/i.test(msg)) {
      return res.status(403).json({ ok: false, error: msg });
    }
    if (/last active administrator|pending withdrawal/i.test(msg)) {
      return res.status(409).json({ ok: false, error: msg });
    }
    return res.status(400).json({ ok: false, error: msg });
  }

  return res.json({ ok: true, result: data });
});

// ---- HERO BANNERS CRUD ----
adminRouter.get('/banners', async (req, res) => {
  const placement = String(req.query.placement || '').trim();
  let query = req.auth!.client
    .from('banners')
    .select('*')
    .order('display_order', { ascending: true });
  if (placement) query = query.eq('placement', placement);
  const { data, error } = await query;
  if (error) return res.status(500).json({ ok: false, error: 'Failed to load banners.' });
  return res.json({ ok: true, banners: data || [] });
});

adminRouter.post('/banners', async (req, res) => {
  const parsed = bannerUpsertSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const b = parsed.data;
  const id = b.id || `hero-${Date.now()}`;

  const { data, error } = await req.auth!.client
    .from('banners')
    .upsert({
      id,
      title: b.title,
      image_url: b.imageUrl,
      cta_link: b.ctaLink,
      backdrop: b.backdrop,
      theme: b.theme,
      placement: b.placement,
      is_active: b.isActive,
      display_order: b.displayOrder,
    })
    .select('*')
    .single();
  if (error) return res.status(400).json({ ok: false, error: error.message });

  await logAdminAction(
    req,
    'upsert_banner',
    data.title,
    `Saved hero banner "${data.title}" (active: ${data.is_active})`,
    { bannerId: data.id, displayOrder: data.display_order },
    'banner',
    data.id
  );

  return res.status(201).json({ ok: true, banner: data });
});

adminRouter.patch('/banners/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  const body = req.body || {};
  const patch: Record<string, unknown> = {};
  if (typeof body.title === 'string') patch.title = body.title.trim();
  if (typeof body.imageUrl === 'string') patch.image_url = body.imageUrl.trim();
  if (typeof body.ctaLink === 'string') patch.cta_link = body.ctaLink.trim();
  if (typeof body.backdrop === 'string') patch.backdrop = body.backdrop.trim();
  if (body.theme === 'light' || body.theme === 'dark') patch.theme = body.theme;
  if (body.isActive !== undefined) patch.is_active = Boolean(body.isActive);
  if (body.displayOrder !== undefined) patch.display_order = Math.max(0, Math.floor(Number(body.displayOrder)));

  const { data, error } = await req.auth!.client
    .from('banners')
    .update(patch)
    .eq('id', id)
    .select('*')
    .single();
  if (error) return res.status(400).json({ ok: false, error: error.message });

  await logAdminAction(
    req,
    'update_banner',
    data.title || id,
    `Updated banner "${data.title || id}" (${Object.keys(patch).join(', ')})`,
    { bannerId: id, changedFields: Object.keys(patch) },
    'banner',
    id
  );

  return res.json({ ok: true, banner: data });
});

adminRouter.delete('/banners/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  const { error } = await req.auth!.client.from('banners').delete().eq('id', id);
  if (error) return res.status(400).json({ ok: false, error: error.message });

  await logAdminAction(req, 'delete_banner', id, `Deleted banner ${id}`, { bannerId: id }, 'banner', id);
  return res.json({ ok: true });
});

// ---- REVIEWS, COUPONS, SETTINGS & LOGS ----
adminRouter.get('/reviews', async (req, res) => {
  const { data, error } = await req.auth!.client.from('reviews').select('*').order('created_at', { ascending: false });
  if (error) return res.status(500).json({ ok: false, error: 'Failed to load reviews.' });
  return res.json({ ok: true, reviews: data || [] });
});

adminRouter.patch('/reviews/:id', async (req, res) => {
  const status = String(req.body?.status || '').trim();
  if (!['Pending', 'Approved', 'Rejected'].includes(status)) {
    return res.status(400).json({ ok: false, error: 'Invalid review status.' });
  }
  const { data, error } = await req.auth!.client
    .from('reviews')
    .update({ review_status: status })
    .eq('id', String(req.params.id))
    .select('*')
    .single();
  if (error) return res.status(400).json({ ok: false, error: error.message });

  await logAdminAction(
    req,
    'moderate_review',
    data.product_id || data.id,
    `Set review status to "${status}"`,
    { reviewId: data.id, status },
    'review',
    data.id
  );

  return res.json({ ok: true, review: data });
});

adminRouter.post('/coupons', async (req, res) => {
  const parsed = couponSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const c = parsed.data;
  const { data, error } = await req.auth!.client
    .from('coupons')
    .upsert({
      code: c.code.toUpperCase(),
      discount_type: c.discountType,
      value: c.value,
      min_spend: c.minSpend,
      max_discount: c.maxDiscount ?? null,
      usage_limit: c.usageLimit ?? null,
      expires_at: c.expiresAt || null,
      status: c.status,
    })
    .select('*')
    .single();
  if (error) return res.status(400).json({ ok: false, error: error.message });

  await logAdminAction(
    req,
    'upsert_coupon',
    data.code,
    `Saved coupon "${data.code}" (${data.discount_type} ${data.value})`,
    { code: data.code, status: data.status },
    'coupon',
    data.code
  );

  return res.status(201).json({ ok: true, coupon: data });
});

// ---- WEBSITE CONTENT MANAGEMENT (Supabase site_settings Single Source of Truth) ----
const SITE_SETTINGS_PERMISSION_MSG =
  'Permission denied updating site_settings in Supabase. Ensure GRANT INSERT, UPDATE ON public.site_settings TO authenticated and the site_settings_admin_write RLS policy are applied.';

function handleSiteSettingsError(res: import('express').Response, error: { code?: string; message?: string }) {
  if (isPermissionDeniedError(error)) {
    return res.status(403).json({ ok: false, error: SITE_SETTINGS_PERMISSION_MSG });
  }
  if (isSchemaMissingError(error)) {
    return res.status(503).json({ ok: false, error: 'Database schema not migrated yet.' });
  }
  return res.status(400).json({ ok: false, error: error.message || 'Failed to save website content.' });
}

async function readSiteSetting(client: SupabaseClient, key: string): Promise<{ exists: boolean; value: unknown }> {
  const { data, error } = await client
    .from('site_settings')
    .select('key, value')
    .eq('key', key)
    .maybeSingle();
  if (error) throw error;
  return { exists: Boolean(data), value: data?.value ?? null };
}

async function upsertSiteSetting(client: SupabaseClient, key: string, value: unknown, isPublic = true) {
  return client
    .from('site_settings')
    .upsert({
      key,
      value,
      is_public: isPublic,
      updated_at: new Date().toISOString(),
    })
    .select('*')
    .single();
}

function normalizeOrderedList<T extends { displayOrder?: number }>(list: T[]): T[] {
  return [...list]
    .sort((a, b) => Number(a.displayOrder ?? 0) - Number(b.displayOrder ?? 0))
    .map((item, idx) => ({ ...item, displayOrder: idx }));
}

adminRouter.get('/content', async (req, res) => {
  const { data, error } = await req.auth!.client
    .from('site_settings')
    .select('key, value, updated_at')
    .in('key', ['branding', 'hero_slides', 'store_policies', 'store_faqs', 'store_profile']);
  if (error) {
    return handleSiteSettingsError(res, error);
  }

  const map: Record<string, unknown> = {};
  for (const row of data || []) {
    map[row.key] = row.value;
  }

  const brandingObj = (map.branding && typeof map.branding === 'object' && !Array.isArray(map.branding))
    ? (map.branding as Record<string, unknown>)
    : {};
  const brandingStoreName =
    typeof brandingObj.storeName === 'string' && brandingObj.storeName.trim()
      ? brandingObj.storeName.trim()
      : 'TechVault';
  const rawProfile = (map.store_profile && typeof map.store_profile === 'object' && !Array.isArray(map.store_profile))
    ? (map.store_profile as Record<string, unknown>)
    : {};
  const { storeName: _ignoredProfileStoreName, ...cleanStoreProfile } = rawProfile;

  return res.json({
    ok: true,
    branding: {
      storeName: brandingStoreName,
      logoUrl: typeof brandingObj.logoUrl === 'string' && !/^data:/i.test(brandingObj.logoUrl) ? brandingObj.logoUrl : '',
      logoAlt: brandingStoreName,
      logoProvider: typeof brandingObj.logoProvider === 'string' ? brandingObj.logoProvider : '',
      logoPublicId: typeof brandingObj.logoPublicId === 'string' ? brandingObj.logoPublicId : '',
    },
    heroSlidesConfigured: Object.prototype.hasOwnProperty.call(map, 'hero_slides'),
    heroSlides: Array.isArray(map.hero_slides)
      ? normalizeOrderedList(map.hero_slides as Array<Record<string, unknown>>)
      : [],
    policies: Array.isArray(map.store_policies)
      ? normalizeOrderedList(map.store_policies as Array<Record<string, unknown>>)
      : [],
    faqs: Array.isArray(map.store_faqs)
      ? normalizeOrderedList(map.store_faqs as Array<Record<string, unknown>>)
      : [],
    storeProfile: cleanStoreProfile,
  });
});

// Logo update & delete (old image is only deleted AFTER DB save succeeds)
adminRouter.put('/content/logo', async (req, res) => {
  const parsed = brandingSettingSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }

  let prevBranding: Record<string, unknown> = {};
  try {
    const existing = await readSiteSetting(req.auth!.client, 'branding');
    if (existing.value && typeof existing.value === 'object' && !Array.isArray(existing.value)) {
      prevBranding = existing.value as Record<string, unknown>;
    }
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const resolvedStoreName = (parsed.data.storeName || String(prevBranding.storeName || 'TechVault')).trim() || 'TechVault';
  const nextBranding = {
    storeName: resolvedStoreName,
    logoUrl: parsed.data.logoUrl,
    logoAlt: resolvedStoreName,
    logoProvider: parsed.data.logoUrl ? parsed.data.logoProvider : '',
    logoPublicId: parsed.data.logoUrl ? parsed.data.logoPublicId : '',
  };

  const { data, error } = await upsertSiteSetting(req.auth!.client, 'branding', nextBranding, true);
  if (error) return handleSiteSettingsError(res, error);

  // Best-effort cleanup of replaced logo ONLY after DB write succeeded
  const oldProvider = String(prevBranding.logoProvider || '');
  const oldPublicId = String(prevBranding.logoPublicId || '');
  if (oldPublicId && oldPublicId !== nextBranding.logoPublicId) {
    await deleteStoredImage(req.auth!.client, oldProvider, oldPublicId);
  }

  await logAdminAction(
    req,
    'update_logo',
    'branding',
    nextBranding.logoUrl ? 'Updated website logo' : 'Cleared website logo',
    { logoProvider: nextBranding.logoProvider, hasLogo: Boolean(nextBranding.logoUrl) },
    'setting',
    'branding'
  );

  return res.json({ ok: true, branding: data.value });
});

adminRouter.delete('/content/logo', async (req, res) => {
  let prevBranding: Record<string, unknown> = {};
  try {
    const existing = await readSiteSetting(req.auth!.client, 'branding');
    if (existing.value && typeof existing.value === 'object' && !Array.isArray(existing.value)) {
      prevBranding = existing.value as Record<string, unknown>;
    }
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const resolvedStoreName = String(prevBranding.storeName || 'TechVault').trim() || 'TechVault';
  const nextBranding = {
    storeName: resolvedStoreName,
    logoUrl: '',
    logoAlt: resolvedStoreName,
    logoProvider: '',
    logoPublicId: '',
  };

  const { data, error } = await upsertSiteSetting(req.auth!.client, 'branding', nextBranding, true);
  if (error) return handleSiteSettingsError(res, error);

  const oldProvider = String(prevBranding.logoProvider || '');
  const oldPublicId = String(prevBranding.logoPublicId || '');
  if (oldPublicId) {
    await deleteStoredImage(req.auth!.client, oldProvider, oldPublicId);
  }

  await logAdminAction(req, 'delete_logo', 'branding', 'Removed website logo', {}, 'setting', 'branding');
  return res.json({ ok: true, branding: data.value });
});

// Hero slides full CRUD
adminRouter.post('/content/hero-slides', async (req, res) => {
  const parsed = heroSlideCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }

  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'hero_slides');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const id = parsed.data.id || `hero-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  if (current.some((s) => s.id === id)) {
    return res.status(409).json({ ok: false, error: 'A slide with this id already exists.' });
  }

  const newSlide = {
    ...parsed.data,
    id,
    displayOrder: current.length,
  };
  const nextList = normalizeOrderedList([...current, newSlide]);

  const { error } = await upsertSiteSetting(req.auth!.client, 'hero_slides', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(
    req,
    'create_hero_slide',
    newSlide.title,
    `Created hero slide "${newSlide.title}"`,
    { slideId: newSlide.id, isActive: newSlide.isActive },
    'setting',
    'hero_slides'
  );

  return res.status(201).json({ ok: true, slide: nextList.find((s) => s.id === id), heroSlides: nextList });
});

adminRouter.put('/content/hero-slides/reorder', async (req, res) => {
  const parsed = contentReorderSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }

  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'hero_slides');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const byId = new Map(current.map((s) => [String(s.id), s]));
  const ordered: Array<Record<string, unknown>> = [];
  const used = new Set<string>();
  for (const id of parsed.data.orderedIds) {
    const item = byId.get(id);
    if (item && !used.has(id)) {
      ordered.push(item);
      used.add(id);
    }
  }
  for (const item of current) {
    const id = String(item.id);
    if (!used.has(id)) ordered.push(item);
  }
  const nextList = ordered.map((s, idx) => ({ ...s, displayOrder: idx }));

  const { error } = await upsertSiteSetting(req.auth!.client, 'hero_slides', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(req, 'reorder_hero_slides', 'hero_slides', `Reordered ${nextList.length} hero slides`, { count: nextList.length }, 'setting', 'hero_slides');
  return res.json({ ok: true, heroSlides: nextList });
});

adminRouter.patch('/content/hero-slides/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  const parsed = heroSlidePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }

  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'hero_slides');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const idx = current.findIndex((s) => String(s.id) === id);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'Hero slide not found.' });

  const oldSlide = current[idx];
  const updatedSlide = { ...oldSlide, ...parsed.data, id };
  const nextRaw = current.map((s, i) => (i === idx ? updatedSlide : s));
  const nextList = normalizeOrderedList(nextRaw);

  const { error } = await upsertSiteSetting(req.auth!.client, 'hero_slides', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  // Clean up replaced image ONLY after DB save succeeded and no other slide still references it
  const oldPublicId = String(oldSlide.publicId || '');
  const oldProvider = String(oldSlide.provider || '');
  const stillUsed = nextList.some((s) => String(s.publicId || '') === oldPublicId);
  if (oldPublicId && !stillUsed) {
    await deleteStoredImage(req.auth!.client, oldProvider, oldPublicId);
  }

  await logAdminAction(
    req,
    'update_hero_slide',
    String(updatedSlide.title || id),
    `Updated hero slide "${updatedSlide.title || id}"`,
    { slideId: id, changedFields: Object.keys(parsed.data) },
    'setting',
    'hero_slides'
  );

  return res.json({ ok: true, slide: nextList.find((s) => s.id === id), heroSlides: nextList });
});

adminRouter.delete('/content/hero-slides/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'hero_slides');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const target = current.find((s) => String(s.id) === id);
  if (!target) return res.status(404).json({ ok: false, error: 'Hero slide not found.' });

  const nextList: Array<Record<string, unknown>> = current
    .filter((s) => String(s.id) !== id)
    .map((s, idx) => ({ ...s, displayOrder: idx }));

  const { error } = await upsertSiteSetting(req.auth!.client, 'hero_slides', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  const oldPublicId = String(target.publicId || '');
  const oldProvider = String(target.provider || '');
  if (oldPublicId && !nextList.some((s) => String(s.publicId || '') === oldPublicId)) {
    await deleteStoredImage(req.auth!.client, oldProvider, oldPublicId);
  }

  await logAdminAction(req, 'delete_hero_slide', String(target.title || id), `Deleted hero slide "${target.title || id}"`, { slideId: id }, 'setting', 'hero_slides');
  return res.json({ ok: true, heroSlides: nextList });
});

// Store Policies full CRUD
adminRouter.post('/content/policies', async (req, res) => {
  const parsed = storePolicyCreateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'store_policies');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const id = parsed.data.id || `policy-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  if (current.some((p) => p.id === id)) {
    return res.status(409).json({ ok: false, error: 'A policy with this id already exists.' });
  }

  const newPolicy = { ...parsed.data, id, displayOrder: current.length };
  const nextList = normalizeOrderedList([...current, newPolicy]);

  const { error } = await upsertSiteSetting(req.auth!.client, 'store_policies', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(req, 'create_policy', newPolicy.title, `Created store policy "${newPolicy.title}"`, { policyId: id }, 'setting', 'store_policies');
  return res.status(201).json({ ok: true, policy: nextList.find((p) => p.id === id), policies: nextList });
});

adminRouter.put('/content/policies/reorder', async (req, res) => {
  const parsed = contentReorderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'store_policies');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const byId = new Map(current.map((p) => [String(p.id), p]));
  const ordered: Array<Record<string, unknown>> = [];
  const used = new Set<string>();
  for (const id of parsed.data.orderedIds) {
    const item = byId.get(id);
    if (item && !used.has(id)) {
      ordered.push(item);
      used.add(id);
    }
  }
  for (const item of current) {
    const id = String(item.id);
    if (!used.has(id)) ordered.push(item);
  }
  const nextList = ordered.map((p, idx) => ({ ...p, displayOrder: idx }));

  const { error } = await upsertSiteSetting(req.auth!.client, 'store_policies', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(req, 'reorder_policies', 'store_policies', `Reordered ${nextList.length} store policies`, { count: nextList.length }, 'setting', 'store_policies');
  return res.json({ ok: true, policies: nextList });
});

adminRouter.patch('/content/policies/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  const parsed = storePolicyPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'store_policies');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const idx = current.findIndex((p) => String(p.id) === id);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'Policy not found.' });

  const updated = { ...current[idx], ...parsed.data, id };
  const nextList = normalizeOrderedList(current.map((p, i) => (i === idx ? updated : p)));

  const { error } = await upsertSiteSetting(req.auth!.client, 'store_policies', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(req, 'update_policy', String(updated.title || id), `Updated store policy "${updated.title || id}"`, { policyId: id }, 'setting', 'store_policies');
  return res.json({ ok: true, policy: nextList.find((p) => p.id === id), policies: nextList });
});

adminRouter.delete('/content/policies/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'store_policies');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const target = current.find((p) => String(p.id) === id);
  if (!target) return res.status(404).json({ ok: false, error: 'Policy not found.' });

  const nextList = current
    .filter((p) => String(p.id) !== id)
    .map((p, idx) => ({ ...p, displayOrder: idx }));

  const { error } = await upsertSiteSetting(req.auth!.client, 'store_policies', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(req, 'delete_policy', String(target.title || id), `Deleted store policy "${target.title || id}"`, { policyId: id }, 'setting', 'store_policies');
  return res.json({ ok: true, policies: nextList });
});

// FAQs full CRUD
adminRouter.post('/content/faqs', async (req, res) => {
  const parsed = storeFaqCreateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'store_faqs');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const id = parsed.data.id || `faq-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  if (current.some((f) => f.id === id)) {
    return res.status(409).json({ ok: false, error: 'An FAQ with this id already exists.' });
  }

  const newFaq = { ...parsed.data, id, displayOrder: current.length };
  const nextList = normalizeOrderedList([...current, newFaq]);

  const { error } = await upsertSiteSetting(req.auth!.client, 'store_faqs', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(req, 'create_faq', newFaq.question.slice(0, 80), `Created FAQ "${newFaq.question.slice(0, 80)}"`, { faqId: id }, 'setting', 'store_faqs');
  return res.status(201).json({ ok: true, faq: nextList.find((f) => f.id === id), faqs: nextList });
});

adminRouter.put('/content/faqs/reorder', async (req, res) => {
  const parsed = contentReorderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'store_faqs');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const byId = new Map(current.map((f) => [String(f.id), f]));
  const ordered: Array<Record<string, unknown>> = [];
  const used = new Set<string>();
  for (const id of parsed.data.orderedIds) {
    const item = byId.get(id);
    if (item && !used.has(id)) {
      ordered.push(item);
      used.add(id);
    }
  }
  for (const item of current) {
    const id = String(item.id);
    if (!used.has(id)) ordered.push(item);
  }
  const nextList = ordered.map((f, idx) => ({ ...f, displayOrder: idx }));

  const { error } = await upsertSiteSetting(req.auth!.client, 'store_faqs', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(req, 'reorder_faqs', 'store_faqs', `Reordered ${nextList.length} FAQs`, { count: nextList.length }, 'setting', 'store_faqs');
  return res.json({ ok: true, faqs: nextList });
});

adminRouter.patch('/content/faqs/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  const parsed = storeFaqPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });

  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'store_faqs');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const idx = current.findIndex((f) => String(f.id) === id);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'FAQ not found.' });

  const updated = { ...current[idx], ...parsed.data, id };
  const nextList = normalizeOrderedList(current.map((f, i) => (i === idx ? updated : f)));

  const { error } = await upsertSiteSetting(req.auth!.client, 'store_faqs', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(req, 'update_faq', String(updated.question || id).slice(0, 80), `Updated FAQ "${String(updated.question || id).slice(0, 80)}"`, { faqId: id }, 'setting', 'store_faqs');
  return res.json({ ok: true, faq: nextList.find((f) => f.id === id), faqs: nextList });
});

adminRouter.delete('/content/faqs/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  let current: Array<Record<string, unknown>> = [];
  try {
    const existing = await readSiteSetting(req.auth!.client, 'store_faqs');
    if (Array.isArray(existing.value)) current = existing.value as Array<Record<string, unknown>>;
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }

  const target = current.find((f) => String(f.id) === id);
  if (!target) return res.status(404).json({ ok: false, error: 'FAQ not found.' });

  const nextList = current
    .filter((f) => String(f.id) !== id)
    .map((f, idx) => ({ ...f, displayOrder: idx }));

  const { error } = await upsertSiteSetting(req.auth!.client, 'store_faqs', nextList, true);
  if (error) return handleSiteSettingsError(res, error);

  await logAdminAction(req, 'delete_faq', String(target.question || id).slice(0, 80), `Deleted FAQ "${String(target.question || id).slice(0, 80)}"`, { faqId: id }, 'setting', 'store_faqs');
  return res.json({ ok: true, faqs: nextList });
});

const DEFAULT_NOTIFICATIONS_CONFIG = {
  orderPlacedEmail: true,
  lowStockAlert: true,
  resellerApplicationAlert: true,
  dailyDigest: false,
};

adminRouter.get('/settings/notifications_config', async (req, res) => {
  try {
    const existing = await readSiteSetting(req.auth!.client, 'notifications_config');
    const raw = (existing.value && typeof existing.value === 'object' && !Array.isArray(existing.value))
      ? (existing.value as Record<string, unknown>)
      : {};
    return res.json({
      ok: true,
      configured: existing.exists,
      notificationsConfig: {
        orderPlacedEmail: raw.orderPlacedEmail !== undefined ? Boolean(raw.orderPlacedEmail) : DEFAULT_NOTIFICATIONS_CONFIG.orderPlacedEmail,
        lowStockAlert: raw.lowStockAlert !== undefined ? Boolean(raw.lowStockAlert) : DEFAULT_NOTIFICATIONS_CONFIG.lowStockAlert,
        resellerApplicationAlert: raw.resellerApplicationAlert !== undefined ? Boolean(raw.resellerApplicationAlert) : DEFAULT_NOTIFICATIONS_CONFIG.resellerApplicationAlert,
        dailyDigest: raw.dailyDigest !== undefined ? Boolean(raw.dailyDigest) : DEFAULT_NOTIFICATIONS_CONFIG.dailyDigest,
      },
    });
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }
});

adminRouter.get('/settings/store_profile', async (req, res) => {
  try {
    const existing = await readSiteSetting(req.auth!.client, 'store_profile');
    const raw = (existing.value && typeof existing.value === 'object' && !Array.isArray(existing.value))
      ? (existing.value as Record<string, unknown>)
      : {};
    const { storeName: _ignoredStoreName, ...cleanProfile } = raw;
    return res.json({ ok: true, storeProfile: cleanProfile });
  } catch (err) {
    return handleSiteSettingsError(res, err as { code?: string; message?: string });
  }
});

adminRouter.put('/settings/:key', async (req, res) => {
  const key = String(req.params.key || '').trim();
  if (!key || !/^[a-z0-9_]{2,60}$/i.test(key)) {
    return res.status(400).json({ ok: false, error: 'Invalid setting key.' });
  }
  let settingValue: unknown = req.body?.value ?? {};
  let isPublic = Boolean(req.body?.isPublic ?? true);
  let removedMedia: Array<{ provider: string; publicId: string }> = [];

  if (key === 'homepage_sections') {
    const parsedSections = homepageSectionsSettingSchema.safeParse(req.body?.value);
    if (!parsedSections.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedSections.error) });
    }
    const seenIds = new Set<string>();
    const deduped = parsedSections.data.filter((sec) => {
      if (seenIds.has(sec.id)) return false;
      seenIds.add(sec.id);
      return true;
    });
    settingValue = deduped.sort((a, b) => a.displayOrder - b.displayOrder);
    isPublic = true;
  } else if (key === 'branding') {
    const parsedBranding = brandingSettingSchema.safeParse(req.body?.value);
    if (!parsedBranding.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedBranding.error) });
    }
    try {
      const existing = await readSiteSetting(req.auth!.client, 'branding');
      if (existing.value && typeof existing.value === 'object' && !Array.isArray(existing.value)) {
        const prev = existing.value as Record<string, unknown>;
        const oldPublicId = String(prev.logoPublicId || '');
        if (oldPublicId && oldPublicId !== parsedBranding.data.logoPublicId) {
          removedMedia.push({ provider: String(prev.logoProvider || ''), publicId: oldPublicId });
        }
      }
    } catch (err) {
      return handleSiteSettingsError(res, err as { code?: string; message?: string });
    }
    const normalizedStoreName = parsedBranding.data.storeName.trim() || 'TechVault';
    settingValue = {
      ...parsedBranding.data,
      storeName: normalizedStoreName,
      logoAlt: normalizedStoreName,
      logoProvider: parsedBranding.data.logoUrl ? parsedBranding.data.logoProvider : '',
      logoPublicId: parsedBranding.data.logoUrl ? parsedBranding.data.logoPublicId : '',
    };
    isPublic = true;
  } else if (key === 'hero_slides') {
    const parsedSlides = heroSlidesSettingSchema.safeParse(req.body?.value);
    if (!parsedSlides.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedSlides.error) });
    }
    const nextSlides = normalizeOrderedList(parsedSlides.data);
    try {
      const existing = await readSiteSetting(req.auth!.client, 'hero_slides');
      if (Array.isArray(existing.value)) {
        const keptIds = new Set(nextSlides.map((s) => s.publicId).filter(Boolean));
        for (const old of existing.value as Array<Record<string, unknown>>) {
          const oldId = String(old.publicId || '');
          if (oldId && !keptIds.has(oldId)) {
            removedMedia.push({ provider: String(old.provider || ''), publicId: oldId });
          }
        }
      }
    } catch (err) {
      return handleSiteSettingsError(res, err as { code?: string; message?: string });
    }
    settingValue = nextSlides;
    isPublic = true;
  } else if (key === 'store_policies') {
    const parsedPolicies = storePoliciesSettingSchema.safeParse(req.body?.value);
    if (!parsedPolicies.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedPolicies.error) });
    }
    settingValue = normalizeOrderedList(parsedPolicies.data);
    isPublic = true;
  } else if (key === 'store_faqs') {
    const parsedFaqs = storeFaqsSettingSchema.safeParse(req.body?.value);
    if (!parsedFaqs.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedFaqs.error) });
    }
    settingValue = normalizeOrderedList(parsedFaqs.data);
    isPublic = true;
  } else if (key === 'store_profile') {
    const parsedProfile = storeProfileSettingSchema.safeParse(req.body?.value);
    if (!parsedProfile.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedProfile.error) });
    }
    let existingProfile: Record<string, unknown> = {};
    try {
      const existing = await readSiteSetting(req.auth!.client, 'store_profile');
      if (existing.value && typeof existing.value === 'object' && !Array.isArray(existing.value)) {
        existingProfile = existing.value as Record<string, unknown>;
      }
    } catch (err) {
      return handleSiteSettingsError(res, err as { code?: string; message?: string });
    }
    const { storeName: _ignoredExistingStoreName, ...cleanExisting } = existingProfile;
    settingValue = { ...cleanExisting, ...parsedProfile.data };
    isPublic = true;
  } else if (key === 'notifications_config') {
    const parsedNotif = notificationsConfigSettingSchema.safeParse(req.body?.value);
    if (!parsedNotif.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedNotif.error) });
    }
    settingValue = parsedNotif.data;
    // Always private: only authenticated active Admins can read/write notification preferences
    isPublic = false;
  }

  const { data, error } = await upsertSiteSetting(req.auth!.client, key, settingValue, isPublic);
  if (error) return handleSiteSettingsError(res, error);

  // Only delete replaced/removed stored images AFTER DB save succeeded
  for (const media of removedMedia) {
    await deleteStoredImage(req.auth!.client, media.provider, media.publicId);
  }

  await logAdminAction(
    req,
    'update_site_setting',
    key,
    `Updated site setting "${key}"`,
    { key, isPublic: data.is_public },
    'setting',
    key
  );

  return res.json({ ok: true, setting: data });
});

adminRouter.get('/logs', async (req, res) => {
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 200), 500);
  const { data, error } = await req.auth!.client
    .from('activity_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return res.status(500).json({ ok: false, error: 'Failed to load logs.' });
  return res.json({ ok: true, logs: data || [] });
});
