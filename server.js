// server.ts
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

// server/env.ts
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
var serverEnv = {
  port: Number(process.env.PORT) || 3e3,
  nodeEnv: process.env.NODE_ENV || "development",
  isProd: process.env.NODE_ENV === "production",
  supabaseUrl: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || "",
  supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "",
  // Server-only optional secret key for privileged bootstrap/maintenance scripts
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY || "",
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET || "",
  appUrl: process.env.APP_URL || ""
};
function hasSupabaseConfig() {
  return Boolean(serverEnv.supabaseUrl && serverEnv.supabasePublishableKey);
}
function hasCloudinaryConfig() {
  return Boolean(
    serverEnv.cloudinaryCloudName && serverEnv.cloudinaryApiKey && serverEnv.cloudinaryApiSecret
  );
}

// server/routes/public.ts
import { Router } from "express";

// server/supabase.ts
import { createClient } from "@supabase/supabase-js";
function createAnonClient() {
  if (!hasSupabaseConfig()) return null;
  return createClient(serverEnv.supabaseUrl, serverEnv.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}
function createUserClient(accessToken) {
  if (!hasSupabaseConfig() || !accessToken) return null;
  return createClient(serverEnv.supabaseUrl, serverEnv.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    }
  });
}
function isSchemaMissingError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return code === "42P01" || code === "42703" || code === "PGRST204" || code === "PGRST205" || msg.includes("could not find the table") || msg.includes("schema cache") || msg.includes("does not exist");
}
function isPermissionDeniedError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return code === "42501" || msg.includes("permission denied");
}

// server/mappers.ts
function mapCategoryRow(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description || "",
    icon: row.icon || "Package",
    tint: row.tint || "bg-blue-50/80 text-[#0b63ce] border-blue-100",
    image: row.image_url || "",
    bannerImage: row.banner_image_url || "",
    bannerTitle: row.banner_title || row.name,
    bannerSubtitle: row.banner_subtitle || "",
    subcategories: Array.isArray(row.subcategories) ? row.subcategories : [],
    brands: Array.isArray(row.brands) ? row.brands : [],
    highlights: Array.isArray(row.highlights) ? row.highlights : [],
    isActive: row.is_active !== false,
    displayOrder: Number(row.display_order ?? 0)
  };
}
function mapBrandRow(row) {
  return {
    id: row.id,
    name: row.name,
    tagline: row.tagline || "",
    origin: row.origin || "Global",
    logoUrl: row.logo_url || "",
    isActive: row.is_active !== false,
    displayOrder: Number(row.display_order ?? 0)
  };
}
function mapProductRow(row, options = {}) {
  const includeResellerPrice = options.includeResellerPrice === true;
  const price = Number(row.price || 0);
  const originalPrice = Number(row.original_price || price);
  const resellerPrice = Number(row.reseller_price || Math.round(price * 0.9));
  const discount = row.discount_percent !== void 0 ? Number(row.discount_percent) : originalPrice > price ? Math.round((originalPrice - price) / originalPrice * 100) : 0;
  const rawImages = Array.isArray(row.product_images) ? [...row.product_images].sort((a, b) => {
    const primaryDiff = Number(Boolean(b?.is_primary)) - Number(Boolean(a?.is_primary));
    if (primaryDiff !== 0) return primaryDiff;
    return Number(a?.display_order ?? 0) - Number(b?.display_order ?? 0);
  }) : [];
  const gallery = rawImages.filter((img) => img && typeof img.image_url === "string" && img.image_url.trim() !== "").map((img, idx) => ({
    id: img.id || `img-${idx}`,
    type: "photo",
    src: img.image_url,
    url: img.image_url,
    label: img.alt_text || (idx === 0 ? "Main View" : `View ${idx + 1}`),
    altText: img.alt_text || row.name || "Product image",
    isPrimary: Boolean(img.is_primary ?? idx === 0),
    displayOrder: Number(img.display_order ?? idx),
    provider: img.provider || "supabase",
    publicId: img.public_id || ""
  }));
  const primaryImage = row.image_url || gallery.find((g) => g.isPrimary)?.src || gallery[0]?.src || "";
  const mapped = {
    id: row.id,
    slug: row.slug,
    sku: row.sku,
    name: row.name,
    brand: row.brand_name || row.brand || "",
    category: row.category_slug || row.category || "",
    subcategory: row.subcategory || "",
    description: row.description || "",
    price,
    originalPrice,
    discount,
    stock: Number(row.stock_quantity ?? row.stock ?? 0),
    rating: Number(row.rating ?? 4.8),
    reviewCount: Number(row.review_count ?? 0),
    badge: row.badge || "",
    visualType: row.visual_type || "phone",
    image: primaryImage,
    ...gallery.length > 0 ? { gallery } : {},
    colors: Array.isArray(row.colors) ? row.colors : ["Black"],
    storage: Array.isArray(row.storage_options) ? row.storage_options : ["Standard"],
    specifications: row.specifications && typeof row.specifications === "object" ? row.specifications : {},
    featured: Boolean(row.is_featured),
    trending: Boolean(row.is_trending),
    newArrival: Boolean(row.is_new_arrival),
    bestSelling: Boolean(row.is_best_selling),
    flashSale: Boolean(row.is_flash_sale),
    onlineExclusive: Boolean(row.online_exclusive),
    preOrder: Boolean(row.is_preorder),
    isActive: row.is_active !== false,
    productStatus: row.product_status || "Active",
    updatedAt: row.updated_at || row.created_at || null
  };
  if (includeResellerPrice) {
    mapped.resellerPrice = resellerPrice;
  }
  return mapped;
}
function mapOrderRow(row, options = {}) {
  const isResellerOrder = (row.order_type || "customer") === "reseller";
  const showResellerFinancials = options.includeResellerFinancials === true && isResellerOrder;
  const items = Array.isArray(row.order_items) ? row.order_items.map((item) => {
    const mappedItem = {
      id: item.id,
      productId: item.product_id,
      variantId: item.variant_id || null,
      name: item.product_name_snapshot,
      sku: item.product_sku_snapshot,
      variant: item.variant_snapshot || "Standard",
      quantity: Number(item.quantity || 1),
      returnedQuantity: Number(item.returned_quantity || 0),
      unitPrice: Number(item.unit_price_snapshot || 0),
      lineTotal: Number(item.line_total || 0)
    };
    if (showResellerFinancials) {
      mappedItem.resellerPrice = Number(item.reseller_price_snapshot || 0);
    }
    return mappedItem;
  }) : [];
  const trackingHistory = Array.isArray(row.order_tracking_events) ? [...row.order_tracking_events].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()).map((ev) => ({
    id: ev.id,
    status: ev.status,
    timestamp: ev.created_at ? new Date(ev.created_at).toISOString().replace("T", " ").slice(0, 16) : "",
    actor: ev.actor || "System",
    note: ev.note || ""
  })) : [];
  const mapped = {
    id: row.order_number || row.id,
    dbId: row.id,
    type: row.order_type || "customer",
    customerId: row.user_id,
    resellerId: row.reseller_id,
    customerName: row.customer_name,
    email: row.customer_email || "",
    phone: row.customer_phone,
    address: row.shipping_address,
    date: row.created_at ? String(row.created_at).slice(0, 10) : (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
    deliveryMethod: row.delivery_method || "Express Dhaka Courier",
    courierProvider: row.courier_provider || "Pathao Courier",
    trackingNumber: row.tracking_number,
    estimatedDelivery: row.estimated_delivery || "",
    paymentMethod: row.payment_method || "Cash on Delivery",
    paymentStatus: row.payment_status || "Pending",
    status: row.order_status || "Order Placed",
    shipmentStatus: row.order_status || "Order Placed",
    refundStatus: row.refund_status || "None",
    refundAmount: Number(row.refund_amount || 0),
    subtotal: Number(row.subtotal || 0),
    discount: Number(row.discount_amount || 0),
    deliveryFee: Number(row.delivery_fee || 0),
    total: Number(row.total_amount || 0),
    internalNotes: Array.isArray(row.internal_notes) ? row.internal_notes : [],
    inventoryRestoredAt: row.inventory_restored_at || null,
    items,
    trackingHistory
  };
  if (showResellerFinancials) {
    mapped.resellerCostTotal = Number(row.reseller_cost_total || 0);
    mapped.sellingPriceTotal = Number(row.subtotal || 0);
    mapped.estimatedProfit = Number(row.reseller_profit_total || 0);
  }
  return mapped;
}
function mapWalletTransactionRow(row) {
  return {
    id: row.id,
    resellerId: row.reseller_id,
    referenceId: row.reference_id || "",
    type: row.transaction_type || "",
    amount: Number(row.amount || 0),
    status: row.status || "",
    description: row.description || "",
    createdAt: row.created_at || null
  };
}
function mapWithdrawalRequestRow(row) {
  const reseller = Array.isArray(row.reseller_profiles) ? row.reseller_profiles[0] : row.reseller_profiles || null;
  const profile = reseller ? Array.isArray(reseller.profiles) ? reseller.profiles[0] : reseller.profiles || null : null;
  return {
    id: row.id,
    withdrawalNumber: row.withdrawal_number || row.id,
    resellerId: row.reseller_id,
    userId: row.user_id,
    resellerName: profile?.full_name || reseller?.business_name || "",
    businessName: reseller?.business_name || profile?.full_name || "",
    resellerCode: reseller?.reseller_code || "",
    resellerEmail: profile?.email || "",
    resellerPhone: reseller?.phone || profile?.phone || "",
    amount: Number(row.amount || 0),
    status: row.status || "Pending",
    payoutMethod: row.payout_method || "bKash",
    payoutAccount: row.payout_account || "",
    note: row.note || "",
    paymentReference: row.payment_reference || "",
    adminNote: row.admin_note || "",
    rejectionReason: row.rejection_reason || "",
    processedBy: row.processed_by || null,
    processedAt: row.processed_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || row.created_at || null
  };
}
function mapResellerSaleRow(row) {
  const order = row.orders || null;
  const earningAmount = Number(row.earning_amount || 0);
  return {
    id: row.id,
    resellerId: row.reseller_id,
    orderId: row.order_id,
    orderNumber: order?.order_number || row.order_id,
    orderStatus: order?.order_status || "",
    paymentStatus: order?.payment_status || "",
    grossSale: Number(row.gross_sale || 0),
    wholesaleCost: Number(row.wholesale_cost || 0),
    earningAmount,
    saleStatus: row.sale_status || "Pending",
    creditedAt: row.credited_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || row.created_at || null
  };
}
function mapInventoryTransactionRow(row) {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.products?.name || row.product_id,
    productSku: row.products?.sku || "",
    variantId: row.variant_id || null,
    variantSku: row.product_variants?.sku || "",
    variantLabel: [row.product_variants?.color, row.product_variants?.storage].filter(Boolean).join(" / ") || "",
    orderId: row.order_id || null,
    transactionType: row.transaction_type || "manual_adjustment",
    previousStock: Number(row.previous_stock ?? 0),
    newStock: Number(row.new_stock ?? 0),
    adjustmentQuantity: Number(row.adjustment_quantity ?? 0),
    reason: row.reason || "",
    actorId: row.actor_id || null,
    actorName: row.actor_name || "System",
    createdAt: row.created_at || null
  };
}

// server/routes/public.ts
var publicRouter = Router();
function sanitizePublicSettings(settingsMap) {
  const out = { ...settingsMap };
  if (out.branding && typeof out.branding === "object" && !Array.isArray(out.branding)) {
    const b = out.branding;
    const logoUrl = typeof b.logoUrl === "string" && !/^data:/i.test(b.logoUrl) ? b.logoUrl : "";
    const storeName = typeof b.storeName === "string" && b.storeName.trim() ? b.storeName.trim() : "TechVault";
    out.branding = {
      storeName,
      logoUrl,
      logoAlt: storeName
    };
  }
  if (out.store_profile && typeof out.store_profile === "object" && !Array.isArray(out.store_profile)) {
    const { storeName: _ignoredStoreName, ...profileWithoutStoreName } = out.store_profile;
    out.store_profile = profileWithoutStoreName;
  }
  if (Array.isArray(out.hero_slides)) {
    out.hero_slides = out.hero_slides.filter((s) => s && typeof s === "object" && s.isActive !== false && typeof s.image === "string" && s.image && !/^data:/i.test(s.image)).sort((a, b) => Number(a.displayOrder ?? 0) - Number(b.displayOrder ?? 0)).map((s) => ({
      id: s.id,
      title: s.title || "",
      subtitle: s.subtitle || "",
      description: s.description || "",
      ctaLabel: s.ctaLabel || "",
      ctaLink: typeof s.ctaLink === "string" ? s.ctaLink : "/shop",
      image: s.image,
      backdrop: s.backdrop || "bg-slate-900",
      theme: s.theme === "light" ? "light" : "dark",
      isActive: true,
      displayOrder: Number(s.displayOrder ?? 0)
    }));
  }
  if (Array.isArray(out.store_policies)) {
    out.store_policies = out.store_policies.filter((p) => p && typeof p === "object" && p.isActive !== false && typeof p.title === "string").sort((a, b) => Number(a.displayOrder ?? 0) - Number(b.displayOrder ?? 0)).map((p) => ({
      id: p.id,
      title: p.title,
      content: p.content || "",
      isActive: true,
      displayOrder: Number(p.displayOrder ?? 0)
    }));
  }
  if (Array.isArray(out.store_faqs)) {
    out.store_faqs = out.store_faqs.filter((f) => f && typeof f === "object" && f.isActive !== false && typeof f.question === "string").sort((a, b) => Number(a.displayOrder ?? 0) - Number(b.displayOrder ?? 0)).map((f) => ({
      id: f.id,
      question: f.question,
      answer: f.answer || "",
      isActive: true,
      displayOrder: Number(f.displayOrder ?? 0)
    }));
  }
  return out;
}
publicRouter.get("/health", async (_req, res) => {
  if (!hasSupabaseConfig()) {
    return res.json({
      ok: true,
      mode: "demo-fallback",
      supabaseConfigured: false,
      schemaReady: false
    });
  }
  const supabase = createAnonClient();
  if (!supabase) {
    return res.json({
      ok: true,
      mode: "demo-fallback",
      supabaseConfigured: false,
      schemaReady: false
    });
  }
  const { error } = await supabase.from("categories").select("id").limit(1);
  if (error) {
    const schemaMissing = isSchemaMissingError(error);
    return res.json({
      ok: true,
      mode: schemaMissing ? "migration-required" : "degraded",
      supabaseConfigured: true,
      schemaReady: false,
      message: schemaMissing ? "Connected to Supabase. Run SQL migrations in supabase/migrations/ to activate live PostgreSQL tables." : "Supabase responded with an error while checking schema readiness."
    });
  }
  return res.json({
    ok: true,
    mode: "supabase-live",
    supabaseConfigured: true,
    schemaReady: true
  });
});
publicRouter.get("/catalog", async (_req, res) => {
  const supabase = createAnonClient();
  if (!supabase) {
    return res.status(503).json({ ok: false, schemaReady: false, error: "Supabase not configured." });
  }
  const [catRes, brandRes, prodResWithImages, bannerRes, settingsRes] = await Promise.all([
    supabase.from("categories").select("*").eq("is_active", true).order("display_order", { ascending: true }),
    supabase.from("brands").select("*").eq("is_active", true).order("display_order", { ascending: true }),
    supabase.from("products").select("*, product_images(*)").eq("is_active", true).eq("product_status", "Active"),
    supabase.from("banners").select("*").eq("is_active", true).order("display_order", { ascending: true }),
    supabase.from("site_settings").select("key, value").eq("is_public", true)
  ]);
  let prodRes = prodResWithImages;
  if (prodRes.error && (prodRes.error.code === "42501" || isSchemaMissingError(prodRes.error))) {
    prodRes = await supabase.from("products").select("*").eq("is_active", true).eq("product_status", "Active");
  }
  const firstErr = catRes.error || brandRes.error || prodRes.error;
  if (firstErr) {
    if (isSchemaMissingError(firstErr)) {
      return res.status(503).json({
        ok: false,
        schemaReady: false,
        error: "Database schema not migrated yet."
      });
    }
    return res.status(500).json({ ok: false, error: "Failed to load catalog." });
  }
  const categories = (catRes.data || []).map(mapCategoryRow);
  const activeCatSet = new Set(categories.map((c) => c.slug));
  const brands = (brandRes.data || []).map(mapBrandRow);
  const activeBrandSet = new Set(brands.map((b) => b.name.toLowerCase()));
  const products = (prodRes.data || []).map((row) => mapProductRow(row, { includeResellerPrice: false })).filter(
    (p) => p.isActive && activeCatSet.has(p.category) && activeBrandSet.has(p.brand.toLowerCase())
  );
  const rawSettingsMap = {};
  for (const row of settingsRes.data || []) {
    rawSettingsMap[row.key] = row.value;
  }
  const settingsMap = sanitizePublicSettings(rawSettingsMap);
  return res.json({
    ok: true,
    schemaReady: true,
    categories,
    brands,
    products,
    banners: bannerRes.data || [],
    settings: settingsMap
  });
});
publicRouter.get("/content", async (_req, res) => {
  const supabase = createAnonClient();
  if (!supabase) return res.status(503).json({ ok: false, error: "Supabase not configured." });
  const { data, error } = await supabase.from("site_settings").select("key, value").eq("is_public", true).in("key", ["branding", "hero_slides", "store_policies", "store_faqs", "store_profile"]);
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: isSchemaMissingError(error) ? "Database schema not migrated yet." : "Failed to load website content."
    });
  }
  const rawMap = {};
  for (const row of data || []) {
    rawMap[row.key] = row.value;
  }
  const settings = sanitizePublicSettings(rawMap);
  return res.json({
    ok: true,
    branding: settings.branding || { storeName: "TechVault", logoUrl: "", logoAlt: "TechVault" },
    heroSlides: Array.isArray(settings.hero_slides) ? settings.hero_slides : null,
    policies: Array.isArray(settings.store_policies) ? settings.store_policies : [],
    faqs: Array.isArray(settings.store_faqs) ? settings.store_faqs : [],
    storeProfile: settings.store_profile && typeof settings.store_profile === "object" ? settings.store_profile : {}
  });
});
publicRouter.get("/categories", async (_req, res) => {
  const supabase = createAnonClient();
  if (!supabase) return res.status(503).json({ ok: false, error: "Supabase not configured." });
  const { data, error } = await supabase.from("categories").select("*").eq("is_active", true).order("display_order", { ascending: true });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: isSchemaMissingError(error) ? "Database schema not migrated yet." : "Failed to load categories."
    });
  }
  return res.json({ ok: true, categories: (data || []).map(mapCategoryRow) });
});
publicRouter.get("/brands", async (_req, res) => {
  const supabase = createAnonClient();
  if (!supabase) return res.status(503).json({ ok: false, error: "Supabase not configured." });
  const { data, error } = await supabase.from("brands").select("*").eq("is_active", true).order("display_order", { ascending: true });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: isSchemaMissingError(error) ? "Database schema not migrated yet." : "Failed to load brands."
    });
  }
  return res.json({ ok: true, brands: (data || []).map(mapBrandRow) });
});
publicRouter.get("/products", async (req, res) => {
  const supabase = createAnonClient();
  if (!supabase) return res.status(503).json({ ok: false, error: "Supabase not configured." });
  const category = String(req.query.category || "").trim();
  const brand = String(req.query.brand || "").trim();
  const search = String(req.query.search || "").trim();
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 100), 200);
  let query = supabase.from("products").select("*").eq("is_active", true).eq("product_status", "Active").limit(limit);
  if (category && category !== "all") query = query.eq("category_slug", category);
  if (brand) query = query.ilike("brand_name", brand);
  if (search) {
    const safeSearch = search.replace(/[%_,()]/g, "");
    if (safeSearch) {
      query = query.or(`name.ilike.%${safeSearch}%,brand_name.ilike.%${safeSearch}%,subcategory.ilike.%${safeSearch}%`);
    }
  }
  const { data, error } = await query;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: isSchemaMissingError(error) ? "Database schema not migrated yet." : "Failed to load products."
    });
  }
  return res.json({
    ok: true,
    products: (data || []).map((row) => mapProductRow(row, { includeResellerPrice: false }))
  });
});
publicRouter.get("/products/:slug", async (req, res) => {
  const supabase = createAnonClient();
  if (!supabase) return res.status(503).json({ ok: false, error: "Supabase not configured." });
  const slug = String(req.params.slug || "").trim();
  if (!slug || slug.length > 180) {
    return res.status(400).json({ ok: false, error: "Invalid product slug." });
  }
  let { data, error } = await supabase.from("products").select("*, product_images(*)").eq("slug", slug).eq("is_active", true).maybeSingle();
  if (error && (error.code === "42501" || isSchemaMissingError(error))) {
    const fallback = await supabase.from("products").select("*").eq("slug", slug).eq("is_active", true).maybeSingle();
    data = fallback.data;
    error = fallback.error;
  }
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: "Failed to load product."
    });
  }
  if (!data) return res.status(404).json({ ok: false, error: "Product not found." });
  const { data: reviews } = await supabase.from("reviews").select("id, customer_name, rating, title, comment, created_at").eq("product_id", data.id).eq("review_status", "Approved").order("created_at", { ascending: false }).limit(50);
  return res.json({
    ok: true,
    product: mapProductRow(data, { includeResellerPrice: false }),
    reviews: reviews || []
  });
});

// server/routes/orders.ts
import { Router as Router2 } from "express";

// server/auth.ts
function extractBearerToken(req) {
  const header = req.headers.authorization || "";
  if (!header.toLowerCase().startsWith("bearer ")) return "";
  return header.slice(7).trim();
}
function parseAuthoritativeRole(raw) {
  const normalized = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (normalized === "admin" || normalized === "reseller" || normalized === "customer") {
    return normalized;
  }
  return null;
}
async function resolveAuthFromToken(token) {
  if (!token) return { ok: false, status: 401, error: "Authentication required." };
  const anon = createAnonClient();
  if (!anon) return { ok: false, status: 503, error: "Authentication service is not configured." };
  const { data: userData, error: userErr } = await anon.auth.getUser(token);
  if (userErr || !userData?.user) {
    return { ok: false, status: 401, error: "Invalid or expired session." };
  }
  const userClient = createUserClient(token);
  if (!userClient) {
    return { ok: false, status: 503, error: "Authentication service is not configured." };
  }
  const { data: profile, error: profileErr } = await userClient.from("profiles").select("id, email, full_name, role, account_status").eq("id", userData.user.id).maybeSingle();
  if (profileErr) {
    console.warn("[auth] Failed to fetch profile for authenticated user:", profileErr.code || profileErr.message);
    return { ok: false, status: 500, error: "Failed to load user profile." };
  }
  if (!profile) {
    return { ok: false, status: 403, error: "User profile record not found." };
  }
  const role = parseAuthoritativeRole(profile.role);
  if (!role) {
    return { ok: false, status: 403, error: "Invalid or missing user role in profile." };
  }
  const accountStatus = typeof profile.account_status === "string" ? profile.account_status.trim() : "";
  if (!accountStatus) {
    return { ok: false, status: 403, error: "Invalid or missing account status in profile." };
  }
  let resellerId = null;
  let resellerStatus = null;
  if (role === "reseller" || role === "customer") {
    const { data: reseller } = await userClient.from("reseller_profiles").select("id, reseller_status").eq("user_id", userData.user.id).maybeSingle();
    if (reseller) {
      resellerId = reseller.id;
      resellerStatus = reseller.reseller_status;
    }
  }
  const rawMeta = userData.user.user_metadata || {};
  const safeStr = (val) => typeof val === "string" ? val.trim() : "";
  return {
    ok: true,
    auth: {
      userId: userData.user.id,
      email: userData.user.email || profile.email || "",
      role,
      accountStatus,
      fullName: profile.full_name || safeStr(rawMeta.full_name) || "User",
      resellerId,
      resellerStatus,
      userMetadata: {
        fullName: safeStr(rawMeta.full_name),
        businessName: safeStr(rawMeta.business_name),
        phone: safeStr(rawMeta.phone),
        division: safeStr(rawMeta.division),
        city: safeStr(rawMeta.city),
        address: safeStr(rawMeta.address)
      },
      accessToken: token,
      client: userClient
    }
  };
}
async function optionalAuth(req, _res, next) {
  try {
    const token = extractBearerToken(req);
    if (token) {
      const result = await resolveAuthFromToken(token);
      if (result.ok && result.auth.accountStatus === "Active") {
        req.auth = result.auth;
      }
    }
  } catch {
  }
  return next();
}
async function requireAuth(req, res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ ok: false, error: "Authentication required." });
    }
    const result = await resolveAuthFromToken(token);
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    if (result.auth.accountStatus !== "Active") {
      return res.status(403).json({
        ok: false,
        error: `Account is ${result.auth.accountStatus.toLowerCase()} and cannot access this resource.`
      });
    }
    req.auth = result.auth;
    return next();
  } catch {
    return res.status(401).json({ ok: false, error: "Unable to verify authentication." });
  }
}
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.auth) {
      return res.status(401).json({ ok: false, error: "Authentication required." });
    }
    if (!allowedRoles.includes(req.auth.role)) {
      return res.status(403).json({ ok: false, error: "Forbidden: insufficient permissions." });
    }
    return next();
  };
}
async function requireActiveReseller(req, res, next) {
  if (!req.auth) {
    return res.status(401).json({ ok: false, error: "Authentication required." });
  }
  if (req.auth.role !== "reseller") {
    return res.status(403).json({ ok: false, error: "Forbidden: reseller account required." });
  }
  const status = req.auth.resellerStatus;
  if (!req.auth.resellerId || status !== "Active" && status !== "Verified") {
    return res.status(403).json({ ok: false, error: "Approved active reseller account required." });
  }
  return next();
}

// server/validation.ts
import { z } from "zod";
var orderItemInputSchema = z.object({
  productId: z.string().min(1).max(120),
  variantId: z.string().uuid().optional().nullable(),
  quantity: z.coerce.number().int().min(1).max(100),
  variant: z.string().max(120).optional().default("Standard"),
  sellingPrice: z.coerce.number().min(0).max(5e7).optional()
});
var createOrderSchema = z.object({
  customerName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160).optional().or(z.literal("")),
  phone: z.string().trim().min(6).max(32),
  address: z.string().trim().min(5).max(400),
  deliveryZoneId: z.string().trim().max(80).optional(),
  deliveryMethod: z.string().trim().min(2).max(120).default("Express Dhaka Courier"),
  paymentMethod: z.string().trim().min(2).max(80).default("Cash on Delivery"),
  couponCode: z.string().trim().max(40).optional().or(z.literal("")),
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/).optional(),
  items: z.array(orderItemInputSchema).min(1).max(50)
});
var resellerProductAssignSchema = z.object({
  isEnabled: z.boolean().optional().default(true),
  customWholesalePrice: z.coerce.number().min(0).max(5e7).nullable().optional()
});
var orderStatusValues = [
  "Order Placed",
  "Order Confirmed",
  "Processing",
  "Ready to Ship",
  "Shipped",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
  "Failed Delivery",
  "Returned",
  "Refund Processing",
  "Refunded"
];
var updateOrderTrackingSchema = z.object({
  status: z.enum(orderStatusValues).optional(),
  courierProvider: z.string().trim().max(120).optional(),
  trackingNumber: z.string().trim().max(80).optional(),
  trackingNote: z.string().trim().max(500).optional(),
  paymentConfirmed: z.boolean().optional(),
  restoreInventory: z.boolean().optional()
});
var withdrawalRequestSchema = z.object({
  amount: z.coerce.number().positive().max(1e7),
  payoutMethod: z.string().trim().min(2).max(60).optional(),
  payoutAccount: z.string().trim().min(4).max(180).optional(),
  note: z.string().trim().max(300).optional().default(""),
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/).optional()
});
var withdrawalRequestCreateSchema = z.object({
  amount: z.coerce.number().refine(
    (v) => Number.isFinite(v) && v > 0 && v <= 1e7,
    { message: "Amount must be a finite number greater than 0 and at most 10,000,000." }
  ).refine(
    (v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6,
    { message: "Amount must have at most 2 decimal places." }
  ),
  payoutMethod: z.enum(["bKash", "Nagad", "Rocket"]),
  payoutAccount: z.string().trim().min(4, "Payout account must be at least 4 characters.").max(120),
  note: z.string().trim().max(400).optional().default(""),
  idempotencyKey: z.string().trim().min(8, "Valid idempotency key is required.").max(120).regex(/^[A-Za-z0-9._:-]+$/, "Invalid idempotency key format.")
});
var withdrawalReviewSchema = z.object({
  action: z.enum(["mark_paid", "reject"]),
  paymentReference: z.string().trim().max(140).optional().default(""),
  adminNote: z.string().trim().max(400).optional().default(""),
  rejectionReason: z.string().trim().max(400).optional().default("")
}).refine((val) => {
  if (val.action === "reject") {
    return val.rejectionReason.trim().length >= 3;
  }
  return true;
}, {
  message: "A rejection reason (at least 3 characters) is required when rejecting a withdrawal.",
  path: ["rejectionReason"]
});
var walletAdjustmentSchema = z.object({
  transactionType: z.enum(["bonus", "adjustment"]).default("adjustment"),
  referenceId: z.string().trim().min(3).max(120).optional(),
  amount: z.coerce.number().refine((v) => Number.isFinite(v) && v !== 0 && Math.abs(v) <= 1e7, {
    message: "Amount must be a finite non-zero number within limit."
  }),
  description: z.string().trim().max(300).optional(),
  reason: z.string().trim().max(300).optional(),
  idempotencyKey: z.string().trim().min(3).max(120).regex(/^[A-Za-z0-9._:-]+$/).optional()
}).refine((val) => {
  const text = (val.description || val.reason || "").trim();
  return text.length >= 3;
}, {
  message: "A description or reason (at least 3 characters) is required.",
  path: ["description"]
});
var walletConfigSchema = z.object({
  returnPeriodDays: z.coerce.number().int().min(0).max(365),
  minWithdrawalAmount: z.coerce.number().min(0).max(1e7),
  commissionSettlementMode: z.enum(["option_b_reserved"]).optional().default("option_b_reserved")
});
var inventoryConfigSchema = z.object({
  lowStockThreshold: z.coerce.number().int().min(1).max(1e4)
});
var inventoryAdjustSchema = z.object({
  productId: z.string().trim().min(1).max(120),
  variantId: z.string().uuid().optional().nullable(),
  newStock: z.coerce.number().int().min(0).max(1e6),
  reason: z.string().trim().min(3).max(300)
});
var variantSaveSchema = z.object({
  productId: z.string().trim().min(1).max(120),
  variantId: z.string().uuid().optional().nullable(),
  sku: z.string().trim().max(80).optional().nullable(),
  color: z.string().trim().max(60).optional().default(""),
  storage: z.string().trim().max(60).optional().default(""),
  priceOverride: z.coerce.number().min(0).max(5e7).optional().nullable(),
  resellerPriceOverride: z.coerce.number().min(0).max(5e7).optional().nullable(),
  stockQuantity: z.coerce.number().int().min(0).max(1e6).default(0),
  isActive: z.boolean().optional().default(true),
  reason: z.string().trim().max(300).optional().default("Variant created/updated by admin")
});
var partialReturnSchema = z.object({
  idempotencyKey: z.string().trim().min(6).max(128).regex(/^[A-Za-z0-9._:-]+$/).optional(),
  restoreInventory: z.boolean().optional().default(true),
  reason: z.string().trim().min(3).max(300),
  items: z.array(
    z.object({
      orderItemId: z.string().uuid().optional(),
      productId: z.string().trim().min(1).max(120).optional(),
      variantId: z.string().uuid().optional().nullable(),
      quantity: z.coerce.number().int().min(1).max(1e3)
    })
  ).min(1).max(50)
});
var productUpsertSchema = z.object({
  id: z.string().trim().min(1).max(100).optional(),
  name: z.string().trim().min(2).max(180),
  slug: z.string().trim().min(2).max(180).optional(),
  sku: z.string().trim().min(2).max(80).optional(),
  brand: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(80),
  subcategory: z.string().trim().max(100).optional().default(""),
  description: z.string().trim().max(4e3).optional().default(""),
  price: z.coerce.number().min(0).max(5e7),
  originalPrice: z.coerce.number().min(0).max(5e7).optional(),
  resellerPrice: z.coerce.number().min(0).max(5e7).optional(),
  stock: z.coerce.number().int().min(0).max(1e5).default(10),
  badge: z.string().trim().max(60).optional().default(""),
  visualType: z.string().trim().max(40).optional().default("phone"),
  image: z.string().trim().max(500).optional().default(""),
  colors: z.array(z.string().max(60)).max(20).optional(),
  storage: z.array(z.string().max(60)).max(20).optional(),
  specifications: z.record(z.string(), z.string()).optional(),
  isActive: z.boolean().optional().default(true),
  featured: z.boolean().optional(),
  trending: z.boolean().optional(),
  newArrival: z.boolean().optional(),
  bestSelling: z.boolean().optional(),
  flashSale: z.boolean().optional(),
  onlineExclusive: z.boolean().optional(),
  preOrder: z.boolean().optional()
});
var safeMediaUrlSchema = z.string().trim().max(1e3).refine(
  (val) => val === "" || val.startsWith("/") || /^https?:\/\//i.test(val),
  { message: "Image URL must be an http(s) URL or a relative path." }
);
var productPatchSchema = z.object({
  name: z.string().trim().min(2).max(180).optional(),
  slug: z.string().trim().min(2).max(180).optional(),
  sku: z.string().trim().min(2).max(80).optional(),
  brand: z.string().trim().min(1).max(80).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  subcategory: z.string().trim().max(100).optional(),
  description: z.string().trim().max(4e3).optional(),
  price: z.coerce.number().finite().min(0).max(5e7).optional(),
  originalPrice: z.coerce.number().finite().min(0).max(5e7).optional(),
  resellerPrice: z.coerce.number().finite().min(0).max(5e7).optional(),
  stock: z.coerce.number().int().min(0).max(1e5).optional(),
  stockReason: z.string().trim().max(300).optional(),
  badge: z.string().trim().max(60).optional(),
  visualType: z.string().trim().max(40).optional(),
  image: safeMediaUrlSchema.optional(),
  colors: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  storage: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  specifications: z.record(z.string(), z.string()).optional(),
  isActive: z.boolean().optional(),
  productStatus: z.enum(["Active", "Out of Stock", "Draft", "Archived"]).optional(),
  featured: z.boolean().optional(),
  trending: z.boolean().optional(),
  newArrival: z.boolean().optional(),
  bestSelling: z.boolean().optional(),
  flashSale: z.boolean().optional(),
  onlineExclusive: z.boolean().optional(),
  preOrder: z.boolean().optional()
});
var categoryPatchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(600).optional(),
  icon: z.string().trim().max(60).optional(),
  image: z.string().trim().max(500).optional(),
  bannerImage: z.string().trim().max(500).optional(),
  bannerTitle: z.string().trim().max(120).optional(),
  bannerSubtitle: z.string().trim().max(260).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional()
});
var brandPatchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  tagline: z.string().trim().max(200).optional(),
  origin: z.string().trim().max(80).optional(),
  logoUrl: z.string().trim().max(500).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional()
});
var reviewCreateSchema = z.object({
  productId: z.string().trim().min(1).max(120),
  rating: z.coerce.number().int().min(1).max(5),
  title: z.string().trim().max(160).optional().default(""),
  comment: z.string().trim().min(4).max(2e3)
});
var supportTicketSchema = z.object({
  senderName: z.string().trim().min(2).max(120),
  senderEmail: z.string().trim().email().max(160).optional().or(z.literal("")),
  orderId: z.string().trim().max(60).optional().default(""),
  subject: z.string().trim().min(3).max(180),
  message: z.string().trim().min(5).max(3e3),
  priority: z.enum(["Low", "Normal", "High"]).optional().default("Normal")
});
var couponSchema = z.object({
  code: z.string().trim().min(2).max(40),
  discountType: z.enum(["fixed", "percent", "shipping"]),
  value: z.coerce.number().min(0).max(5e5),
  minSpend: z.coerce.number().min(0).max(5e6).default(0),
  maxDiscount: z.coerce.number().min(0).max(5e5).nullable().optional(),
  usageLimit: z.coerce.number().int().min(1).max(1e6).nullable().optional(),
  expiresAt: z.string().trim().max(32).nullable().optional(),
  status: z.enum(["Active", "Inactive", "Expired"]).default("Active")
});
var imageUploadSchema = z.object({
  dataUrl: z.string().min(32).max(75e5),
  folder: z.enum(["products", "hero", "logo", "banners", "general"]).optional().default("general")
});
var productImageAttachSchema = z.object({
  url: z.string().trim().min(5).max(1e3),
  altText: z.string().trim().max(200).optional().default(""),
  provider: z.enum(["local", "supabase", "cloudinary", "external"]).optional().default("supabase"),
  publicId: z.string().trim().max(300).optional().default(""),
  isPrimary: z.boolean().optional().default(false),
  mimeType: z.string().trim().max(60).optional().default(""),
  fileSize: z.coerce.number().int().min(0).max(1e7).optional().default(0)
});
var bannerUpsertSchema = z.object({
  id: z.string().trim().min(1).max(100).optional(),
  title: z.string().trim().min(1).max(160),
  imageUrl: z.string().trim().min(5).max(1e3),
  ctaLink: z.string().trim().max(300).optional().default("/shop"),
  backdrop: z.string().trim().max(120).optional().default("bg-slate-900"),
  theme: z.enum(["light", "dark"]).optional().default("dark"),
  placement: z.enum(["hero", "promo_duo", "announcement"]).optional().default("hero"),
  isActive: z.boolean().optional().default(true),
  displayOrder: z.coerce.number().int().min(0).max(999).optional().default(0)
});
var homepageSectionsSettingSchema = z.array(
  z.object({
    id: z.string().trim().min(2).max(80).regex(/^[a-z0-9_]+$/i, "Invalid section id"),
    isActive: z.boolean(),
    displayOrder: z.coerce.number().int().min(1).max(100),
    customTitle: z.string().trim().max(120).optional().default(""),
    customTitleBn: z.string().trim().max(160).optional().default("")
  })
).min(1).max(50);
var persistedMediaUrlSchema = z.string().trim().max(1e3).refine(
  (val) => {
    if (val === "") return true;
    if (/^data:/i.test(val)) return false;
    if (/^javascript:/i.test(val)) return false;
    return val.startsWith("/") || /^https?:\/\//i.test(val);
  },
  { message: "Image must be a permanent http(s) URL or storage path (base64 data URLs are not allowed)." }
);
var safeLinkUrlSchema = z.string().trim().max(400).refine(
  (val) => {
    if (val === "") return true;
    if (/^(javascript|data|vbscript):/i.test(val)) return false;
    return val.startsWith("/") || val.startsWith("#") || /^https?:\/\//i.test(val);
  },
  { message: "URL must be a relative path (/...) or an http(s) URL." }
);
var mediaProviderSchema = z.enum(["supabase", "cloudinary", "external", ""]).optional().default("");
var brandingSettingSchema = z.object({
  storeName: z.string().trim().min(1).max(120).optional().default("TechVault"),
  logoUrl: persistedMediaUrlSchema.optional().default(""),
  logoAlt: z.string().trim().max(120).optional().default("TechVault"),
  logoProvider: mediaProviderSchema,
  logoPublicId: z.string().trim().max(400).optional().default("")
});
var heroSlideItemSchema = z.object({
  id: z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9._-]+$/, "Invalid slide id"),
  title: z.string().trim().min(1, "Heading is required").max(160),
  subtitle: z.string().trim().max(240).optional().default(""),
  description: z.string().trim().max(600).optional().default(""),
  ctaLabel: z.string().trim().max(80).optional().default(""),
  ctaLink: safeLinkUrlSchema.optional().default("/shop"),
  image: persistedMediaUrlSchema.refine((val) => val.length > 0, {
    message: "Hero slide image is required."
  }),
  provider: mediaProviderSchema,
  publicId: z.string().trim().max(400).optional().default(""),
  backdrop: z.string().trim().max(160).optional().default("bg-slate-900"),
  theme: z.enum(["light", "dark"]).optional().default("dark"),
  isActive: z.boolean().optional().default(true),
  displayOrder: z.coerce.number().int().min(0).max(999).optional().default(0)
});
var heroSlideCreateSchema = heroSlideItemSchema.omit({ id: true }).extend({
  id: z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9._-]+$/, "Invalid slide id").optional()
});
var heroSlidePatchSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  subtitle: z.string().trim().max(240).optional(),
  description: z.string().trim().max(600).optional(),
  ctaLabel: z.string().trim().max(80).optional(),
  ctaLink: safeLinkUrlSchema.optional(),
  image: persistedMediaUrlSchema.refine((val) => val.length > 0, {
    message: "Hero slide image cannot be empty."
  }).optional(),
  provider: mediaProviderSchema.optional(),
  publicId: z.string().trim().max(400).optional(),
  backdrop: z.string().trim().max(160).optional(),
  theme: z.enum(["light", "dark"]).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional()
});
var heroSlidesSettingSchema = z.array(heroSlideItemSchema).max(30);
var storePolicyItemSchema = z.object({
  id: z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9._-]+$/, "Invalid policy id"),
  title: z.string().trim().min(1, "Policy title is required").max(160),
  content: z.string().trim().min(1, "Policy content is required").max(1e4),
  isActive: z.boolean().optional().default(true),
  displayOrder: z.coerce.number().int().min(0).max(999).optional().default(0)
});
var storePolicyCreateSchema = storePolicyItemSchema.omit({ id: true }).extend({
  id: z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9._-]+$/, "Invalid policy id").optional()
});
var storePolicyPatchSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  content: z.string().trim().min(1).max(1e4).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional()
});
var storePoliciesSettingSchema = z.array(storePolicyItemSchema).max(50);
var storeFaqItemSchema = z.object({
  id: z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9._-]+$/, "Invalid FAQ id"),
  question: z.string().trim().min(1, "Question is required").max(300),
  answer: z.string().trim().min(1, "Answer is required").max(5e3),
  isActive: z.boolean().optional().default(true),
  displayOrder: z.coerce.number().int().min(0).max(999).optional().default(0)
});
var storeFaqCreateSchema = storeFaqItemSchema.omit({ id: true }).extend({
  id: z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9._-]+$/, "Invalid FAQ id").optional()
});
var storeFaqPatchSchema = z.object({
  question: z.string().trim().min(1).max(300).optional(),
  answer: z.string().trim().min(1).max(5e3).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional()
});
var storeFaqsSettingSchema = z.array(storeFaqItemSchema).max(100);
var contentReorderSchema = z.object({
  orderedIds: z.array(z.string().trim().min(1).max(100)).min(1).max(100)
});
var storeProfileSettingSchema = z.object({
  tagline: z.string().trim().max(240).optional(),
  hotline: z.string().trim().max(80).optional(),
  supportEmail: z.string().trim().email("Invalid email address").max(160).optional().or(z.literal("")),
  address: z.string().trim().max(400).optional(),
  whatsappNumber: z.string().trim().max(60).optional(),
  whatsappDefaultMessage: z.string().trim().max(400).optional(),
  announcement: z.string().trim().max(300).optional(),
  promoBannerText: z.string().trim().max(300).optional(),
  maintenanceMode: z.boolean().optional(),
  maintenanceTitle: z.string().trim().max(160).optional(),
  maintenanceMessage: z.string().trim().max(1e3).optional()
});
var notificationsConfigSettingSchema = z.object({
  orderPlacedEmail: z.boolean(),
  lowStockAlert: z.boolean(),
  resellerApplicationAlert: z.boolean(),
  dailyDigest: z.boolean()
});
var changeUserRoleSchema = z.object({
  role: z.enum(["customer", "reseller", "admin"]),
  note: z.string().trim().max(300).optional().default("")
});
function formatZodError(error) {
  return error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).slice(0, 3).join("; ");
}

// server/rateLimit.ts
var buckets = /* @__PURE__ */ new Map();
function createRateLimiter(options) {
  const { windowMs, max, name } = options;
  return (req, res, next) => {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const ip = forwarded || req.ip || "unknown";
    const key = `${name}:${ip}`;
    const now = Date.now();
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    existing.count += 1;
    if (existing.count > max) {
      const retryAfter = Math.ceil((existing.resetAt - now) / 1e3);
      res.setHeader("Retry-After", String(Math.max(1, retryAfter)));
      return res.status(429).json({
        ok: false,
        error: "Too many requests. Please try again shortly."
      });
    }
    return next();
  };
}

// server/deliveryZone.ts
async function resolveDeliveryZoneId(client, requestedZoneId, deliveryMethod) {
  const { data: zones, error } = await client.from("delivery_zones").select("id, name, is_active").eq("is_active", true);
  if (error || !Array.isArray(zones) || zones.length === 0) {
    return requestedZoneId?.trim() || null;
  }
  if (requestedZoneId && requestedZoneId.trim()) {
    const exact = zones.find((z5) => String(z5.id).toLowerCase() === requestedZoneId.trim().toLowerCase());
    if (exact) return exact.id;
  }
  const label = String(deliveryMethod || "").trim().toLowerCase();
  if (label) {
    const exactName = zones.find((z5) => String(z5.name || "").trim().toLowerCase() === label);
    if (exactName) return exactName.id;
    if (label.includes("sub")) {
      const sub = zones.find((z5) => String(z5.id).toLowerCase().includes("sub") || String(z5.name || "").toLowerCase().includes("sub"));
      if (sub) return sub.id;
    } else if (label.includes("outside") || label.includes("nationwide") || label.includes("district")) {
      const out = zones.find((z5) => String(z5.id).toLowerCase().includes("outside") || String(z5.name || "").toLowerCase().includes("outside"));
      if (out) return out.id;
    } else if (label.includes("dhaka") || label.includes("express") || label.includes("same day")) {
      const dhaka = zones.find((z5) => String(z5.id).toLowerCase().includes("dhaka") || String(z5.name || "").toLowerCase().includes("dhaka"));
      if (dhaka) return dhaka.id;
    }
  }
  return zones[0].id;
}

// server/routes/orders.ts
var ordersRouter = Router2();
var orderLimiter = createRateLimiter({ windowMs: 6e4, max: 15, name: "orders" });
var IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]+$/;
function extractValidIdempotencyKey(bodyKey, headerValue) {
  const fromBody = String(bodyKey || "").trim();
  if (fromBody.length >= 8 && fromBody.length <= 128 && IDEMPOTENCY_KEY_RE.test(fromBody)) {
    return fromBody;
  }
  const fromHeader = String(headerValue || "").trim();
  if (fromHeader.length >= 8 && fromHeader.length <= 128 && IDEMPOTENCY_KEY_RE.test(fromHeader)) {
    return fromHeader;
  }
  return null;
}
function normalizeVariantLabel(raw) {
  return String(raw || "").replace(/\u00b7/g, " / ").replace(/\s*\/\s*/g, " / ").replace(/\s+/g, " ").trim().toLowerCase();
}
function formatVariantLabel(color, storage) {
  const parts = [String(color || "").trim(), String(storage || "").trim()].filter(Boolean);
  return parts.join(" / ");
}
async function resolveOrderItemsWithVariants(client, items, options = {}) {
  const productIds = [...new Set(items.map((i) => String(i.productId || "").trim()).filter(Boolean))];
  if (productIds.length === 0) {
    return { ok: false, status: 400, error: "Order must contain at least one valid product." };
  }
  const { data: variantRows, error: variantErr } = await client.from("product_variants").select("id, product_id, sku, color, storage, is_active").in("product_id", productIds).eq("is_active", true);
  if (variantErr) {
    if (isSchemaMissingError(variantErr)) {
      return { ok: false, status: 503, error: "Product variant schema is not available." };
    }
    return { ok: false, status: 500, error: "Failed to validate selected product variants." };
  }
  const variantsByProduct = /* @__PURE__ */ new Map();
  for (const row of variantRows || []) {
    const pid = String(row.product_id || "");
    const list = variantsByProduct.get(pid) || [];
    list.push({
      id: String(row.id),
      product_id: pid,
      sku: row.sku ? String(row.sku) : null,
      color: String(row.color || "").trim(),
      storage: String(row.storage || "").trim()
    });
    variantsByProduct.set(pid, list);
  }
  const resolved = [];
  for (const item of items) {
    const pid = String(item.productId || "").trim();
    const rawVariantId = item.variantId ? String(item.variantId).trim() : "";
    const rawLabel = String(item.variant || "").trim();
    const activeVariants = variantsByProduct.get(pid) || [];
    const baseEntry = {
      product_id: pid,
      quantity: item.quantity,
      variant: rawLabel || "Standard",
      ...options.includeSellingPrice && item.sellingPrice !== void 0 ? { selling_price: item.sellingPrice } : {}
    };
    if (activeVariants.length === 0) {
      if (rawVariantId) {
        return {
          ok: false,
          status: 400,
          error: "Selected variant is not available for this product."
        };
      }
      resolved.push(baseEntry);
      continue;
    }
    if (rawVariantId) {
      const matched2 = activeVariants.find((v) => v.id === rawVariantId);
      if (!matched2) {
        return {
          ok: false,
          status: 400,
          error: "Selected variant does not match this product or is currently unavailable."
        };
      }
      resolved.push({
        ...baseEntry,
        variant_id: matched2.id,
        variant: formatVariantLabel(matched2.color, matched2.storage) || rawLabel || matched2.sku || "Variant"
      });
      continue;
    }
    const normalized = normalizeVariantLabel(rawLabel);
    if (!normalized || normalized === "standard") {
      return {
        ok: false,
        status: 400,
        error: "Please select a valid variant option before placing your order."
      };
    }
    const matches = activeVariants.filter((v) => {
      const slashLabel = normalizeVariantLabel(formatVariantLabel(v.color, v.storage));
      const spaceLabel = normalizeVariantLabel([v.color, v.storage].filter(Boolean).join(" "));
      const skuLabel = normalizeVariantLabel(v.sku || "");
      const colorOnly = v.color && !v.storage ? normalizeVariantLabel(v.color) : "";
      const storageOnly = v.storage && !v.color ? normalizeVariantLabel(v.storage) : "";
      return normalized === slashLabel || normalized === spaceLabel || skuLabel && normalized === skuLabel || colorOnly && normalized === colorOnly || storageOnly && normalized === storageOnly;
    });
    if (matches.length !== 1) {
      return {
        ok: false,
        status: 400,
        error: `Selected variant "${rawLabel}" could not be uniquely matched for this product.`
      };
    }
    const matched = matches[0];
    resolved.push({
      ...baseEntry,
      variant_id: matched.id,
      variant: formatVariantLabel(matched.color, matched.storage) || rawLabel
    });
  }
  return { ok: true, items: resolved };
}
ordersRouter.post("/orders", orderLimiter, requireAuth, async (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const auth = req.auth;
  const idempotencyKey = extractValidIdempotencyKey(
    parsed.data.idempotencyKey,
    req.headers["idempotency-key"]
  );
  if (!idempotencyKey) {
    return res.status(400).json({
      ok: false,
      error: "A valid idempotencyKey (8-128 chars) or Idempotency-Key header is required."
    });
  }
  const resolvedItems = await resolveOrderItemsWithVariants(auth.client, parsed.data.items);
  if (!resolvedItems.ok) {
    return res.status(resolvedItems.status).json({ ok: false, error: resolvedItems.error });
  }
  const deliveryZoneId = await resolveDeliveryZoneId(
    auth.client,
    parsed.data.deliveryZoneId,
    parsed.data.deliveryMethod
  );
  if (!deliveryZoneId) {
    return res.status(400).json({ ok: false, error: "No active delivery zone found for the selected delivery method." });
  }
  const payload = {
    order_type: "customer",
    idempotency_key: idempotencyKey,
    delivery_zone_id: deliveryZoneId,
    customer_name: parsed.data.customerName,
    customer_email: parsed.data.email || auth.email || "",
    customer_phone: parsed.data.phone,
    shipping_address: parsed.data.address,
    delivery_method: parsed.data.deliveryMethod,
    payment_method: parsed.data.paymentMethod,
    coupon_code: parsed.data.couponCode || "",
    items: resolvedItems.items
  };
  const { data, error } = await auth.client.rpc("create_order_atomic", { p_payload: payload });
  if (error) {
    if (isSchemaMissingError(error)) {
      return res.status(503).json({ ok: false, schemaReady: false, error: "Database schema not migrated yet." });
    }
    return res.status(400).json({ ok: false, error: error.message || "Order creation failed." });
  }
  const isReplay = Boolean(data?.idempotent_replay);
  return res.status(isReplay ? 200 : 201).json({
    ok: true,
    idempotentReplay: isReplay,
    order: data
  });
});
ordersRouter.get("/orders", requireAuth, async (req, res) => {
  const auth = req.auth;
  let query = auth.client.from("orders").select("*, order_items(*), order_tracking_events(*)").order("created_at", { ascending: false }).limit(200);
  if (auth.role !== "admin") {
    query = query.eq("user_id", auth.userId);
  }
  const { data, error } = await query;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? "Database schema not migrated yet." : "Failed to fetch orders."
    });
  }
  const canSeeResellerFinancials = auth.role === "admin" || auth.role === "reseller" && (auth.resellerStatus === "Active" || auth.resellerStatus === "Verified");
  return res.json({
    ok: true,
    orders: (data || []).map(
      (row) => mapOrderRow(row, { includeResellerFinancials: canSeeResellerFinancials })
    )
  });
});
ordersRouter.get("/orders/:id", requireAuth, async (req, res) => {
  const auth = req.auth;
  const orderId = String(req.params.id || "").trim();
  if (!orderId) return res.status(400).json({ ok: false, error: "Invalid order id." });
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
  const { data, error } = await auth.client.from("orders").select("*, order_items(*), order_tracking_events(*)").eq(isUuid ? "id" : "order_number", orderId).maybeSingle();
  if (error) return res.status(500).json({ ok: false, error: "Failed to load order." });
  if (!data) return res.status(404).json({ ok: false, error: "Order not found." });
  const isOwner = data.user_id === auth.userId || auth.resellerId && data.reseller_id === auth.resellerId || auth.role === "admin";
  if (!isOwner) {
    return res.status(403).json({ ok: false, error: "Forbidden." });
  }
  const canSeeResellerFinancials = auth.role === "admin" || auth.role === "reseller" && (auth.resellerStatus === "Active" || auth.resellerStatus === "Verified");
  return res.json({
    ok: true,
    order: mapOrderRow(data, { includeResellerFinancials: canSeeResellerFinancials })
  });
});
ordersRouter.post("/reviews", requireAuth, async (req, res) => {
  const parsed = reviewCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const auth = req.auth;
  const { data, error } = await auth.client.from("reviews").insert({
    product_id: parsed.data.productId,
    user_id: auth.userId,
    customer_name: auth.fullName,
    rating: parsed.data.rating,
    title: parsed.data.title || "",
    comment: parsed.data.comment,
    review_status: "Pending"
  }).select("*").single();
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to submit review."
    });
  }
  return res.status(201).json({ ok: true, review: data });
});
ordersRouter.post("/support", orderLimiter, optionalAuth, async (req, res) => {
  const parsed = supportTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const client = req.auth?.client || createAnonClient();
  if (!client) return res.status(503).json({ ok: false, error: "Supabase not configured." });
  const ticketNumber = `CMP-${Math.floor(1e5 + Math.random() * 899999)}`;
  const { data, error } = await client.from("support_tickets").insert({
    ticket_number: ticketNumber,
    user_id: req.auth?.userId || null,
    source_role: req.auth?.role === "reseller" ? "reseller" : req.auth ? "customer" : "guest",
    sender_name: parsed.data.senderName,
    sender_email: parsed.data.senderEmail || req.auth?.email || "",
    order_number: parsed.data.orderId || "",
    subject: parsed.data.subject,
    message: parsed.data.message,
    priority: parsed.data.priority,
    status: "Open"
  }).select("*").single();
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to create support ticket."
    });
  }
  return res.status(201).json({ ok: true, ticket: data });
});

// server/routes/profile.ts
import { Router as Router3 } from "express";
import { z as z2 } from "zod";

// server/upload.ts
import crypto from "node:crypto";
var ALLOWED_MIMES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};
var MAX_FILE_BYTES = 5 * 1024 * 1024;
var STORAGE_BUCKET = "techvault-media";
var ALLOWED_FOLDERS = /* @__PURE__ */ new Set(["products", "hero", "logo", "banners", "general"]);
function detectMimeByMagicBytes(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 255 && buf[1] === 216 && buf[2] === 255) return "image/jpeg";
  if (buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71 && buf[4] === 13 && buf[5] === 10 && buf[6] === 26 && buf[7] === 10) {
    return "image/png";
  }
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return null;
}
function parseDataUrl(dataUrl) {
  const trimmed = String(dataUrl || "").trim();
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
  if (!match) {
    throw new Error("Invalid image format. Only JPG, JPEG, PNG, and WEBP images are allowed.");
  }
  const declaredMime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const cleanB64 = match[2].replace(/\s+/g, "");
  const buffer = Buffer.from(cleanB64, "base64");
  if (!buffer.length) {
    throw new Error("Uploaded image file is empty.");
  }
  if (buffer.length > MAX_FILE_BYTES) {
    throw new Error("Image exceeds maximum allowed size of 5 MB.");
  }
  const detectedMime = detectMimeByMagicBytes(buffer);
  if (!detectedMime || !(detectedMime in ALLOWED_MIMES)) {
    throw new Error("Uploaded file content does not match a valid JPG, PNG, or WEBP image.");
  }
  if (detectedMime !== declaredMime) {
    return { declaredMime: detectedMime, buffer };
  }
  return { declaredMime, buffer };
}
function sanitizeFolder(folder) {
  const normalized = String(folder || "general").toLowerCase().trim();
  return ALLOWED_FOLDERS.has(normalized) ? normalized : "general";
}
async function uploadToCloudinary(buffer, mimeType, folder) {
  const timestamp = Math.floor(Date.now() / 1e3);
  const fullFolder = `techvault/${folder}`;
  const paramsToSign = `folder=${fullFolder}&timestamp=${timestamp}${serverEnv.cloudinaryApiSecret}`;
  const signature = crypto.createHash("sha1").update(paramsToSign).digest("hex");
  const form = new FormData();
  const b64 = `data:${mimeType};base64,${buffer.toString("base64")}`;
  form.append("file", b64);
  form.append("api_key", serverEnv.cloudinaryApiKey);
  form.append("timestamp", String(timestamp));
  form.append("folder", fullFolder);
  form.append("signature", signature);
  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(serverEnv.cloudinaryCloudName)}/image/upload`,
    { method: "POST", body: form }
  );
  const data = await response.json();
  if (!response.ok || typeof data.secure_url !== "string") {
    const errMsg = typeof data.error?.message === "string" ? data.error.message : "Cloudinary upload failed.";
    throw new Error(errMsg);
  }
  return {
    url: data.secure_url,
    provider: "cloudinary",
    publicId: String(data.public_id || ""),
    mimeType,
    size: buffer.length,
    width: typeof data.width === "number" ? data.width : void 0,
    height: typeof data.height === "number" ? data.height : void 0
  };
}
async function uploadToSupabaseStorage(client, buffer, mimeType, folder) {
  const ext = ALLOWED_MIMES[mimeType] || "jpg";
  const uniqueName = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}.${ext}`;
  const storagePath = `${folder}/${uniqueName}`;
  const { error } = await client.storage.from(STORAGE_BUCKET).upload(storagePath, buffer, {
    contentType: mimeType,
    cacheControl: "31536000",
    upsert: false
  });
  if (error) {
    throw new Error(
      error.message.includes("Bucket not found") ? 'Storage bucket "techvault-media" not created yet. Run migration 005_part2_storage_and_enhancements.sql in Supabase SQL Editor.' : `Storage upload failed: ${error.message}`
    );
  }
  const { data: publicUrlData } = client.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath);
  return {
    url: publicUrlData.publicUrl,
    provider: "supabase",
    publicId: storagePath,
    mimeType,
    size: buffer.length
  };
}
async function handleAdminImageUpload(client, dataUrl, folder) {
  const { declaredMime, buffer } = parseDataUrl(dataUrl);
  const safeFolder = sanitizeFolder(folder);
  if (hasCloudinaryConfig()) {
    return uploadToCloudinary(buffer, declaredMime, safeFolder);
  }
  return uploadToSupabaseStorage(client, buffer, declaredMime, safeFolder);
}
var PROFILE_BUCKET = "profile-media";
var PROFILE_SIGNED_URL_TTL_SECONDS = 3600;
var PROFILE_MEDIA_PATH_RE = /^[0-9a-f-]{8,}\/(?:avatar|cover)\/[A-Za-z0-9._-]+$/i;
function isValidProfileMediaPath(storagePath) {
  if (!storagePath || typeof storagePath !== "string") return false;
  const trimmed = storagePath.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.startsWith("/")) return false;
  return PROFILE_MEDIA_PATH_RE.test(trimmed);
}
async function createProfileMediaSignedUrl(client, storagePath, expiresInSec = PROFILE_SIGNED_URL_TTL_SECONDS) {
  if (!isValidProfileMediaPath(storagePath)) return "";
  try {
    const { data, error } = await client.storage.from(PROFILE_BUCKET).createSignedUrl(storagePath.trim(), expiresInSec);
    if (error || !data?.signedUrl) return "";
    return data.signedUrl;
  } catch {
    return "";
  }
}
async function resolveProfileMediaUrls(client, row, expiresInSec = PROFILE_SIGNED_URL_TTL_SECONDS) {
  const avatarPath = isValidProfileMediaPath(row?.avatar_path) ? String(row.avatar_path).trim() : "";
  const coverPath = isValidProfileMediaPath(row?.cover_path) ? String(row.cover_path).trim() : "";
  const legacyAvatarUrl = extractProfileMediaPathFromLegacyUrl(String(row?.avatar_url || ""));
  const legacyCoverUrl = extractProfileMediaPathFromLegacyUrl(String(row?.cover_url || ""));
  const effectiveAvatarPath = avatarPath || legacyAvatarUrl;
  const effectiveCoverPath = coverPath || legacyCoverUrl;
  const [signedAvatar, signedCover] = await Promise.all([
    effectiveAvatarPath ? createProfileMediaSignedUrl(client, effectiveAvatarPath, expiresInSec) : Promise.resolve(""),
    effectiveCoverPath ? createProfileMediaSignedUrl(client, effectiveCoverPath, expiresInSec) : Promise.resolve("")
  ]);
  const rawAvatarUrl = String(row?.avatar_url || "");
  const rawCoverUrl = String(row?.cover_url || "");
  const isLegacyPrivateAvatar = rawAvatarUrl.includes(`/storage/v1/object/public/${PROFILE_BUCKET}/`);
  const isLegacyPrivateCover = rawCoverUrl.includes(`/storage/v1/object/public/${PROFILE_BUCKET}/`);
  return {
    avatarUrl: effectiveAvatarPath ? signedAvatar : isLegacyPrivateAvatar ? "" : rawAvatarUrl,
    coverUrl: effectiveCoverPath ? signedCover : isLegacyPrivateCover ? "" : rawCoverUrl,
    avatarPath: effectiveAvatarPath,
    coverPath: effectiveCoverPath
  };
}
function extractProfileMediaPathFromLegacyUrl(currentUrl) {
  if (!currentUrl) return "";
  for (const marker of [
    `/storage/v1/object/public/${PROFILE_BUCKET}/`,
    `/storage/v1/object/sign/${PROFILE_BUCKET}/`
  ]) {
    const idx = currentUrl.indexOf(marker);
    if (idx !== -1) {
      const candidate = decodeURIComponent(currentUrl.slice(idx + marker.length).split("?")[0]);
      if (isValidProfileMediaPath(candidate)) return candidate;
    }
  }
  return "";
}
async function handleProfileImageUpload(client, userId, kind, dataUrl) {
  if (!userId || !/^[0-9a-f-]{8,}$/i.test(userId)) {
    throw new Error("Invalid user identifier.");
  }
  const safeKind = kind === "cover" ? "cover" : "avatar";
  const { declaredMime, buffer } = parseDataUrl(dataUrl);
  if (hasCloudinaryConfig()) {
    return uploadToCloudinary(buffer, declaredMime, `profiles/${userId}/${safeKind}`);
  }
  const ext = ALLOWED_MIMES[declaredMime] || "jpg";
  const uniqueName = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
  const storagePath = `${userId}/${safeKind}/${uniqueName}`;
  const { error } = await client.storage.from(PROFILE_BUCKET).upload(storagePath, buffer, {
    contentType: declaredMime,
    cacheControl: "31536000",
    upsert: false
  });
  if (error) {
    throw new Error(
      error.message.includes("Bucket not found") ? 'Storage bucket "profile-media" not created yet. Run migration 007_profile_media_and_isolation.sql in Supabase SQL Editor.' : `Profile image upload failed: ${error.message}`
    );
  }
  const signedUrl = await createProfileMediaSignedUrl(client, storagePath, PROFILE_SIGNED_URL_TTL_SECONDS);
  if (!signedUrl) {
    await deleteProfileImageByPath(client, userId, storagePath);
    throw new Error("Uploaded image could not be signed for private display.");
  }
  return {
    url: signedUrl,
    provider: "supabase",
    publicId: storagePath,
    storagePath,
    expiresIn: PROFILE_SIGNED_URL_TTL_SECONDS,
    mimeType: declaredMime,
    size: buffer.length
  };
}
async function deleteProfileImageByPath(client, userId, storagePath) {
  if (!userId || !isValidProfileMediaPath(storagePath)) return;
  if (!storagePath.startsWith(`${userId}/`)) return;
  try {
    await client.storage.from(PROFILE_BUCKET).remove([storagePath.trim()]);
  } catch {
  }
}
async function deleteProfileImageFromUrl(client, userId, currentUrl) {
  if (!currentUrl || !userId) return;
  const relPath = extractProfileMediaPathFromLegacyUrl(currentUrl);
  if (!relPath) return;
  await deleteProfileImageByPath(client, userId, relPath);
}
async function deleteStoredImage(client, provider, publicId) {
  if (!publicId) return;
  try {
    if (provider === "supabase") {
      await client.storage.from(STORAGE_BUCKET).remove([publicId]);
    } else if (provider === "cloudinary" && hasCloudinaryConfig()) {
      const timestamp = Math.floor(Date.now() / 1e3);
      const signature = crypto.createHash("sha1").update(`public_id=${publicId}&timestamp=${timestamp}${serverEnv.cloudinaryApiSecret}`).digest("hex");
      const form = new FormData();
      form.append("public_id", publicId);
      form.append("api_key", serverEnv.cloudinaryApiKey);
      form.append("timestamp", String(timestamp));
      form.append("signature", signature);
      await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(serverEnv.cloudinaryCloudName)}/image/destroy`,
        { method: "POST", body: form }
      );
    }
  } catch {
  }
}

// server/routes/profile.ts
var profileRouter = Router3();
profileRouter.use(requireAuth);
var PROFILE_SELECT_WITH_PATHS = "id, email, full_name, phone, city, address, avatar_url, cover_url, avatar_path, cover_path, role, account_status, saved_addresses, created_at";
var PROFILE_SELECT_LEGACY = "id, email, full_name, phone, city, address, avatar_url, cover_url, role, account_status, saved_addresses, created_at";
function isMissingProfilePathColumnError(error) {
  if (!error) return false;
  if (error.code === "42703") return true;
  const msg = String(error.message || "").toLowerCase();
  return msg.includes("avatar_path") || msg.includes("cover_path");
}
var addressSchema = z2.object({
  id: z2.string().max(120).optional(),
  label: z2.string().trim().min(1).max(60),
  recipient: z2.string().trim().max(120).optional(),
  phone: z2.string().trim().max(40).optional(),
  line1: z2.string().trim().min(1).max(300),
  city: z2.string().trim().max(80).optional(),
  area: z2.string().trim().max(80).optional(),
  isDefault: z2.boolean().optional()
});
var updateOwnProfileSchema = z2.object({
  name: z2.string().trim().min(1).max(120).optional(),
  fullName: z2.string().trim().min(1).max(120).optional(),
  phone: z2.string().trim().max(40).optional(),
  city: z2.string().trim().max(80).optional(),
  address: z2.string().trim().max(400).optional(),
  savedAddresses: z2.array(addressSchema).max(20).optional(),
  businessName: z2.string().trim().max(150).optional(),
  bankAccount: z2.string().trim().max(180).optional()
});
var uploadMediaSchema = z2.object({
  kind: z2.enum(["avatar", "cover"]),
  dataUrl: z2.string().min(20)
});
async function fetchOwnProfileRow(client, userId) {
  let result = await client.from("profiles").select(PROFILE_SELECT_WITH_PATHS).eq("id", userId).maybeSingle();
  if (result.error && isMissingProfilePathColumnError(result.error)) {
    result = await client.from("profiles").select(PROFILE_SELECT_LEGACY).eq("id", userId).maybeSingle();
  }
  return result;
}
async function formatProfileWithMedia(client, profileRow, resellerRow) {
  const media = await resolveProfileMediaUrls(client, profileRow);
  return {
    id: profileRow.id,
    email: profileRow.email,
    name: profileRow.full_name || "",
    phone: profileRow.phone || "",
    city: profileRow.city || "Dhaka",
    address: profileRow.address || "",
    avatarUrl: media.avatarUrl,
    coverUrl: media.coverUrl,
    avatarPath: media.avatarPath,
    coverPath: media.coverPath,
    role: profileRow.role,
    status: profileRow.account_status || "",
    savedAddresses: Array.isArray(profileRow.saved_addresses) ? profileRow.saved_addresses : [],
    joinedDate: String(profileRow.created_at || "").slice(0, 10),
    businessName: resellerRow?.business_name || void 0,
    bankAccount: resellerRow?.payout_account || void 0,
    resellerCode: resellerRow?.reseller_code || void 0,
    resellerStatus: resellerRow?.reseller_status || void 0
  };
}
profileRouter.get("/", async (req, res) => {
  const auth = req.auth;
  const { data: profileRow, error } = await fetchOwnProfileRow(auth.client, auth.userId);
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? "Database schema not migrated yet." : "Failed to load profile."
    });
  }
  if (!profileRow) {
    return res.status(404).json({ ok: false, error: "Profile not found." });
  }
  let resellerRow = null;
  if (auth.role === "reseller") {
    const { data } = await auth.client.from("reseller_profiles").select("id, business_name, payout_account, reseller_code, reseller_status").eq("user_id", auth.userId).maybeSingle();
    resellerRow = data || null;
  }
  const profile = await formatProfileWithMedia(auth.client, profileRow, resellerRow);
  return res.json({ ok: true, profile });
});
profileRouter.patch("/", async (req, res) => {
  const parsed = updateOwnProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const auth = req.auth;
  const updates = {};
  const nextName = parsed.data.name ?? parsed.data.fullName;
  if (nextName !== void 0) updates.full_name = nextName;
  if (parsed.data.phone !== void 0) updates.phone = parsed.data.phone;
  if (parsed.data.city !== void 0) updates.city = parsed.data.city;
  if (parsed.data.address !== void 0) updates.address = parsed.data.address;
  if (parsed.data.savedAddresses !== void 0) updates.saved_addresses = parsed.data.savedAddresses;
  let profileRow = null;
  if (Object.keys(updates).length > 0) {
    let updateRes = await auth.client.from("profiles").update(updates).eq("id", auth.userId).select(PROFILE_SELECT_WITH_PATHS).single();
    if (updateRes.error && isMissingProfilePathColumnError(updateRes.error)) {
      updateRes = await auth.client.from("profiles").update(updates).eq("id", auth.userId).select(PROFILE_SELECT_LEGACY).single();
    }
    if (updateRes.error) {
      return res.status(isSchemaMissingError(updateRes.error) ? 503 : 400).json({
        ok: false,
        error: isSchemaMissingError(updateRes.error) ? "Database schema not migrated yet." : updateRes.error.message
      });
    }
    profileRow = updateRes.data;
  } else {
    const { data, error } = await fetchOwnProfileRow(auth.client, auth.userId);
    if (error) return res.status(400).json({ ok: false, error: error.message });
    profileRow = data;
  }
  if (!profileRow) {
    return res.status(404).json({ ok: false, error: "Profile not found." });
  }
  let resellerRow = null;
  if (auth.role === "reseller") {
    const resellerUpdates = {};
    if (parsed.data.businessName !== void 0) resellerUpdates.business_name = parsed.data.businessName;
    if (parsed.data.bankAccount !== void 0) resellerUpdates.payout_account = parsed.data.bankAccount;
    if (Object.keys(resellerUpdates).length > 0) {
      const { data, error } = await auth.client.from("reseller_profiles").update(resellerUpdates).eq("user_id", auth.userId).select("id, business_name, payout_account, reseller_code, reseller_status").maybeSingle();
      if (!error) resellerRow = data || null;
    } else {
      const { data } = await auth.client.from("reseller_profiles").select("id, business_name, payout_account, reseller_code, reseller_status").eq("user_id", auth.userId).maybeSingle();
      resellerRow = data || null;
    }
  }
  const profile = await formatProfileWithMedia(auth.client, profileRow, resellerRow);
  return res.json({ ok: true, profile });
});
profileRouter.post("/media", async (req, res) => {
  const parsed = uploadMediaSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const auth = req.auth;
  const { kind, dataUrl } = parsed.data;
  const urlColumn = kind === "cover" ? "cover_url" : "avatar_url";
  const pathColumn = kind === "cover" ? "cover_path" : "avatar_path";
  try {
    let existingRes = await auth.client.from("profiles").select(`${urlColumn}, ${pathColumn}`).eq("id", auth.userId).maybeSingle();
    if (existingRes.error && isMissingProfilePathColumnError(existingRes.error)) {
      existingRes = await auth.client.from("profiles").select(urlColumn).eq("id", auth.userId).maybeSingle();
    }
    const existingRow = existingRes.data || null;
    const prevUrl = String(existingRow?.[urlColumn] || "");
    const prevPath = String(existingRow?.[pathColumn] || "");
    const uploaded = await handleProfileImageUpload(auth.client, auth.userId, kind, dataUrl);
    if (uploaded.storagePath) {
      const { error: updateErr } = await auth.client.from("profiles").update({ [pathColumn]: uploaded.storagePath, [urlColumn]: "" }).eq("id", auth.userId);
      if (updateErr) {
        await deleteProfileImageByPath(auth.client, auth.userId, uploaded.storagePath);
        if (isMissingProfilePathColumnError(updateErr)) {
          return res.status(503).json({
            ok: false,
            error: `Column "${pathColumn}" not created yet. Run migration 014_phase_a_core_fixes.sql in Supabase SQL Editor.`
          });
        }
        return res.status(isSchemaMissingError(updateErr) ? 503 : 400).json({
          ok: false,
          error: updateErr.message.includes("cover_url") ? 'Column "cover_url" not created yet. Run migration 007_profile_media_and_isolation.sql in Supabase SQL Editor.' : updateErr.message
        });
      }
      if (prevPath && prevPath !== uploaded.storagePath) {
        await deleteProfileImageByPath(auth.client, auth.userId, prevPath);
      } else if (prevUrl) {
        await deleteProfileImageFromUrl(auth.client, auth.userId, prevUrl);
      }
    } else {
      let updateRes = await auth.client.from("profiles").update({ [urlColumn]: uploaded.url, [pathColumn]: "" }).eq("id", auth.userId);
      if (updateRes.error && isMissingProfilePathColumnError(updateRes.error)) {
        updateRes = await auth.client.from("profiles").update({ [urlColumn]: uploaded.url }).eq("id", auth.userId);
      }
      if (updateRes.error) {
        return res.status(isSchemaMissingError(updateRes.error) ? 503 : 400).json({
          ok: false,
          error: updateRes.error.message
        });
      }
      if (prevPath) {
        await deleteProfileImageByPath(auth.client, auth.userId, prevPath);
      } else if (prevUrl && prevUrl !== uploaded.url) {
        await deleteProfileImageFromUrl(auth.client, auth.userId, prevUrl);
      }
    }
    return res.status(201).json({
      ok: true,
      kind,
      url: uploaded.url,
      storagePath: uploaded.storagePath || "",
      expiresIn: uploaded.expiresIn,
      provider: uploaded.provider,
      publicId: uploaded.publicId
    });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Failed to upload profile media."
    });
  }
});
profileRouter.delete("/media/:kind", async (req, res) => {
  const kind = req.params.kind === "cover" ? "cover" : req.params.kind === "avatar" ? "avatar" : null;
  if (!kind) {
    return res.status(400).json({ ok: false, error: "Media kind must be avatar or cover." });
  }
  const auth = req.auth;
  const urlColumn = kind === "cover" ? "cover_url" : "avatar_url";
  const pathColumn = kind === "cover" ? "cover_path" : "avatar_path";
  let existingRes = await auth.client.from("profiles").select(`${urlColumn}, ${pathColumn}`).eq("id", auth.userId).maybeSingle();
  if (existingRes.error && isMissingProfilePathColumnError(existingRes.error)) {
    existingRes = await auth.client.from("profiles").select(urlColumn).eq("id", auth.userId).maybeSingle();
  }
  const existingRow = existingRes.data || null;
  const prevUrl = String(existingRow?.[urlColumn] || "");
  const prevPath = String(existingRow?.[pathColumn] || "");
  let clearRes = await auth.client.from("profiles").update({ [urlColumn]: "", [pathColumn]: "" }).eq("id", auth.userId);
  if (clearRes.error && isMissingProfilePathColumnError(clearRes.error)) {
    clearRes = await auth.client.from("profiles").update({ [urlColumn]: "" }).eq("id", auth.userId);
  }
  if (clearRes.error) {
    return res.status(400).json({ ok: false, error: clearRes.error.message });
  }
  if (prevPath) {
    await deleteProfileImageByPath(auth.client, auth.userId, prevPath);
  }
  if (prevUrl) {
    await deleteProfileImageFromUrl(auth.client, auth.userId, prevUrl);
  }
  return res.json({ ok: true, kind, url: "", storagePath: "" });
});

// server/routes/cart.ts
import { Router as Router4 } from "express";
import { z as z3 } from "zod";
var cartRouter = Router4();
cartRouter.use(requireAuth, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  next();
});
var addCartItemSchema = z3.object({
  productId: z3.string().trim().min(1).max(160),
  variantId: z3.string().uuid().optional().nullable(),
  color: z3.string().trim().max(80).optional(),
  storage: z3.string().trim().max(80).optional(),
  quantity: z3.number().int().min(1).max(999).default(1)
});
var updateCartQtySchema = z3.object({
  quantity: z3.number().int().min(0).max(999)
});
function buildVariantKey(productId, color, storage) {
  return `${productId}__${color || "Standard"}__${storage || ""}`;
}
function normalizeVariantPart(val) {
  return String(val || "").trim().toLowerCase();
}
async function resolveCartVariantIds(client, items) {
  const productIds = [...new Set(items.map((i) => i.id).filter(Boolean))];
  if (productIds.length === 0) return items;
  const { data: variants, error } = await client.from("product_variants").select("id, product_id, color, storage, stock_quantity, price_override, is_active").in("product_id", productIds).eq("is_active", true);
  if (error || !Array.isArray(variants) || variants.length === 0) {
    return items;
  }
  return items.map((item) => {
    const prodVariants = variants.filter((v) => String(v.product_id) === item.id);
    if (prodVariants.length === 0) return item;
    const targetColor = normalizeVariantPart(item.color);
    const targetStorage = normalizeVariantPart(item.storage);
    const matched = prodVariants.find((v) => {
      const vColor = normalizeVariantPart(v.color);
      const vStorage = normalizeVariantPart(v.storage);
      return vColor === targetColor && vStorage === targetStorage;
    });
    if (!matched) return item;
    return {
      ...item,
      variantId: String(matched.id),
      stock: Number(matched.stock_quantity ?? item.stock),
      ...matched.price_override !== null && matched.price_override !== void 0 ? { price: Number(matched.price_override) } : {}
    };
  });
}
function mapJoinedCartRow(row) {
  const product = row.products || {};
  const color = String(row.selected_color || "Standard");
  const storage = String(row.selected_storage || "");
  const productId = String(row.product_id || "");
  return {
    cartItemId: String(row.id || ""),
    variantKey: String(row.variant_key || buildVariantKey(productId, color, storage)),
    id: productId,
    variantId: null,
    slug: String(product.slug || productId),
    name: String(product.name || "Product"),
    brand: String(product.brand_name || product.brand || ""),
    category: String(product.category_slug || ""),
    image: String(product.image_url || ""),
    price: Number(product.price || 0),
    originalPrice: Number(product.original_price || product.price || 0),
    stock: Number(product.stock_quantity ?? product.stock ?? 0),
    color,
    storage,
    quantity: Number(row.quantity || 1),
    isActive: product.is_active !== false
  };
}
cartRouter.get("/", async (req, res) => {
  const auth = req.auth;
  const { data, error } = await auth.client.from("cart_items").select(
    "id, user_id, product_id, variant_key, selected_color, selected_storage, quantity, created_at, updated_at, products(id, slug, name, brand_name, category_slug, image_url, price, original_price, stock_quantity, is_active)"
  ).eq("user_id", auth.userId).order("created_at", { ascending: true });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? "Cart table not migrated yet. Run migration 008_cart_isolation_and_reseller_applications.sql." : "Failed to load cart."
    });
  }
  const mapped = (data || []).map((row) => mapJoinedCartRow(row));
  const enriched = await resolveCartVariantIds(auth.client, mapped);
  return res.json({
    ok: true,
    userId: auth.userId,
    items: enriched
  });
});
cartRouter.post("/", async (req, res) => {
  const parsed = addCartItemSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const auth = req.auth;
  let color = parsed.data.color || "Standard";
  let storage = parsed.data.storage || "";
  let validatedVariantId = null;
  if (parsed.data.variantId) {
    const { data: variantRow, error: vErr } = await auth.client.from("product_variants").select("id, product_id, color, storage, is_active").eq("id", parsed.data.variantId).eq("product_id", parsed.data.productId).eq("is_active", true).maybeSingle();
    if (vErr) {
      return res.status(500).json({ ok: false, error: "Failed to validate selected variant." });
    }
    if (!variantRow) {
      return res.status(400).json({ ok: false, error: "Selected variant is unavailable for this product." });
    }
    validatedVariantId = String(variantRow.id);
    if (variantRow.color) color = String(variantRow.color);
    if (variantRow.storage !== null && variantRow.storage !== void 0) {
      storage = String(variantRow.storage);
    }
  }
  const variantKey = buildVariantKey(parsed.data.productId, color, storage);
  const { data: existing } = await auth.client.from("cart_items").select("id, quantity").eq("user_id", auth.userId).eq("product_id", parsed.data.productId).eq("variant_key", variantKey).maybeSingle();
  if (existing) {
    const nextQty = Math.min(Number(existing.quantity || 0) + parsed.data.quantity, 999);
    const { data: data2, error: error2 } = await auth.client.from("cart_items").update({ quantity: nextQty }).eq("id", existing.id).eq("user_id", auth.userId).select(
      "id, user_id, product_id, variant_key, selected_color, selected_storage, quantity, products(id, slug, name, brand_name, category_slug, image_url, price, original_price, stock_quantity, is_active)"
    ).single();
    if (error2) {
      return res.status(isSchemaMissingError(error2) ? 503 : 400).json({
        ok: false,
        error: error2.message || "Failed to update cart item."
      });
    }
    const baseItem2 = mapJoinedCartRow(data2);
    const [item2] = await resolveCartVariantIds(auth.client, [
      validatedVariantId ? { ...baseItem2, variantId: validatedVariantId } : baseItem2
    ]);
    return res.json({ ok: true, item: item2 });
  }
  const { data, error } = await auth.client.from("cart_items").insert({
    user_id: auth.userId,
    product_id: parsed.data.productId,
    variant_key: variantKey,
    selected_color: color,
    selected_storage: storage,
    quantity: parsed.data.quantity
  }).select(
    "id, user_id, product_id, variant_key, selected_color, selected_storage, quantity, products(id, slug, name, brand_name, category_slug, image_url, price, original_price, stock_quantity, is_active)"
  ).single();
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: isSchemaMissingError(error) ? "Cart table not migrated yet. Run migration 008." : error.message || "Failed to add item to cart."
    });
  }
  const baseItem = mapJoinedCartRow(data);
  const [item] = await resolveCartVariantIds(auth.client, [
    validatedVariantId ? { ...baseItem, variantId: validatedVariantId } : baseItem
  ]);
  return res.status(201).json({ ok: true, item });
});
cartRouter.patch("/:variantKey", async (req, res) => {
  const parsed = updateCartQtySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const auth = req.auth;
  const variantKey = decodeURIComponent(String(req.params.variantKey || "").trim());
  if (!variantKey) {
    return res.status(400).json({ ok: false, error: "Variant key required." });
  }
  if (parsed.data.quantity <= 0) {
    await auth.client.from("cart_items").delete().eq("user_id", auth.userId).eq("variant_key", variantKey);
    return res.json({ ok: true, removed: true });
  }
  const { data, error } = await auth.client.from("cart_items").update({ quantity: parsed.data.quantity }).eq("user_id", auth.userId).eq("variant_key", variantKey).select("id, variant_key, quantity").maybeSingle();
  if (error) return res.status(400).json({ ok: false, error: error.message });
  if (!data) return res.status(404).json({ ok: false, error: "Cart item not found." });
  return res.json({ ok: true, item: data });
});
cartRouter.delete("/:variantKey", async (req, res) => {
  const auth = req.auth;
  const variantKey = decodeURIComponent(String(req.params.variantKey || "").trim());
  const { error } = await auth.client.from("cart_items").delete().eq("user_id", auth.userId).eq("variant_key", variantKey);
  if (error) return res.status(400).json({ ok: false, error: error.message });
  return res.json({ ok: true });
});
cartRouter.delete("/", async (req, res) => {
  const auth = req.auth;
  const { error } = await auth.client.from("cart_items").delete().eq("user_id", auth.userId);
  if (error) return res.status(400).json({ ok: false, error: error.message });
  return res.json({ ok: true });
});

// server/routes/wishlist.ts
import { Router as Router5 } from "express";
import { z as z4 } from "zod";
var wishlistRouter = Router5();
wishlistRouter.use(requireAuth, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  next();
});
var toggleSchema = z4.object({
  productId: z4.string().trim().min(1).max(160)
});
wishlistRouter.get("/", async (req, res) => {
  const auth = req.auth;
  const { data, error } = await auth.client.from("wishlists").select("product_id").eq("user_id", auth.userId).order("created_at", { ascending: false });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? "Wishlist table not migrated yet." : "Failed to load wishlist."
    });
  }
  return res.json({ ok: true, productIds: (data || []).map((row) => String(row.product_id)) });
});
wishlistRouter.post("/toggle", async (req, res) => {
  const parsed = toggleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const auth = req.auth;
  const { productId } = parsed.data;
  const { data: existing } = await auth.client.from("wishlists").select("id").eq("user_id", auth.userId).eq("product_id", productId).maybeSingle();
  if (existing) {
    await auth.client.from("wishlists").delete().eq("id", existing.id).eq("user_id", auth.userId);
    return res.json({ ok: true, saved: false, productId });
  }
  const { error } = await auth.client.from("wishlists").insert({
    user_id: auth.userId,
    product_id: productId
  });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Could not update wishlist."
    });
  }
  return res.status(201).json({ ok: true, saved: true, productId });
});

// server/routes/resellerApplications.ts
import { Router as Router6 } from "express";
var resellerApplicationsRouter = Router6();
resellerApplicationsRouter.use(requireAuth, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  next();
});
function mapApplication(row) {
  return {
    id: row.id,
    userId: row.user_id,
    fullName: String(row.full_name || ""),
    businessName: String(row.business_name || ""),
    email: String(row.email || ""),
    phone: String(row.phone || ""),
    division: String(row.division || ""),
    city: String(row.city || ""),
    address: String(row.address || ""),
    status: String(row.application_status || "pending"),
    adminNote: String(row.admin_note || ""),
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
    createdAt: String(row.created_at || ""),
    updatedAt: String(row.updated_at || "")
  };
}
function pickFirst(...values) {
  for (const val of values) {
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return "";
}
async function loadAuthenticatedPrefill(auth) {
  let profileRow = null;
  let resellerRow = null;
  let applications = [];
  let schemaReady = true;
  let schemaError = "";
  const [profileRes, resellerRes, appsRes] = await Promise.all([
    auth.client.from("profiles").select("*").eq("id", auth.userId).maybeSingle(),
    auth.client.from("reseller_profiles").select("*").eq("user_id", auth.userId).maybeSingle(),
    auth.client.from("reseller_applications").select("*").eq("user_id", auth.userId).order("created_at", { ascending: false })
  ]);
  let profilesMissing = false;
  let appsMissing = false;
  if (profileRes.error) {
    if (isSchemaMissingError(profileRes.error)) {
      profilesMissing = true;
      schemaReady = false;
    }
  } else {
    profileRow = profileRes.data || null;
  }
  if (!resellerRes.error) {
    resellerRow = resellerRes.data || null;
  }
  if (appsRes.error) {
    if (isSchemaMissingError(appsRes.error)) {
      appsMissing = true;
      schemaReady = false;
    }
  } else {
    applications = (appsRes.data || []).map((r) => mapApplication(r));
  }
  if (profilesMissing) {
    schemaError = "Core database tables (migrations 001\u2013008) are not migrated yet. Run supabase/migrations/001 through 008 in order in Supabase SQL Editor.";
  } else if (appsMissing) {
    schemaError = "Reseller applications table not migrated yet. Run supabase/migrations/008_cart_isolation_and_reseller_applications.sql in Supabase SQL Editor.";
  }
  const latestApp = applications[0] || null;
  const meta = auth.userMetadata;
  let savedAddrLine = "";
  let savedAddrCity = "";
  const savedAddresses = profileRow?.saved_addresses;
  if (Array.isArray(savedAddresses) && savedAddresses.length > 0) {
    const def = savedAddresses.find((a) => a && typeof a === "object" && a.isDefault) || savedAddresses[0];
    savedAddrLine = pickFirst(def?.line1, def?.address);
    savedAddrCity = pickFirst(def?.city);
  }
  const email = pickFirst(auth.email, profileRow?.email, latestApp?.email);
  const fullName = pickFirst(profileRow?.full_name, meta.fullName, latestApp?.fullName, email.split("@")[0]);
  const businessName = pickFirst(
    profileRow?.business_name,
    resellerRow?.business_name,
    meta.businessName,
    latestApp?.businessName
  );
  const phone = pickFirst(profileRow?.phone, resellerRow?.phone, meta.phone, latestApp?.phone);
  const division = pickFirst(profileRow?.division, meta.division, latestApp?.division);
  const city = pickFirst(profileRow?.city, resellerRow?.city, meta.city, savedAddrCity, latestApp?.city);
  const address = pickFirst(profileRow?.address, meta.address, savedAddrLine, latestApp?.address);
  const missingFields = [];
  if (!fullName) missingFields.push("fullName");
  if (!businessName) missingFields.push("businessName");
  if (!phone) missingFields.push("phone");
  if (!division) missingFields.push("division");
  if (!city) missingFields.push("city");
  if (!email) missingFields.push("email");
  if (!address) missingFields.push("address");
  return {
    schemaReady,
    schemaError,
    prefill: {
      fullName,
      businessName,
      phone,
      division,
      city,
      email,
      address,
      missingFields,
      source: {
        hasProfileRow: Boolean(profileRow),
        hasResellerRow: Boolean(resellerRow),
        hasAuthMetadata: Boolean(
          meta.fullName || meta.businessName || meta.phone || meta.division || meta.city || meta.address
        )
      }
    },
    latest: latestApp,
    applications
  };
}
resellerApplicationsRouter.get("/prefill", async (req, res) => {
  const auth = req.auth;
  const result = await loadAuthenticatedPrefill(auth);
  return res.json({
    ok: true,
    ...result
  });
});
resellerApplicationsRouter.get("/mine", async (req, res) => {
  const auth = req.auth;
  const { data, error } = await auth.client.from("reseller_applications").select("*").eq("user_id", auth.userId).order("created_at", { ascending: false });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? "Reseller applications table not migrated yet. Run migration 008." : "Failed to load reseller application status."
    });
  }
  const list = (data || []).map((r) => mapApplication(r));
  return res.json({
    ok: true,
    latest: list[0] || null,
    applications: list
  });
});
resellerApplicationsRouter.post("/", async (req, res) => {
  const auth = req.auth;
  if (auth.role === "admin") {
    return res.status(400).json({
      ok: false,
      error: "Administrator accounts cannot submit reseller applications."
    });
  }
  if (auth.role === "reseller" && (auth.resellerStatus === "Active" || auth.resellerStatus === "Verified")) {
    return res.status(409).json({
      ok: false,
      error: "Your account is already an approved reseller."
    });
  }
  const state = await loadAuthenticatedPrefill(auth);
  if (!state.schemaReady) {
    return res.status(503).json({
      ok: false,
      error: state.schemaError || "Reseller applications table not migrated yet. Run migration 008 in Supabase SQL Editor."
    });
  }
  if (state.latest && state.latest.status === "pending") {
    return res.status(409).json({
      ok: false,
      error: "You already have a pending reseller application under review.",
      application: state.latest
    });
  }
  const { prefill } = state;
  if (!prefill.fullName || !prefill.phone || !prefill.email) {
    return res.status(400).json({
      ok: false,
      error: "Your account profile is missing required contact details (Full Name, Phone, or Email). Please update your profile first.",
      missingFields: prefill.missingFields
    });
  }
  const { data, error } = await auth.client.from("reseller_applications").insert({
    user_id: auth.userId,
    full_name: prefill.fullName.slice(0, 120),
    business_name: (prefill.businessName || `${prefill.fullName} Tech`).slice(0, 150),
    email: auth.email,
    phone: prefill.phone.slice(0, 40),
    division: prefill.division.slice(0, 80),
    city: (prefill.city || "Dhaka").slice(0, 80),
    address: prefill.address.slice(0, 400),
    application_status: "pending"
  }).select("*").single();
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.code === "23505" ? "You already have a pending reseller application under review." : isSchemaMissingError(error) ? "Reseller applications table not migrated yet. Run migration 008 in Supabase SQL Editor." : error.message || "Could not submit reseller application."
    });
  }
  return res.status(201).json({
    ok: true,
    application: mapApplication(data)
  });
});

// server/routes/reseller.ts
import { Router as Router7 } from "express";
var resellerRouter = Router7();
resellerRouter.use(requireAuth, requireRole("reseller"));
resellerRouter.get("/profile", async (req, res) => {
  const auth = req.auth;
  const { data, error } = await auth.client.from("reseller_profiles").select("*").eq("user_id", auth.userId).maybeSingle();
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: "Failed to load reseller profile."
    });
  }
  if (!data) {
    return res.status(404).json({ ok: false, error: "Reseller profile not found." });
  }
  return res.json({ ok: true, profile: data });
});
resellerRouter.get("/products", requireActiveReseller, async (req, res) => {
  const auth = req.auth;
  if (!auth.resellerId) {
    return res.json({ ok: true, products: [] });
  }
  const { data: assignments, error: assignErr } = await auth.client.from("reseller_products").select("product_id, custom_wholesale_price, is_enabled").eq("reseller_id", auth.resellerId).eq("is_enabled", true);
  if (assignErr) {
    return res.status(isSchemaMissingError(assignErr) ? 503 : 500).json({
      ok: false,
      error: "Failed to load assigned reseller products."
    });
  }
  if (!assignments || assignments.length === 0) {
    return res.json({ ok: true, products: [] });
  }
  const assignedMap = /* @__PURE__ */ new Map();
  const productIds = [];
  for (const row of assignments) {
    const pid = String(row.product_id || "").trim();
    if (!pid) continue;
    productIds.push(pid);
    assignedMap.set(pid, {
      customPrice: row.custom_wholesale_price !== null && row.custom_wholesale_price !== void 0 ? Number(row.custom_wholesale_price) : null
    });
  }
  if (productIds.length === 0) {
    return res.json({ ok: true, products: [] });
  }
  const { data, error } = await auth.client.from("products").select("*").in("id", productIds).eq("is_active", true).eq("product_status", "Active");
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: "Failed to load reseller catalog."
    });
  }
  const products = (data || []).map((row) => {
    const mapped = mapProductRow(row, { includeResellerPrice: true });
    const entry = assignedMap.get(row.id);
    if (entry && entry.customPrice !== null) {
      mapped.resellerPrice = entry.customPrice;
    }
    return mapped;
  });
  return res.json({ ok: true, products });
});
resellerRouter.get("/sales", requireActiveReseller, async (req, res) => {
  const auth = req.auth;
  let ordersQuery = auth.client.from("orders").select("*, order_items(*), order_tracking_events(*)").eq("order_type", "reseller").order("created_at", { ascending: false });
  if (auth.resellerId) {
    ordersQuery = ordersQuery.eq("reseller_id", auth.resellerId);
  }
  const { data, error } = await ordersQuery;
  if (error) {
    return res.status(500).json({ ok: false, error: "Failed to load reseller orders." });
  }
  return res.json({
    ok: true,
    orders: (data || []).map((row) => mapOrderRow(row, { includeResellerFinancials: true }))
  });
});
resellerRouter.get("/wallet", requireActiveReseller, async (req, res) => {
  const auth = req.auth;
  if (!auth.resellerId) {
    return res.status(403).json({ ok: false, error: "Reseller profile required." });
  }
  const [profileRes, salesRes, txnsRes, withdrawalsRes] = await Promise.all([
    auth.client.from("reseller_profiles").select(
      "id, reseller_code, business_name, available_balance, pending_earnings, total_earnings, reserved_balance, withdrawn_total, total_sales, total_orders, payout_method, payout_account"
    ).eq("id", auth.resellerId).maybeSingle(),
    auth.client.from("reseller_sales").select(
      "id, reseller_id, order_id, gross_sale, wholesale_cost, earning_amount, sale_status, credited_at, created_at, updated_at, orders(order_number, order_status, payment_status)"
    ).eq("reseller_id", auth.resellerId).order("created_at", { ascending: false }).limit(300),
    auth.client.from("wallet_transactions").select("id, reseller_id, reference_id, transaction_type, amount, status, description, created_at").eq("reseller_id", auth.resellerId).order("created_at", { ascending: false }).limit(500),
    auth.client.from("reseller_withdrawal_requests").select(
      "id, withdrawal_number, reseller_id, user_id, amount, status, payout_method, payout_account, note, payment_reference, admin_note, rejection_reason, processed_by, processed_at, created_at, updated_at"
    ).eq("reseller_id", auth.resellerId).order("created_at", { ascending: false }).limit(200)
  ]);
  const queryErrors = [
    { query: "reseller_profiles", error: profileRes.error },
    { query: "reseller_sales", error: salesRes.error },
    { query: "wallet_transactions", error: txnsRes.error },
    { query: "reseller_withdrawal_requests", error: withdrawalsRes.error }
  ].filter((entry) => entry.error);
  if (queryErrors.length > 0) {
    const first = queryErrors[0];
    console.error("[TechVault Reseller Wallet] Failed to load wallet:", {
      failingQueries: queryErrors.map((e) => ({
        query: e.query,
        code: e.error?.code,
        message: e.error?.message,
        details: e.error?.details,
        hint: e.error?.hint
      }))
    });
    return res.status(isSchemaMissingError(first.error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(first.error),
      error: isSchemaMissingError(first.error) ? `Migration 010 schema missing on ${first.query}. Apply 010_reseller_withdrawal_system.sql first.` : "Failed to load reseller wallet."
    });
  }
  if (!profileRes.data) {
    return res.status(404).json({ ok: false, error: "Reseller profile not found." });
  }
  const p = profileRes.data;
  return res.json({
    ok: true,
    schemaVersion: "010",
    wallet: {
      resellerId: p.id,
      resellerCode: p.reseller_code || "",
      businessName: p.business_name || "",
      availableBalance: Number(p.available_balance || 0),
      pendingEarnings: Number(p.pending_earnings || 0),
      totalEarnings: Number(p.total_earnings || 0),
      reservedBalance: Number(p.reserved_balance || 0),
      withdrawnTotal: Number(p.withdrawn_total || 0),
      totalSales: Number(p.total_sales || 0),
      totalOrders: Number(p.total_orders || 0),
      payoutMethod: p.payout_method || "bKash",
      payoutAccount: p.payout_account || ""
    },
    features: {
      withdrawalsEnabled: true,
      reservedCommissionEnabled: false,
      twoStepPayoutConfirmationEnabled: false
    },
    sales: (salesRes.data || []).map(mapResellerSaleRow),
    withdrawals: (withdrawalsRes.data || []).map(mapWithdrawalRequestRow),
    transactions: (txnsRes.data || []).map(mapWalletTransactionRow)
  });
});
resellerRouter.get("/withdrawals", requireActiveReseller, async (req, res) => {
  const auth = req.auth;
  if (!auth.resellerId) {
    return res.status(403).json({ ok: false, error: "Reseller profile required." });
  }
  const { data, error } = await auth.client.from("reseller_withdrawal_requests").select(
    "id, withdrawal_number, reseller_id, user_id, amount, status, payout_method, payout_account, note, payment_reference, admin_note, rejection_reason, processed_by, processed_at, created_at, updated_at"
  ).eq("reseller_id", auth.resellerId).order("created_at", { ascending: false }).limit(200);
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: isSchemaMissingError(error) ? "Withdrawal requests table missing. Apply migration 010_reseller_withdrawal_system.sql." : "Failed to load withdrawal requests."
    });
  }
  return res.json({
    ok: true,
    withdrawals: (data || []).map(mapWithdrawalRequestRow)
  });
});
resellerRouter.post("/withdrawals", requireActiveReseller, async (req, res) => {
  const parsed = withdrawalRequestCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const auth = req.auth;
  if (!auth.resellerId) {
    return res.status(403).json({ ok: false, error: "Reseller profile required." });
  }
  const { data, error } = await auth.client.rpc("create_reseller_withdrawal_request_atomic", {
    p_amount: parsed.data.amount,
    p_payout_method: parsed.data.payoutMethod,
    p_payout_account: parsed.data.payoutAccount,
    p_note: parsed.data.note || "",
    p_idempotency_key: parsed.data.idempotencyKey
  });
  if (error) {
    console.error("[TechVault Reseller Withdrawal] RPC error:", {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint
    });
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: error.message || "Failed to submit withdrawal request."
    });
  }
  const result = data || {};
  return res.status(result.idempotent_replay ? 200 : 201).json({
    ok: true,
    idempotentReplay: Boolean(result.idempotent_replay),
    withdrawal: result.request ? mapWithdrawalRequestRow(result.request) : null,
    availableBalance: Number(result.availableBalance ?? 0),
    reservedBalance: Number(result.reservedBalance ?? 0),
    withdrawnTotal: Number(result.withdrawnTotal ?? 0)
  });
});
resellerRouter.get("/earnings", requireActiveReseller, async (req, res) => {
  const auth = req.auth;
  if (!auth.resellerId) {
    return res.status(403).json({ ok: false, error: "Reseller profile required." });
  }
  const [profileRes, salesRes, txnsRes] = await Promise.all([
    auth.client.from("reseller_profiles").select("available_balance, pending_earnings, total_earnings, total_sales, total_orders").eq("id", auth.resellerId).maybeSingle(),
    auth.client.from("reseller_sales").select(
      "id, reseller_id, order_id, gross_sale, wholesale_cost, earning_amount, sale_status, credited_at, created_at, updated_at, orders(order_number, order_status, payment_status)"
    ).eq("reseller_id", auth.resellerId).order("created_at", { ascending: false }),
    auth.client.from("wallet_transactions").select("id, reseller_id, reference_id, transaction_type, amount, status, description, created_at").eq("reseller_id", auth.resellerId).order("created_at", { ascending: false })
  ]);
  if (profileRes.error || salesRes.error || txnsRes.error) {
    const firstErr = profileRes.error || salesRes.error || txnsRes.error;
    console.error("[TechVault Reseller Earnings] Failed to load earnings:", {
      code: firstErr?.code,
      message: firstErr?.message,
      details: firstErr?.details,
      hint: firstErr?.hint
    });
    return res.status(isSchemaMissingError(firstErr) ? 503 : 500).json({
      ok: false,
      error: "Failed to load earnings."
    });
  }
  const p = profileRes.data;
  return res.json({
    ok: true,
    schemaVersion: "001_008",
    balances: p ? {
      availableBalance: Number(p.available_balance || 0),
      pendingEarnings: Number(p.pending_earnings || 0),
      totalEarnings: Number(p.total_earnings || 0),
      totalSales: Number(p.total_sales || 0),
      totalOrders: Number(p.total_orders || 0)
    } : null,
    sales: (salesRes.data || []).map(mapResellerSaleRow),
    transactions: (txnsRes.data || []).map(mapWalletTransactionRow)
  });
});
resellerRouter.post("/orders", requireActiveReseller, async (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const auth = req.auth;
  const idempotencyKey = extractValidIdempotencyKey(
    parsed.data.idempotencyKey,
    req.headers["idempotency-key"]
  );
  if (!idempotencyKey) {
    return res.status(400).json({
      ok: false,
      error: "A valid idempotencyKey (8-128 chars) or Idempotency-Key header is required."
    });
  }
  const resolvedItems = await resolveOrderItemsWithVariants(auth.client, parsed.data.items, {
    includeSellingPrice: true
  });
  if (!resolvedItems.ok) {
    return res.status(resolvedItems.status).json({ ok: false, error: resolvedItems.error });
  }
  const deliveryZoneId = await resolveDeliveryZoneId(
    auth.client,
    parsed.data.deliveryZoneId,
    parsed.data.deliveryMethod || "Nationwide Insured Courier"
  );
  if (!deliveryZoneId) {
    return res.status(400).json({ ok: false, error: "No active delivery zone found for the selected delivery method." });
  }
  const payload = {
    order_type: "reseller",
    idempotency_key: idempotencyKey,
    delivery_zone_id: deliveryZoneId,
    customer_name: parsed.data.customerName,
    customer_email: parsed.data.email || "",
    customer_phone: parsed.data.phone,
    shipping_address: parsed.data.address,
    delivery_method: parsed.data.deliveryMethod || "Nationwide Insured Courier",
    payment_method: parsed.data.paymentMethod || "Cash on Delivery",
    items: resolvedItems.items
  };
  const { data, error } = await auth.client.rpc("create_order_atomic", { p_payload: payload });
  if (error) {
    return res.status(400).json({ ok: false, error: error.message || "Reseller order failed." });
  }
  const isReplay = Boolean(data?.idempotent_replay);
  return res.status(isReplay ? 200 : 201).json({
    ok: true,
    idempotentReplay: isReplay,
    order: data
  });
});

// server/routes/admin.ts
import crypto2 from "node:crypto";
import { Router as Router8 } from "express";

// server/audit.ts
var REDACTED_KEYS = /* @__PURE__ */ new Set([
  "password",
  "token",
  "access_token",
  "refresh_token",
  "secret",
  "apikey",
  "api_key",
  "authorization",
  "service_role_key"
]);
function sanitizeMetadata(input) {
  if (!input || typeof input !== "object") return {};
  const clean = {};
  for (const [key, value] of Object.entries(input)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) continue;
    if (typeof value === "string" && value.length > 500) {
      clean[key] = value.slice(0, 500);
    } else if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      clean[key] = value.slice(0, 20);
    }
  }
  return clean;
}
async function logAdminAction(req, action, target, description, metadata, targetType, targetId) {
  const auth = req.auth;
  if (!auth?.client || !auth.userId) return;
  try {
    const safeMeta = sanitizeMetadata(metadata);
    const { error } = await auth.client.from("activity_logs").insert({
      actor_id: auth.userId,
      actor_name: auth.fullName || auth.email || "Admin",
      actor_role: auth.role || "admin",
      action: action.slice(0, 120),
      target: target.slice(0, 200),
      description: description.slice(0, 500),
      target_type: (targetType || "").slice(0, 60),
      target_id: (targetId || "").slice(0, 120),
      metadata: safeMeta
    });
    if (error && String(error.message || "").includes("column")) {
      await auth.client.from("activity_logs").insert({
        actor_id: auth.userId,
        actor_name: auth.fullName || auth.email || "Admin",
        actor_role: auth.role || "admin",
        action: action.slice(0, 120),
        target: target.slice(0, 200),
        metadata: { ...safeMeta, description: description.slice(0, 500) }
      });
    }
  } catch {
  }
}

// server/routes/admin.ts
var adminRouter = Router8();
adminRouter.use(requireAuth, requireRole("admin"));
function sanitizeSearch(raw) {
  return String(raw || "").trim().replace(/[%_,()]/g, "").slice(0, 100);
}
async function getLowStockThreshold(client) {
  const { data } = await client.from("site_settings").select("value").eq("key", "inventory_config").maybeSingle();
  const raw = Number(data?.value?.lowStockThreshold);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 1e4) {
    return Math.floor(raw);
  }
  return 10;
}
async function getWalletConfig(client) {
  const { data } = await client.from("site_settings").select("value").eq("key", "reseller_wallet_config").maybeSingle();
  const val = data?.value || {};
  const days = Number(val.returnPeriodDays);
  const minAmt = Number(val.minWithdrawalAmount);
  return {
    commissionSettlementMode: String(val.commissionSettlementMode || "option_b_reserved"),
    returnPeriodDays: Number.isFinite(days) && days >= 0 && days <= 365 ? Math.floor(days) : 7,
    minWithdrawalAmount: Number.isFinite(minAmt) && minAmt >= 0 ? minAmt : 100
  };
}
async function resolveOrderDbId(client, orderIdOrNumber) {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderIdOrNumber);
  if (isUuid) return orderIdOrNumber;
  const { data: found } = await client.from("orders").select("id").eq("order_number", orderIdOrNumber).maybeSingle();
  return found?.id || null;
}
adminRouter.get("/overview", async (req, res) => {
  const client = req.auth.client;
  const [ordersRes, productsRes, usersRes, resellersRes, reviewsRes, ticketsRes, lowStockThreshold] = await Promise.all([
    client.from("orders").select("order_status, total_amount, delivery_fee, refund_amount"),
    client.from("products").select("id, stock_quantity, is_active"),
    client.from("profiles").select("id, role"),
    client.from("reseller_profiles").select("id, reseller_status, total_earnings"),
    client.from("reviews").select("id, review_status"),
    client.from("support_tickets").select("id, status"),
    getLowStockThreshold(client)
  ]);
  const firstErr = ordersRes.error || productsRes.error;
  if (firstErr) {
    return res.status(isSchemaMissingError(firstErr) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(firstErr) ? "Database schema not migrated yet." : "Failed to load overview."
    });
  }
  const orders = ordersRes.data || [];
  const totalRevenue = orders.filter((o) => !["Cancelled", "Refunded"].includes(o.order_status)).reduce((s, o) => s + Number(o.total_amount || 0), 0);
  return res.json({
    ok: true,
    metrics: {
      totalRevenue,
      totalOrders: orders.length,
      deliveredOrders: orders.filter((o) => o.order_status === "Delivered").length,
      pendingOrders: orders.filter((o) => ["Order Placed", "Order Confirmed", "Processing"].includes(o.order_status)).length,
      totalProducts: (productsRes.data || []).length,
      lowStockThreshold,
      lowStockProducts: (productsRes.data || []).filter((p) => Number(p.stock_quantity) > 0 && Number(p.stock_quantity) <= lowStockThreshold).length,
      outOfStockProducts: (productsRes.data || []).filter((p) => Number(p.stock_quantity) <= 0).length,
      totalCustomers: (usersRes.data || []).filter((u) => u.role === "customer").length,
      totalResellers: (resellersRes.data || []).length,
      pendingReviews: (reviewsRes.data || []).filter((r) => r.review_status === "Pending").length,
      openTickets: (ticketsRes.data || []).filter((t) => t.status === "Open").length
    }
  });
});
adminRouter.post("/uploads", async (req, res) => {
  const parsed = imageUploadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  try {
    const uploaded = await handleAdminImageUpload(
      req.auth.client,
      parsed.data.dataUrl,
      parsed.data.folder
    );
    await logAdminAction(
      req,
      "upload_media",
      uploaded.publicId || parsed.data.folder,
      `Uploaded ${parsed.data.folder} image (${uploaded.provider}, ${Math.round(uploaded.size / 1024)} KB)`,
      { folder: parsed.data.folder, provider: uploaded.provider, mimeType: uploaded.mimeType, size: uploaded.size },
      "media",
      uploaded.publicId
    );
    return res.status(201).json({ ok: true, image: uploaded });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Image upload failed."
    });
  }
});
adminRouter.get("/products", async (req, res) => {
  const hasPaging = req.query.page !== void 0 || req.query.pageSize !== void 0;
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const pageSize = Math.min(Math.max(1, Math.floor(Number(req.query.pageSize) || 10)), 100);
  const search = sanitizeSearch(req.query.search);
  const filter = String(req.query.filter || "all").trim().toLowerCase();
  let query = req.auth.client.from("products").select("*, product_images(*)", { count: "exact" }).order("created_at", { ascending: false });
  const lowStockThreshold = await getLowStockThreshold(req.auth.client);
  if (search) {
    query = query.or(`name.ilike.%${search}%,brand_name.ilike.%${search}%,sku.ilike.%${search}%,category_slug.ilike.%${search}%`);
  }
  if (filter === "visible") query = query.eq("is_active", true);
  if (filter === "hidden") query = query.eq("is_active", false);
  if (filter === "in_stock") query = query.gt("stock_quantity", 0);
  if (filter === "low") query = query.gt("stock_quantity", 0).lte("stock_quantity", lowStockThreshold);
  if (filter === "out") query = query.lte("stock_quantity", 0);
  if (hasPaging) {
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    query = query.range(from, to);
  }
  const { data, error, count } = await query;
  if (error) {
    console.error("[TechVault Admin Products] Failed to load products:", {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
      page,
      pageSize,
      filter
    });
    const schemaMissing = isSchemaMissingError(error);
    const permissionDenied = isPermissionDeniedError(error);
    const status = schemaMissing ? 503 : permissionDenied ? 403 : 500;
    return res.status(status).json({
      ok: false,
      schemaReady: !schemaMissing,
      error: schemaMissing ? "Products schema is missing required table or column. Run migration 012." : permissionDenied ? "Database permission denied while loading products." : "Failed to load products."
    });
  }
  const total = count ?? (data || []).length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const products = (data || []).map((row) => {
    const mapped = mapProductRow(row, { includeResellerPrice: true });
    const images = Array.isArray(row.product_images) ? [...row.product_images].sort((a, b) => Number(a.display_order || 0) - Number(b.display_order || 0)) : [];
    return { ...mapped, images };
  });
  return res.json({
    ok: true,
    products,
    items: products,
    total,
    page,
    pageSize,
    totalPages
  });
});
adminRouter.post("/products", async (req, res) => {
  const parsed = productUpsertSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const p = parsed.data;
  const slug = (p.slug || p.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `product-${Date.now()}`;
  const id = p.id || `p-${Date.now()}`;
  const originalPrice = p.originalPrice ?? p.price;
  const discountPercent = originalPrice > p.price ? Math.round((originalPrice - p.price) / originalPrice * 100) : 0;
  const insertPayload = {
    id,
    slug,
    sku: p.sku || `TV-${p.category.slice(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
    name: p.name,
    brand_id: p.brand.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    brand_name: p.brand,
    category_slug: p.category,
    subcategory: p.subcategory || "",
    description: p.description || "",
    price: p.price,
    original_price: originalPrice,
    reseller_price: p.resellerPrice ?? Math.round(p.price * 0.9),
    discount_percent: discountPercent,
    stock_quantity: p.stock,
    badge: p.badge || "",
    visual_type: p.visualType || "phone",
    image_url: p.image || "",
    colors: p.colors || ["Black", "Silver"],
    storage_options: p.storage || ["Standard"],
    specifications: p.specifications || {},
    is_active: p.isActive !== false,
    is_featured: Boolean(p.featured),
    is_trending: Boolean(p.trending),
    is_new_arrival: Boolean(p.newArrival),
    is_best_selling: Boolean(p.bestSelling),
    is_flash_sale: Boolean(p.flashSale),
    online_exclusive: Boolean(p.onlineExclusive),
    is_preorder: Boolean(p.preOrder),
    product_status: p.stock > 0 ? "Active" : "Out of Stock"
  };
  const { data, error } = await req.auth.client.from("products").insert(insertPayload).select("*").single();
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({ ok: false, error: error.message });
  }
  const galleryInput = Array.isArray(req.body?.images) ? req.body.images : [];
  if (galleryInput.length > 0) {
    const validRows = galleryInput.slice(0, 12).map((img, idx) => ({
      product_id: data.id,
      image_url: String(img.url || img.imageUrl || ""),
      alt_text: String(img.altText || p.name).slice(0, 200),
      provider: ["local", "supabase", "cloudinary", "external"].includes(String(img.provider)) ? String(img.provider) : "supabase",
      public_id: String(img.publicId || "").slice(0, 300),
      display_order: idx,
      is_primary: Boolean(img.isPrimary) || idx === 0 && !galleryInput.some((g) => g.isPrimary),
      mime_type: String(img.mimeType || "").slice(0, 60),
      file_size: Math.max(0, Math.floor(Number(img.size || img.fileSize || 0))),
      uploaded_by: req.auth.userId
    })).filter((r) => r.image_url.length > 4);
    if (validRows.length > 0) {
      const { error: imgErr } = await req.auth.client.from("product_images").insert(validRows);
      if (!imgErr) {
        const primary = validRows.find((r) => r.is_primary) || validRows[0];
        if (primary && !data.image_url) {
          await req.auth.client.from("products").update({ image_url: primary.image_url }).eq("id", data.id);
          data.image_url = primary.image_url;
        }
      }
    }
  }
  await logAdminAction(
    req,
    "create_product",
    data.name,
    `Created product "${data.name}" (price: ${p.price}, stock: ${p.stock})`,
    { productId: data.id, price: p.price, resellerPrice: data.reseller_price, stock: p.stock },
    "product",
    data.id
  );
  return res.status(201).json({ ok: true, product: mapProductRow(data, { includeResellerPrice: true }) });
});
adminRouter.patch("/products/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  if (!id) return res.status(400).json({ ok: false, error: "Product ID is required." });
  const parsed = productPatchSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const p = parsed.data;
  const { data: existing, error: fetchErr } = await req.auth.client.from("products").select("*").eq("id", id).maybeSingle();
  if (fetchErr) {
    return res.status(isSchemaMissingError(fetchErr) ? 503 : 500).json({ ok: false, error: "Failed to load product." });
  }
  if (!existing) {
    return res.status(404).json({ ok: false, error: "Product not found." });
  }
  const patch = {};
  if (p.name !== void 0) patch.name = p.name;
  if (p.slug !== void 0) {
    const safeSlug = p.slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!safeSlug) return res.status(400).json({ ok: false, error: "Invalid product slug." });
    patch.slug = safeSlug;
  }
  if (p.sku !== void 0) patch.sku = p.sku;
  if (p.price !== void 0) patch.price = p.price;
  if (p.originalPrice !== void 0) patch.original_price = p.originalPrice;
  if (p.resellerPrice !== void 0) patch.reseller_price = p.resellerPrice;
  if (p.isActive !== void 0) patch.is_active = p.isActive;
  if (p.productStatus !== void 0) patch.product_status = p.productStatus;
  if (p.category !== void 0) patch.category_slug = p.category;
  if (p.subcategory !== void 0) patch.subcategory = p.subcategory;
  if (p.brand !== void 0) {
    patch.brand_name = p.brand;
    patch.brand_id = p.brand.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  }
  if (p.badge !== void 0) patch.badge = p.badge;
  if (p.visualType !== void 0) patch.visual_type = p.visualType;
  if (p.description !== void 0) patch.description = p.description;
  if (p.image !== void 0) patch.image_url = p.image;
  if (p.colors !== void 0) patch.colors = p.colors;
  if (p.storage !== void 0) patch.storage_options = p.storage;
  if (p.specifications !== void 0) patch.specifications = p.specifications;
  if (p.featured !== void 0) patch.is_featured = p.featured;
  if (p.trending !== void 0) patch.is_trending = p.trending;
  if (p.newArrival !== void 0) patch.is_new_arrival = p.newArrival;
  if (p.bestSelling !== void 0) patch.is_best_selling = p.bestSelling;
  if (p.flashSale !== void 0) patch.is_flash_sale = p.flashSale;
  if (p.onlineExclusive !== void 0) patch.online_exclusive = p.onlineExclusive;
  if (p.preOrder !== void 0) patch.is_preorder = p.preOrder;
  if (p.price !== void 0 || p.originalPrice !== void 0) {
    const nextPrice = p.price !== void 0 ? p.price : Number(existing.price || 0);
    const nextOriginalPrice = p.originalPrice !== void 0 ? p.originalPrice : Number(existing.original_price ?? nextPrice);
    patch.discount_percent = nextOriginalPrice > nextPrice ? Math.round((nextOriginalPrice - nextPrice) / nextOriginalPrice * 100) : 0;
  }
  const hasStockEdit = p.stock !== void 0;
  if (hasStockEdit) {
    const reason = (p.stockReason || "Updated via product editor").trim().slice(0, 300);
    const { error: stockErr } = await req.auth.client.rpc("adjust_inventory_atomic", {
      p_product_id: id,
      p_variant_id: null,
      p_new_stock: p.stock,
      p_reason: reason
    });
    if (stockErr) {
      return res.status(400).json({ ok: false, error: stockErr.message || "Stock adjustment failed." });
    }
  }
  let data = existing;
  if (Object.keys(patch).length > 0) {
    const updateRes = await req.auth.client.from("products").update(patch).eq("id", id).select("*").single();
    if (updateRes.error) return res.status(400).json({ ok: false, error: updateRes.error.message });
    data = updateRes.data;
  } else if (hasStockEdit) {
    const refetchRes = await req.auth.client.from("products").select("*").eq("id", id).single();
    if (refetchRes.error) return res.status(404).json({ ok: false, error: refetchRes.error.message });
    data = refetchRes.data;
  }
  const changedFields = [...Object.keys(patch), ...hasStockEdit ? ["stock_quantity"] : []];
  await logAdminAction(
    req,
    "update_product",
    data.name,
    `Updated product "${data.name}" fields: ${changedFields.join(", ") || "none"}`,
    { productId: id, changedFields, price: data.price, stock: data.stock_quantity },
    "product",
    id
  );
  return res.json({ ok: true, product: mapProductRow(data, { includeResellerPrice: true }) });
});
adminRouter.get("/inventory/config", async (req, res) => {
  const threshold = await getLowStockThreshold(req.auth.client);
  return res.json({ ok: true, config: { lowStockThreshold: threshold } });
});
adminRouter.put("/inventory/config", async (req, res) => {
  const parsed = inventoryConfigSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const { data, error } = await req.auth.client.from("site_settings").upsert({
    key: "inventory_config",
    value: { lowStockThreshold: parsed.data.lowStockThreshold },
    is_public: false
  }).select("*").single();
  if (error) return res.status(400).json({ ok: false, error: error.message });
  await logAdminAction(
    req,
    "update_inventory_config",
    "inventory_config",
    `Updated low-stock threshold to ${parsed.data.lowStockThreshold}`,
    { lowStockThreshold: parsed.data.lowStockThreshold },
    "setting",
    "inventory_config"
  );
  return res.json({ ok: true, config: data.value });
});
adminRouter.get("/inventory", async (req, res) => {
  const client = req.auth.client;
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const pageSize = Math.min(Math.max(1, Math.floor(Number(req.query.pageSize) || 12)), 100);
  const search = sanitizeSearch(req.query.search).toLowerCase();
  const filter = String(req.query.filter || "all").trim().toLowerCase();
  const [productsRes, variantsRes, openOrdersRes, lowStockThreshold] = await Promise.all([
    client.from("products").select("id, sku, name, brand_name, category_slug, stock_quantity, price, reseller_price, image_url, is_active, product_status, updated_at, created_at").order("updated_at", { ascending: false }),
    client.from("product_variants").select("id, product_id, sku, color, storage, price_override, reseller_price_override, stock_quantity, is_active, created_at").order("created_at", { ascending: true }),
    client.from("orders").select("id, order_status, order_items(product_id, variant_id, quantity, returned_quantity)").in("order_status", ["Order Placed", "Order Confirmed", "Processing", "Ready to Ship"]),
    getLowStockThreshold(client)
  ]);
  const firstErr = productsRes.error || variantsRes.error || openOrdersRes.error;
  if (firstErr) {
    const failedQuery = productsRes.error ? "products" : variantsRes.error ? "product_variants" : "open_orders_reserved";
    console.error("[TechVault Admin Inventory] Failed to load inventory:", {
      failedQuery,
      code: firstErr.code,
      message: firstErr.message,
      details: firstErr.details,
      hint: firstErr.hint
    });
    const schemaMissing = isSchemaMissingError(firstErr);
    const permissionDenied = isPermissionDeniedError(firstErr);
    const status = schemaMissing ? 503 : permissionDenied ? 403 : 500;
    return res.status(status).json({
      ok: false,
      schemaReady: !schemaMissing,
      error: schemaMissing ? "Inventory schema is missing required table or column. Run migration 012." : permissionDenied ? `Database permission denied while reading ${failedQuery}.` : "Failed to load inventory."
    });
  }
  const reservedByProduct = /* @__PURE__ */ new Map();
  const reservedByVariant = /* @__PURE__ */ new Map();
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
  const variantsByProduct = /* @__PURE__ */ new Map();
  for (const v of variantsRes.data || []) {
    const vReserved = reservedByVariant.get(v.id) || 0;
    const vStock = Number(v.stock_quantity ?? 0);
    const list = variantsByProduct.get(v.product_id) || [];
    list.push({
      id: v.id,
      productId: v.product_id,
      sku: v.sku || "",
      color: v.color || "",
      storage: v.storage || "",
      label: [v.color, v.storage].filter(Boolean).join(" / ") || v.sku || "Variant",
      priceOverride: v.price_override !== null ? Number(v.price_override) : null,
      resellerPriceOverride: v.reseller_price_override !== null ? Number(v.reseller_price_override) : null,
      stock: vStock,
      reservedStock: vReserved,
      availableStock: Math.max(0, vStock),
      isActive: v.is_active !== false,
      status: vStock <= 0 ? "Out of Stock" : vStock <= lowStockThreshold ? "Low Stock" : "In Stock"
    });
    variantsByProduct.set(v.product_id, list);
  }
  const allItems = (productsRes.data || []).map((p) => {
    const allVariants = variantsByProduct.get(p.id) || [];
    const activeVariants = allVariants.filter((v) => v.isActive !== false);
    const hasVariants = activeVariants.length > 0;
    const currentStock = hasVariants ? activeVariants.reduce((sum, v) => sum + Number(v.stock || 0), 0) : Number(p.stock_quantity ?? 0);
    const reservedStock = reservedByProduct.get(p.id) || 0;
    const availableStock = Math.max(0, currentStock);
    const stockStatus = currentStock <= 0 ? "Out of Stock" : currentStock <= lowStockThreshold ? "Low Stock" : "In Stock";
    return {
      id: p.id,
      sku: p.sku || "",
      name: p.name,
      brand: p.brand_name || "",
      category: p.category_slug || "",
      image: p.image_url || "",
      price: Number(p.price || 0),
      resellerPrice: Number(p.reseller_price || 0),
      isActive: p.is_active !== false,
      productStatus: p.product_status || "Active",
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
      lastStockUpdate: p.updated_at || p.created_at || null
    };
  });
  const summary = {
    totalProducts: allItems.length,
    inStockCount: allItems.filter((i) => i.currentStock > 0).length,
    lowStockCount: allItems.filter((i) => i.lowStock).length,
    outOfStockCount: allItems.filter((i) => i.outOfStock).length,
    variantProductCount: allItems.filter((i) => i.hasVariants).length,
    totalUnitsOnHand: allItems.reduce((s, i) => s + i.currentStock, 0),
    totalReservedUnits: allItems.reduce((s, i) => s + i.reservedStock, 0)
  };
  let filtered = allItems;
  if (search) {
    filtered = filtered.filter((i) => {
      const variantMatch = i.variants.some(
        (v) => String(v.sku || "").toLowerCase().includes(search) || String(v.label || "").toLowerCase().includes(search)
      );
      return i.name.toLowerCase().includes(search) || i.sku.toLowerCase().includes(search) || i.brand.toLowerCase().includes(search) || i.category.toLowerCase().includes(search) || variantMatch;
    });
  }
  if (filter === "in_stock") filtered = filtered.filter((i) => i.currentStock > 0);
  else if (filter === "low") filtered = filtered.filter((i) => i.lowStock);
  else if (filter === "out") filtered = filtered.filter((i) => i.outOfStock);
  else if (filter === "variants") filtered = filtered.filter((i) => i.hasVariants);
  else if (filter === "visible") filtered = filtered.filter((i) => i.isActive);
  else if (filter === "hidden") filtered = filtered.filter((i) => !i.isActive);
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
    totalPages
  });
});
adminRouter.post("/inventory/adjust", async (req, res) => {
  const parsed = inventoryAdjustSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const { data, error } = await req.auth.client.rpc("adjust_inventory_atomic", {
    p_product_id: parsed.data.productId,
    p_variant_id: parsed.data.variantId || null,
    p_new_stock: parsed.data.newStock,
    p_reason: parsed.data.reason
  });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to adjust inventory."
    });
  }
  return res.json({ ok: true, result: data });
});
adminRouter.post("/inventory/variants", async (req, res) => {
  const parsed = variantSaveSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const { data, error } = await req.auth.client.rpc("save_product_variant_atomic", {
    p_product_id: parsed.data.productId,
    p_variant_id: parsed.data.variantId || null,
    p_sku: parsed.data.sku || null,
    p_color: parsed.data.color || "",
    p_storage: parsed.data.storage || "",
    p_price_override: parsed.data.priceOverride ?? null,
    p_reseller_price_override: parsed.data.resellerPriceOverride ?? null,
    p_stock_quantity: parsed.data.stockQuantity,
    p_is_active: parsed.data.isActive !== false,
    p_reason: parsed.data.reason || "Variant created/updated by admin"
  });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to save variant."
    });
  }
  return res.status(parsed.data.variantId ? 200 : 201).json({ ok: true, result: data });
});
adminRouter.patch("/inventory/variants/:variantId", async (req, res) => {
  const variantId = String(req.params.variantId || "").trim();
  const parsed = variantSaveSchema.safeParse({ ...req.body, variantId });
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const { data, error } = await req.auth.client.rpc("save_product_variant_atomic", {
    p_product_id: parsed.data.productId,
    p_variant_id: variantId,
    p_sku: parsed.data.sku || null,
    p_color: parsed.data.color || "",
    p_storage: parsed.data.storage || "",
    p_price_override: parsed.data.priceOverride ?? null,
    p_reseller_price_override: parsed.data.resellerPriceOverride ?? null,
    p_stock_quantity: parsed.data.stockQuantity,
    p_is_active: parsed.data.isActive !== false,
    p_reason: parsed.data.reason || "Variant updated by admin"
  });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to update variant."
    });
  }
  return res.json({ ok: true, result: data });
});
adminRouter.get("/inventory/history", async (req, res) => {
  const productId = String(req.query.productId || "").trim();
  const variantId = String(req.query.variantId || "").trim();
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 100), 300);
  let query = req.auth.client.from("inventory_transactions").select("*, products(name, sku), product_variants(sku, color, storage)").order("created_at", { ascending: false }).limit(limit);
  if (productId) query = query.eq("product_id", productId);
  if (variantId) query = query.eq("variant_id", variantId);
  const { data, error } = await query;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: isSchemaMissingError(error) ? "Inventory history table not migrated yet. Run migration 012." : "Failed to load inventory history."
    });
  }
  return res.json({ ok: true, transactions: (data || []).map(mapInventoryTransactionRow) });
});
adminRouter.delete("/products/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  const { data: existing } = await req.auth.client.from("products").select("id, name, product_images(provider, public_id)").eq("id", id).maybeSingle();
  const { error } = await req.auth.client.from("products").delete().eq("id", id);
  if (error) return res.status(400).json({ ok: false, error: error.message });
  if (existing && Array.isArray(existing.product_images)) {
    for (const img of existing.product_images) {
      if (img.public_id) {
        await deleteStoredImage(req.auth.client, img.provider, img.public_id);
      }
    }
  }
  await logAdminAction(
    req,
    "delete_product",
    existing?.name || id,
    `Deleted product "${existing?.name || id}"`,
    { productId: id },
    "product",
    id
  );
  return res.json({ ok: true });
});
adminRouter.get("/products/:id/images", async (req, res) => {
  const productId = String(req.params.id || "").trim();
  const { data, error } = await req.auth.client.from("product_images").select("*").eq("product_id", productId).order("display_order", { ascending: true });
  if (error) return res.status(500).json({ ok: false, error: "Failed to load product images." });
  return res.json({ ok: true, images: data || [] });
});
adminRouter.post("/products/:id/images", async (req, res) => {
  const productId = String(req.params.id || "").trim();
  const parsed = productImageAttachSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const { count } = await req.auth.client.from("product_images").select("id", { count: "exact", head: true }).eq("product_id", productId);
  const shouldBePrimary = parsed.data.isPrimary || (count || 0) === 0;
  if (shouldBePrimary) {
    await req.auth.client.from("product_images").update({ is_primary: false }).eq("product_id", productId);
  }
  const { data, error } = await req.auth.client.from("product_images").insert({
    product_id: productId,
    image_url: parsed.data.url,
    alt_text: parsed.data.altText,
    provider: parsed.data.provider,
    public_id: parsed.data.publicId,
    is_primary: shouldBePrimary,
    mime_type: parsed.data.mimeType,
    file_size: parsed.data.fileSize,
    display_order: count || 0,
    uploaded_by: req.auth.userId
  }).select("*").single();
  if (error) return res.status(400).json({ ok: false, error: error.message });
  if (shouldBePrimary) {
    await req.auth.client.from("products").update({ image_url: parsed.data.url }).eq("id", productId);
  }
  await logAdminAction(
    req,
    "add_product_image",
    productId,
    `Added image to product ${productId}${shouldBePrimary ? " (set as primary)" : ""}`,
    { imageId: data.id, provider: parsed.data.provider, isPrimary: shouldBePrimary },
    "product_image",
    data.id
  );
  return res.status(201).json({ ok: true, image: data });
});
adminRouter.patch("/products/:id/images/:imageId/primary", async (req, res) => {
  const productId = String(req.params.id || "").trim();
  const imageId = String(req.params.imageId || "").trim();
  await req.auth.client.from("product_images").update({ is_primary: false }).eq("product_id", productId);
  const { data, error } = await req.auth.client.from("product_images").update({ is_primary: true }).eq("id", imageId).eq("product_id", productId).select("*").single();
  if (error) return res.status(400).json({ ok: false, error: error.message });
  await req.auth.client.from("products").update({ image_url: data.image_url }).eq("id", productId);
  await logAdminAction(
    req,
    "set_primary_product_image",
    productId,
    `Set primary image for product ${productId}`,
    { imageId },
    "product_image",
    imageId
  );
  return res.json({ ok: true, image: data });
});
adminRouter.delete("/products/:id/images/:imageId", async (req, res) => {
  const productId = String(req.params.id || "").trim();
  const imageId = String(req.params.imageId || "").trim();
  const { data: existing } = await req.auth.client.from("product_images").select("*").eq("id", imageId).eq("product_id", productId).maybeSingle();
  if (!existing) return res.status(404).json({ ok: false, error: "Image not found." });
  const { error } = await req.auth.client.from("product_images").delete().eq("id", imageId).eq("product_id", productId);
  if (error) return res.status(400).json({ ok: false, error: error.message });
  if (existing.public_id) {
    await deleteStoredImage(req.auth.client, existing.provider, existing.public_id);
  }
  if (existing.is_primary) {
    const { data: nextImg } = await req.auth.client.from("product_images").select("*").eq("product_id", productId).order("display_order", { ascending: true }).limit(1).maybeSingle();
    if (nextImg) {
      await req.auth.client.from("product_images").update({ is_primary: true }).eq("id", nextImg.id);
      await req.auth.client.from("products").update({ image_url: nextImg.image_url }).eq("id", productId);
    } else {
      await req.auth.client.from("products").update({ image_url: "" }).eq("id", productId);
    }
  }
  await logAdminAction(
    req,
    "delete_product_image",
    productId,
    `Deleted image from product ${productId}`,
    { imageId },
    "product_image",
    imageId
  );
  return res.json({ ok: true });
});
adminRouter.get("/categories", async (req, res) => {
  const { data, error } = await req.auth.client.from("categories").select("*").order("display_order", { ascending: true });
  if (error) return res.status(500).json({ ok: false, error: "Failed to load categories." });
  return res.json({ ok: true, categories: (data || []).map(mapCategoryRow) });
});
adminRouter.patch("/categories/:slug", async (req, res) => {
  const parsed = categoryPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const patch = {};
  if (parsed.data.name !== void 0) patch.name = parsed.data.name;
  if (parsed.data.description !== void 0) patch.description = parsed.data.description;
  if (parsed.data.icon !== void 0) patch.icon = parsed.data.icon;
  if (parsed.data.image !== void 0) patch.image_url = parsed.data.image;
  if (parsed.data.bannerImage !== void 0) patch.banner_image_url = parsed.data.bannerImage;
  if (parsed.data.bannerTitle !== void 0) patch.banner_title = parsed.data.bannerTitle;
  if (parsed.data.bannerSubtitle !== void 0) patch.banner_subtitle = parsed.data.bannerSubtitle;
  if (parsed.data.isActive !== void 0) patch.is_active = parsed.data.isActive;
  if (parsed.data.displayOrder !== void 0) patch.display_order = parsed.data.displayOrder;
  const { data, error } = await req.auth.client.from("categories").update(patch).eq("slug", String(req.params.slug)).select("*").single();
  if (error) {
    return res.status(error.code === "PGRST116" ? 404 : 400).json({
      ok: false,
      error: error.code === "PGRST116" ? "Category not found." : error.message
    });
  }
  await logAdminAction(
    req,
    "update_category",
    data.name,
    `Updated category "${data.name}" (${Object.keys(patch).join(", ")})`,
    { slug: data.slug, changedFields: Object.keys(patch) },
    "category",
    data.slug
  );
  return res.json({ ok: true, category: mapCategoryRow(data) });
});
adminRouter.get("/brands", async (req, res) => {
  const { data, error } = await req.auth.client.from("brands").select("*").order("display_order", { ascending: true });
  if (error) return res.status(500).json({ ok: false, error: "Failed to load brands." });
  return res.json({ ok: true, brands: (data || []).map(mapBrandRow) });
});
adminRouter.patch("/brands/:id", async (req, res) => {
  const parsed = brandPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const patch = {};
  if (parsed.data.name !== void 0) patch.name = parsed.data.name;
  if (parsed.data.tagline !== void 0) patch.tagline = parsed.data.tagline;
  if (parsed.data.origin !== void 0) patch.origin = parsed.data.origin;
  if (parsed.data.logoUrl !== void 0) patch.logo_url = parsed.data.logoUrl;
  if (parsed.data.isActive !== void 0) patch.is_active = parsed.data.isActive;
  if (parsed.data.displayOrder !== void 0) patch.display_order = parsed.data.displayOrder;
  if (Object.keys(patch).length === 0) {
    return res.status(400).json({ ok: false, error: "No valid brand fields provided to update." });
  }
  const { data, error } = await req.auth.client.from("brands").update(patch).eq("id", String(req.params.id)).select("*").single();
  if (error) {
    if (error.code === "PGRST116") {
      return res.status(404).json({ ok: false, error: "Brand not found." });
    }
    if (isPermissionDeniedError(error)) {
      return res.status(403).json({
        ok: false,
        error: "Permission denied for table brands. Grant UPDATE on public.brands to the authenticated role while keeping the admin-only RLS policy enabled."
      });
    }
    return res.status(400).json({ ok: false, error: error.message });
  }
  await logAdminAction(
    req,
    "update_brand",
    data.name,
    `Updated brand "${data.name}" (${Object.keys(patch).join(", ")})`,
    { brandId: data.id, changedFields: Object.keys(patch) },
    "brand",
    data.id
  );
  return res.json({ ok: true, brand: mapBrandRow(data) });
});
adminRouter.get("/orders", async (req, res) => {
  const { data, error } = await req.auth.client.from("orders").select("*, order_items(*), order_tracking_events(*)").order("created_at", { ascending: false }).limit(500);
  if (error) {
    console.error("[TechVault Admin Orders] Failed to load orders:", {
      code: error.code || null,
      message: error.message || null
    });
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: isSchemaMissingError(error) ? "Database schema not migrated yet." : "Failed to load orders."
    });
  }
  return res.json({
    ok: true,
    orders: (data || []).map((row) => mapOrderRow(row, { includeResellerFinancials: true }))
  });
});
adminRouter.patch("/orders/:id", async (req, res) => {
  const parsed = updateOrderTrackingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const orderIdOrNumber = String(req.params.id || "").trim();
  const dbId = await resolveOrderDbId(req.auth.client, orderIdOrNumber);
  if (!dbId) return res.status(404).json({ ok: false, error: "Order not found." });
  const { data, error } = await req.auth.client.rpc("transition_order_status_atomic", {
    p_order_id: dbId,
    p_next_status: parsed.data.status || "Processing",
    p_courier_provider: parsed.data.courierProvider || null,
    p_tracking_number: parsed.data.trackingNumber || null,
    p_note: parsed.data.trackingNote || "",
    p_payment_confirmed: Boolean(parsed.data.paymentConfirmed),
    p_restore_inventory: Boolean(parsed.data.restoreInventory)
  });
  if (error) return res.status(400).json({ ok: false, error: error.message });
  await logAdminAction(
    req,
    "update_order_status",
    orderIdOrNumber,
    `Updated order ${orderIdOrNumber} status to "${parsed.data.status || "Processing"}"`,
    {
      status: parsed.data.status,
      courierProvider: parsed.data.courierProvider || null,
      trackingNumber: parsed.data.trackingNumber || null,
      paymentConfirmed: Boolean(parsed.data.paymentConfirmed),
      restoreInventory: Boolean(parsed.data.restoreInventory)
    },
    "order",
    dbId
  );
  return res.json({ ok: true, result: data });
});
adminRouter.post("/orders/:id/confirm-payment", async (req, res) => {
  const orderIdOrNumber = String(req.params.id || "").trim();
  const dbId = await resolveOrderDbId(req.auth.client, orderIdOrNumber);
  if (!dbId) return res.status(404).json({ ok: false, error: "Order not found." });
  const note = String(req.body?.note || "").trim().slice(0, 300);
  const { data, error } = await req.auth.client.rpc("confirm_order_payment_atomic", {
    p_order_id: dbId,
    p_note: note
  });
  if (error) return res.status(400).json({ ok: false, error: error.message || "Payment confirmation failed." });
  return res.json({ ok: true, result: data });
});
adminRouter.post("/orders/:id/restore-inventory", async (req, res) => {
  const orderIdOrNumber = String(req.params.id || "").trim();
  const dbId = await resolveOrderDbId(req.auth.client, orderIdOrNumber);
  if (!dbId) return res.status(404).json({ ok: false, error: "Order not found." });
  const { data: orderRow, error: orderErr } = await req.auth.client.from("orders").select("id, order_status, inventory_restored_at").eq("id", dbId).maybeSingle();
  if (orderErr || !orderRow) {
    return res.status(404).json({ ok: false, error: "Order not found." });
  }
  if (orderRow.order_status === "Failed Delivery") {
    return res.status(400).json({
      ok: false,
      error: "Stock cannot be automatically restored for Failed Delivery orders. Confirm the parcel physically returned to the warehouse, mark the order as Returned, and then restore stock."
    });
  }
  if (orderRow.inventory_restored_at) {
    return res.status(400).json({
      ok: false,
      error: "Inventory has already been restored for this order."
    });
  }
  const reason = String(req.body?.reason || "").trim().slice(0, 300);
  const { data, error } = await req.auth.client.rpc("restore_order_inventory_atomic", {
    p_order_id: dbId,
    p_reason: reason
  });
  if (error) return res.status(400).json({ ok: false, error: error.message || "Inventory restore failed." });
  return res.json({ ok: true, result: data });
});
adminRouter.post("/orders/:id/return", async (req, res) => {
  const parsed = partialReturnSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const orderIdOrNumber = String(req.params.id || "").trim();
  const dbId = await resolveOrderDbId(req.auth.client, orderIdOrNumber);
  if (!dbId) return res.status(404).json({ ok: false, error: "Order not found." });
  const idempotencyKey = parsed.data.idempotencyKey || `ret-${crypto2.randomUUID()}`;
  const rpcItems = parsed.data.items.map((item) => ({
    ...item.orderItemId ? { order_item_id: item.orderItemId } : {},
    ...item.productId ? { product_id: item.productId } : {},
    ...item.variantId ? { variant_id: item.variantId } : {},
    quantity: item.quantity
  }));
  const { data, error } = await req.auth.client.rpc("process_order_return_atomic", {
    p_order_id: dbId,
    p_idempotency_key: idempotencyKey,
    p_items: rpcItems,
    p_restore_inventory: parsed.data.restoreInventory !== false,
    p_reason: parsed.data.reason
  });
  if (error) return res.status(400).json({ ok: false, error: error.message || "Return processing failed." });
  return res.json({ ok: true, result: data });
});
async function runCustomerQuery(req, includePathColumns) {
  const q = sanitizeSearch(req.query.q);
  const status = String(req.query.status || "all").trim();
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 100), 200);
  const cols = includePathColumns ? "id, email, full_name, phone, city, address, avatar_url, cover_url, avatar_path, cover_path, role, account_status, created_at" : "id, email, full_name, phone, city, address, avatar_url, cover_url, role, account_status, created_at";
  let query = req.auth.client.from("profiles").select(cols).order("created_at", { ascending: false }).limit(limit);
  if (req.query.role) {
    const roleFilter = String(req.query.role).trim();
    if (["customer", "reseller", "admin"].includes(roleFilter)) {
      query = query.eq("role", roleFilter);
    }
  }
  if (status && status !== "all") {
    query = query.eq("account_status", status);
  }
  if (q) {
    query = query.or(`full_name.ilike.%${q}%,city.ilike.%${q}%,phone.ilike.%${q}%,email.ilike.%${q}%`);
  }
  return query;
}
async function queryCustomers(req, res) {
  let result = await runCustomerQuery(req, true);
  if (result.error && (result.error.code === "42703" || /avatar_path|cover_path/i.test(result.error.message || ""))) {
    result = await runCustomerQuery(req, false);
  }
  const { data, error } = result;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? "Database schema not migrated yet." : "Failed to search customers."
    });
  }
  const rows = await Promise.all(
    (data || []).map(async (row) => {
      const media = await resolveProfileMediaUrls(req.auth.client, row);
      return {
        ...row,
        avatar_url: media.avatarUrl,
        cover_url: media.coverUrl
      };
    })
  );
  return res.json({ ok: true, users: rows, customers: rows });
}
adminRouter.get("/users", queryCustomers);
adminRouter.get("/customers", (req, res) => {
  if (!req.query.role) req.query.role = "customer";
  return queryCustomers(req, res);
});
var denyProfileEdit = (req, res) => {
  if (String(req.params.id || "") !== req.auth.userId) {
    return res.status(403).json({
      ok: false,
      error: "Forbidden: administrators cannot edit customer personal profile details."
    });
  }
  return res.status(400).json({
    ok: false,
    error: "Use /api/profile to update your own profile."
  });
};
adminRouter.patch("/customers/:id", denyProfileEdit);
adminRouter.put("/customers/:id", denyProfileEdit);
adminRouter.patch("/users/:id", denyProfileEdit);
adminRouter.put("/users/:id", denyProfileEdit);
adminRouter.patch("/customers/:id/status", async (req, res) => {
  const status = String(req.body?.status || "").trim();
  if (!["Active", "Pending Review", "Suspended", "Deactivated"].includes(status)) {
    return res.status(400).json({ ok: false, error: "Invalid account status." });
  }
  const id = String(req.params.id || "").trim();
  const { data, error } = await req.auth.client.from("profiles").update({ account_status: status }).eq("id", id).select("id, email, full_name, phone, city, role, account_status").single();
  if (error) return res.status(400).json({ ok: false, error: error.message });
  await logAdminAction(
    req,
    "update_customer_status",
    data.email || id,
    `Changed customer "${data.full_name || data.email}" status to ${status}`,
    { userId: id, status },
    "customer",
    id
  );
  return res.json({ ok: true, customer: data });
});
adminRouter.get("/resellers", async (req, res) => {
  const q = sanitizeSearch(req.query.q);
  const status = String(req.query.status || "all").trim();
  const buildResellerQuery = (includePathCol) => {
    let query = req.auth.client.from("reseller_profiles").select(
      includePathCol ? "*, profiles(email, full_name, phone, city, avatar_url, avatar_path)" : "*, profiles(email, full_name, phone, city, avatar_url)"
    ).order("created_at", { ascending: false }).limit(200);
    if (status && status !== "all") {
      query = query.eq("reseller_status", status);
    }
    return query;
  };
  let result = await buildResellerQuery(true);
  if (result.error && (result.error.code === "42703" || /avatar_path/i.test(result.error.message || ""))) {
    result = await buildResellerQuery(false);
  }
  const { data, error } = result;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? "Database schema not migrated yet." : "Failed to load resellers."
    });
  }
  let rows = data || [];
  if (q) {
    const needle = q.toLowerCase();
    rows = rows.filter((r) => {
      const p = r.profiles || {};
      return [
        r.business_name,
        r.phone,
        r.city,
        r.reseller_code,
        p.full_name,
        p.email,
        p.phone,
        p.city
      ].filter(Boolean).some((val) => String(val).toLowerCase().includes(needle));
    });
  }
  const hydratedRows = await Promise.all(
    rows.map(async (r) => {
      const p = r.profiles;
      if (!p) return r;
      const media = await resolveProfileMediaUrls(req.auth.client, p);
      return { ...r, profiles: { ...p, avatar_url: media.avatarUrl } };
    })
  );
  return res.json({ ok: true, resellers: hydratedRows });
});
adminRouter.patch("/resellers/:id", async (req, res) => {
  const allowedStatus = ["Pending Review", "Active", "Suspended", "Rejected"];
  const status = String(req.body?.status || "").trim();
  if (!allowedStatus.includes(status)) {
    return res.status(400).json({ ok: false, error: "Invalid reseller status." });
  }
  const resellerId = String(req.params.id || "").trim();
  const note = String(req.body?.note || "").trim().slice(0, 300);
  const { data, error } = await req.auth.client.rpc("update_reseller_status_atomic", {
    p_reseller_id: resellerId,
    p_status: status,
    p_note: note
  });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to update reseller status."
    });
  }
  return res.json({ ok: true, reseller: data });
});
adminRouter.get("/wallet/config", async (req, res) => {
  const config = await getWalletConfig(req.auth.client);
  return res.json({
    ok: true,
    schemaVersion: "010",
    features: {
      withdrawalsEnabled: true,
      reservedCommissionEnabled: false,
      twoStepPayoutConfirmationEnabled: false
    },
    config
  });
});
adminRouter.put("/wallet/config", async (_req, res) => {
  return res.status(503).json({
    ok: false,
    schemaReady: false,
    error: "Return-window and withdrawal policy settings are not enabled on migrations 001\u2013008."
  });
});
adminRouter.post("/wallet/release-matured", async (_req, res) => {
  return res.status(503).json({
    ok: false,
    schemaReady: false,
    error: "Reserved commission release requires a future wallet migration and is not enabled on migrations 001\u2013008."
  });
});
function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round(num * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}
function maskPayoutAccount(raw) {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (val.length <= 4) return "****";
  if (val.length <= 7) {
    return `${val.slice(0, 2)}${"*".repeat(val.length - 4)}${val.slice(-2)}`;
  }
  const hiddenCount = Math.min(6, Math.max(3, val.length - 7));
  return `${val.slice(0, 3)}${"*".repeat(hiddenCount)}${val.slice(-4)}`;
}
function extractRefundReason(internalNotes) {
  if (!Array.isArray(internalNotes)) return "";
  for (let i = internalNotes.length - 1; i >= 0; i -= 1) {
    const entry = internalNotes[i];
    const text = typeof entry === "string" ? entry : entry && typeof entry === "object" ? String(entry.text ?? entry.note ?? entry.message ?? "") : "";
    const trimmed = text.trim();
    if (trimmed && /refund|return/i.test(trimmed)) {
      return trimmed.slice(0, 240);
    }
  }
  return "";
}
function formatWalletTypeLabel(txType) {
  switch (txType) {
    case "order_earning":
      return "Commission Earned";
    case "order_reversal":
      return "Commission Reversal";
    case "withdrawal_reserve":
      return "Withdrawal Reserve";
    case "withdrawal_release":
      return "Withdrawal Release";
    case "payout":
      return "Reseller Payout";
    case "bonus":
      return "Bonus";
    case "adjustment":
      return "Adjustment";
    default:
      return txType ? txType.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase()) : "Wallet Transaction";
  }
}
async function fetchPagedRows(buildQuery, pageSize = 1e3, maxPages = 10) {
  const rows = [];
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
adminRouter.get("/finance", async (req, res) => {
  const client = req.auth.client;
  const [ordersRes, resellersRes, salesRes, txnsRes, withdrawalsRes] = await Promise.all([
    fetchPagedRows(
      (from, to) => client.from("orders").select(
        "id, order_number, order_type, customer_name, payment_method, payment_status, order_status, refund_status, refund_amount, delivery_fee, total_amount, reseller_id, internal_notes, created_at, updated_at"
      ).order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to)
    ),
    fetchPagedRows(
      (from, to) => client.from("reseller_profiles").select("id, user_id, reseller_code, business_name, phone, profiles(full_name, email)").order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to)
    ),
    fetchPagedRows(
      (from, to) => client.from("reseller_sales").select(
        "id, reseller_id, order_id, gross_sale, wholesale_cost, earning_amount, sale_status, credited_at, created_at, updated_at, orders(order_number, order_status, payment_status, total_amount)"
      ).order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to)
    ),
    fetchPagedRows(
      (from, to) => client.from("wallet_transactions").select("id, reseller_id, reference_id, transaction_type, amount, status, description, created_at").order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to)
    ),
    fetchPagedRows(
      (from, to) => client.from("reseller_withdrawal_requests").select(
        "id, withdrawal_number, reseller_id, user_id, amount, status, payout_method, payout_account, payment_reference, processed_by, processed_at, created_at, updated_at"
      ).order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to)
    )
  ]);
  const queryErrors = [
    { query: "orders", error: ordersRes.error },
    { query: "reseller_profiles", error: resellersRes.error },
    { query: "reseller_sales", error: salesRes.error },
    { query: "wallet_transactions", error: txnsRes.error },
    { query: "reseller_withdrawal_requests", error: withdrawalsRes.error }
  ].filter((entry) => entry.error);
  if (queryErrors.length > 0) {
    const first = queryErrors[0];
    console.error("[TechVault Admin Finance] Failed to load finance data:", {
      failingQueries: queryErrors.map((e) => ({
        query: e.query,
        code: e.error?.code,
        message: e.error?.message,
        details: e.error?.details,
        hint: e.error?.hint
      }))
    });
    const schemaMissing = queryErrors.some((e) => isSchemaMissingError(e.error));
    return res.status(schemaMissing ? 503 : 500).json({
      ok: false,
      schemaReady: !schemaMissing,
      error: schemaMissing ? `Required database schema missing on ${first.query}. Ensure migrations 001\u2013010 are applied.` : "Failed to load finance dashboard data."
    });
  }
  const resellerMap = /* @__PURE__ */ new Map();
  for (const row of resellersRes.rows) {
    const id = String(row.id || "");
    if (!id) continue;
    const rawProfile = row.profiles;
    const profile = Array.isArray(rawProfile) ? rawProfile[0] : rawProfile;
    const fullName = String(profile?.full_name || "").trim();
    const businessName = String(row.business_name || "").trim();
    const resellerCode = String(row.reseller_code || "").trim();
    resellerMap.set(id, {
      id,
      resellerCode,
      resellerName: fullName || businessName || resellerCode || "Reseller",
      businessName: businessName || fullName || ""
    });
  }
  const withdrawalByNumber = /* @__PURE__ */ new Map();
  const seenWithdrawalIds = /* @__PURE__ */ new Set();
  const payouts = [];
  let pendingWithdrawalCount = 0;
  let pendingWithdrawalAmount = 0;
  let totalPaidWithdrawals = 0;
  let paidWithdrawalCount = 0;
  let rejectedWithdrawalCount = 0;
  for (const row of withdrawalsRes.rows) {
    const id = String(row.id || "");
    if (!id || seenWithdrawalIds.has(id)) continue;
    seenWithdrawalIds.add(id);
    const withdrawalNumber = String(row.withdrawal_number || id);
    withdrawalByNumber.set(withdrawalNumber, row);
    const resellerId = String(row.reseller_id || "");
    const reseller = resellerMap.get(resellerId);
    const amount = roundMoney(row.amount);
    const status = String(row.status || "Pending");
    if (status === "Pending") {
      pendingWithdrawalCount += 1;
      pendingWithdrawalAmount = roundMoney(pendingWithdrawalAmount + amount);
    } else if (status === "Paid") {
      paidWithdrawalCount += 1;
      totalPaidWithdrawals = roundMoney(totalPaidWithdrawals + amount);
    } else if (status === "Rejected") {
      rejectedWithdrawalCount += 1;
    }
    payouts.push({
      id,
      withdrawalNumber,
      resellerId,
      resellerCode: reseller?.resellerCode || "",
      resellerName: reseller?.resellerName || "Reseller",
      amount,
      payoutMethod: String(row.payout_method || ""),
      payoutAccountMasked: maskPayoutAccount(row.payout_account),
      status,
      paymentReference: String(row.payment_reference || ""),
      processedAt: row.processed_at ? String(row.processed_at) : null,
      createdAt: row.created_at ? String(row.created_at) : null
    });
  }
  const seenOrderIds = /* @__PURE__ */ new Set();
  const seenLedgerKeys = /* @__PURE__ */ new Set();
  let collectedRevenue = 0;
  let paidOrderCount = 0;
  let outstandingPayments = 0;
  let pendingOrderCount = 0;
  let totalRefunds = 0;
  let refundCompletedCount = 0;
  let refundProcessingCount = 0;
  let deliveryRevenue = 0;
  const ledger = [];
  const refunds = [];
  for (const row of ordersRes.rows) {
    const id = String(row.id || "");
    if (!id || seenOrderIds.has(id)) continue;
    seenOrderIds.add(id);
    const orderNumber = String(row.order_number || id);
    const orderType = String(row.order_type || "customer");
    const paymentStatus = String(row.payment_status || "Pending");
    const orderStatus = String(row.order_status || "Order Placed");
    const refundStatus = String(row.refund_status || "None");
    const totalAmount = roundMoney(row.total_amount);
    const deliveryFee = roundMoney(row.delivery_fee);
    const refundAmount = roundMoney(row.refund_amount);
    const customerName = String(row.customer_name || "\u2014").trim() || "\u2014";
    const paymentMethod = String(row.payment_method || "").trim();
    const createdAt = row.created_at ? String(row.created_at) : null;
    const updatedAt = row.updated_at ? String(row.updated_at) : createdAt;
    deliveryRevenue = roundMoney(deliveryRevenue + deliveryFee);
    if (paymentStatus === "Paid") {
      collectedRevenue = roundMoney(collectedRevenue + totalAmount);
      paidOrderCount += 1;
    } else if (paymentStatus === "Pending") {
      outstandingPayments = roundMoney(outstandingPayments + totalAmount);
      pendingOrderCount += 1;
    }
    if (refundStatus !== "None") {
      if (refundStatus === "Refunded") {
        totalRefunds = roundMoney(totalRefunds + refundAmount);
        refundCompletedCount += 1;
      } else if (refundStatus === "Refund Processing") {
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
        paymentMethod: paymentMethod || "\u2014",
        updatedAt,
        refundReference: ""
      });
    }
    const ledgerKey = `order:${id}`;
    if (!seenLedgerKeys.has(ledgerKey)) {
      seenLedgerKeys.add(ledgerKey);
      const displayStatus = paymentStatus === "Paid" ? "Success" : paymentStatus;
      ledger.push({
        id: `PAY-${orderNumber}`,
        source: "order",
        date: paymentStatus === "Paid" ? updatedAt : createdAt,
        transactionType: "order_payment",
        typeLabel: orderType === "reseller" ? "Reseller Order Payment" : "Order Payment",
        referenceId: orderNumber,
        orderId: orderNumber,
        withdrawalId: null,
        partyName: customerName,
        partyRole: orderType === "reseller" ? "reseller_order" : "customer",
        description: `${orderType === "reseller" ? "Reseller" : "Customer"} order payment (${orderStatus})`,
        amount: totalAmount,
        status: displayStatus,
        paymentStatus,
        paymentMethod: paymentMethod || "\u2014",
        paymentReference: ""
      });
    }
  }
  for (const row of txnsRes.rows) {
    const id = String(row.id || "");
    if (!id) continue;
    const ledgerKey = `wallet:${id}`;
    if (seenLedgerKeys.has(ledgerKey)) continue;
    seenLedgerKeys.add(ledgerKey);
    const resellerId = String(row.reseller_id || "");
    const reseller = resellerMap.get(resellerId);
    const txType = String(row.transaction_type || "").trim();
    const referenceId = String(row.reference_id || "").trim();
    const isOrderTx = txType === "order_earning" || txType === "order_reversal";
    const isWithdrawalTx = txType === "withdrawal_reserve" || txType === "withdrawal_release" || txType === "payout";
    const wdRow = isWithdrawalTx ? withdrawalByNumber.get(referenceId) : void 0;
    ledger.push({
      id: `WTX-${id.slice(0, 8).toUpperCase()}`,
      source: "wallet",
      date: row.created_at ? String(row.created_at) : null,
      transactionType: txType || "adjustment",
      typeLabel: formatWalletTypeLabel(txType),
      referenceId,
      orderId: isOrderTx && referenceId ? referenceId : null,
      withdrawalId: isWithdrawalTx && referenceId ? referenceId : null,
      partyName: reseller?.resellerName || "Reseller",
      partyRole: "reseller",
      description: String(row.description || formatWalletTypeLabel(txType)).trim(),
      amount: roundMoney(row.amount),
      status: String(row.status || "Completed"),
      paymentStatus: "",
      paymentMethod: wdRow ? String(wdRow.payout_method || "") : "",
      paymentReference: wdRow ? String(wdRow.payment_reference || "") : ""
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
  const seenSaleIds = /* @__PURE__ */ new Set();
  const commissions = [];
  let totalEarnedCommissions = 0;
  let totalPendingCommissions = 0;
  let totalReversedCommissions = 0;
  for (const row of salesRes.rows) {
    const id = String(row.id || "");
    if (!id || seenSaleIds.has(id)) continue;
    seenSaleIds.add(id);
    const resellerId = String(row.reseller_id || "");
    const reseller = resellerMap.get(resellerId);
    const rawOrder = row.orders;
    const order = Array.isArray(rawOrder) ? rawOrder[0] : rawOrder;
    const grossSale = roundMoney(row.gross_sale);
    const wholesaleCost = roundMoney(row.wholesale_cost);
    const commissionAmount = roundMoney(row.earning_amount);
    const status = String(row.sale_status || "Pending");
    const orderValue = roundMoney(order?.total_amount ?? grossSale);
    if (status === "Earned" || status === "Paid") {
      totalEarnedCommissions = roundMoney(totalEarnedCommissions + commissionAmount);
    } else if (status === "Pending" || status === "Reserved") {
      totalPendingCommissions = roundMoney(totalPendingCommissions + commissionAmount);
    } else if (status === "Reversed") {
      totalReversedCommissions = roundMoney(totalReversedCommissions + Math.abs(commissionAmount));
    }
    commissions.push({
      id,
      resellerId,
      resellerCode: reseller?.resellerCode || "",
      resellerName: reseller?.resellerName || "Reseller",
      orderId: String(order?.order_number || row.order_id || ""),
      orderValue,
      grossSale,
      wholesaleCost,
      commissionAmount,
      status,
      earningDate: row.credited_at ? String(row.credited_at) : row.created_at ? String(row.created_at) : null,
      createdAt: row.created_at ? String(row.created_at) : null,
      orderStatus: String(order?.order_status || ""),
      paymentStatus: String(order?.payment_status || "")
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
      totalReversedCommissions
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
        withdrawals: withdrawalsRes.truncated
      },
      generatedAt: (/* @__PURE__ */ new Date()).toISOString()
    }
  });
});
adminRouter.get("/withdrawals", async (req, res) => {
  const status = String(req.query.status || "all").trim();
  const resellerId = String(req.query.resellerId || "").trim();
  let query = req.auth.client.from("reseller_withdrawal_requests").select(
    "id, withdrawal_number, reseller_id, user_id, amount, status, payout_method, payout_account, note, payment_reference, admin_note, rejection_reason, processed_by, processed_at, created_at, updated_at, reseller_profiles(id, reseller_code, business_name, phone, profiles(full_name, email, phone))"
  ).order("created_at", { ascending: false }).limit(300);
  if (["Pending", "Paid", "Rejected"].includes(status)) {
    query = query.eq("status", status);
  }
  if (resellerId) {
    query = query.eq("reseller_id", resellerId);
  }
  const { data, error } = await query;
  if (error) {
    console.error("[TechVault Admin Withdrawals] Failed to load withdrawals:", {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint
    });
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      withdrawalsEnabled: !isSchemaMissingError(error),
      error: isSchemaMissingError(error) ? "Withdrawal requests table missing. Apply migration 010_reseller_withdrawal_system.sql." : "Failed to load withdrawal requests."
    });
  }
  return res.json({
    ok: true,
    withdrawalsEnabled: true,
    withdrawals: (data || []).map(mapWithdrawalRequestRow)
  });
});
adminRouter.post("/withdrawals/:id/review", async (req, res) => {
  const withdrawalId = String(req.params.id || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(withdrawalId)) {
    return res.status(400).json({ ok: false, error: "Valid withdrawal UUID is required." });
  }
  const parsed = withdrawalReviewSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const { action, paymentReference, adminNote, rejectionReason } = parsed.data;
  const rpcName = action === "mark_paid" ? "admin_mark_withdrawal_paid_atomic" : "admin_reject_withdrawal_atomic";
  const rpcArgs = action === "mark_paid" ? {
    p_withdrawal_id: withdrawalId,
    p_payment_reference: paymentReference || "",
    p_admin_note: adminNote || ""
  } : {
    p_withdrawal_id: withdrawalId,
    p_rejection_reason: rejectionReason.trim(),
    p_admin_note: adminNote || ""
  };
  const { data, error } = await req.auth.client.rpc(rpcName, rpcArgs);
  if (error) {
    console.error("[TechVault Admin Withdrawal Review] RPC error:", {
      withdrawalId,
      action,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint
    });
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      schemaReady: !isSchemaMissingError(error),
      error: error.message || "Failed to process withdrawal request."
    });
  }
  const result = data || {};
  return res.json({
    ok: true,
    idempotentReplay: Boolean(result.idempotent_replay),
    withdrawal: result.request ? mapWithdrawalRequestRow(result.request) : null,
    availableBalance: Number(result.availableBalance ?? 0),
    reservedBalance: Number(result.reservedBalance ?? 0),
    withdrawnTotal: Number(result.withdrawnTotal ?? 0)
  });
});
adminRouter.get("/resellers/:id/products", async (req, res) => {
  const resellerId = String(req.params.id || "").trim();
  if (!resellerId) return res.status(400).json({ ok: false, error: "Reseller ID required." });
  const client = req.auth.client;
  const [resellerRes, productsRes, assignmentsRes] = await Promise.all([
    client.from("reseller_profiles").select("id").eq("id", resellerId).maybeSingle(),
    client.from("products").select("id, name, sku, brand_name, category_slug, image_url, price, reseller_price, stock_quantity, is_active, product_status").eq("is_active", true).order("created_at", { ascending: false }),
    client.from("reseller_products").select("id, product_id, custom_wholesale_price, is_enabled, created_at").eq("reseller_id", resellerId)
  ]);
  if (resellerRes.error) {
    return res.status(isSchemaMissingError(resellerRes.error) ? 503 : 400).json({
      ok: false,
      error: resellerRes.error.message || "Failed to verify reseller."
    });
  }
  if (!resellerRes.data) {
    return res.status(404).json({ ok: false, error: "Reseller profile not found." });
  }
  const firstErr = productsRes.error || assignmentsRes.error;
  if (firstErr) {
    return res.status(isSchemaMissingError(firstErr) ? 503 : 500).json({
      ok: false,
      error: firstErr.message || "Failed to load reseller product assignments."
    });
  }
  const assignByProduct = /* @__PURE__ */ new Map();
  for (const row of assignmentsRes.data || []) {
    assignByProduct.set(String(row.product_id), {
      id: String(row.id),
      isEnabled: row.is_enabled !== false,
      customWholesalePrice: row.custom_wholesale_price !== null && row.custom_wholesale_price !== void 0 ? Number(row.custom_wholesale_price) : null,
      createdAt: row.created_at || null
    });
  }
  const items = (productsRes.data || []).map((p) => {
    const price = Number(p.price || 0);
    const resellerPrice = Number(p.reseller_price || Math.round(price * 0.9));
    return {
      id: p.id,
      name: p.name,
      sku: p.sku || "",
      brand: p.brand_name || "",
      category: p.category_slug || "",
      image: p.image_url || "",
      price,
      resellerPrice,
      stock: Number(p.stock_quantity ?? 0),
      isActive: p.is_active !== false,
      productStatus: p.product_status || "Active",
      assignment: assignByProduct.get(String(p.id)) || null
    };
  });
  return res.json({ ok: true, resellerId, products: items });
});
adminRouter.put("/resellers/:id/products/:productId", async (req, res) => {
  const resellerId = String(req.params.id || "").trim();
  const productId = String(req.params.productId || "").trim();
  if (!resellerId || !productId) {
    return res.status(400).json({ ok: false, error: "Reseller ID and Product ID are required." });
  }
  const parsed = resellerProductAssignSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const client = req.auth.client;
  const [resellerRes, productRes] = await Promise.all([
    client.from("reseller_profiles").select("id, business_name").eq("id", resellerId).maybeSingle(),
    client.from("products").select("id, name").eq("id", productId).maybeSingle()
  ]);
  if (!resellerRes.data) return res.status(404).json({ ok: false, error: "Reseller profile not found." });
  if (!productRes.data) return res.status(404).json({ ok: false, error: "Product not found." });
  const customPrice = parsed.data.customWholesalePrice === void 0 || parsed.data.customWholesalePrice === null ? null : Number(parsed.data.customWholesalePrice);
  const { data, error } = await client.from("reseller_products").upsert(
    {
      reseller_id: resellerId,
      product_id: productId,
      is_enabled: parsed.data.isEnabled !== false,
      custom_wholesale_price: customPrice
    },
    { onConflict: "reseller_id,product_id" }
  ).select("id, reseller_id, product_id, custom_wholesale_price, is_enabled, created_at").single();
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to save product assignment."
    });
  }
  await logAdminAction(
    req,
    "assign_reseller_product",
    `${resellerRes.data.business_name || resellerId} \u2192 ${productRes.data.name}`,
    `Updated reseller product assignment (enabled: ${data.is_enabled}, custom_wholesale_price: ${data.custom_wholesale_price ?? "default"})`,
    {
      resellerId,
      productId,
      isEnabled: data.is_enabled,
      customWholesalePrice: data.custom_wholesale_price
    },
    "reseller_product",
    data.id
  );
  return res.json({
    ok: true,
    assignment: {
      id: data.id,
      resellerId: data.reseller_id,
      productId: data.product_id,
      isEnabled: data.is_enabled !== false,
      customWholesalePrice: data.custom_wholesale_price !== null && data.custom_wholesale_price !== void 0 ? Number(data.custom_wholesale_price) : null,
      createdAt: data.created_at || null
    }
  });
});
adminRouter.delete("/resellers/:id/products/:productId", async (req, res) => {
  const resellerId = String(req.params.id || "").trim();
  const productId = String(req.params.productId || "").trim();
  if (!resellerId || !productId) {
    return res.status(400).json({ ok: false, error: "Reseller ID and Product ID are required." });
  }
  const client = req.auth.client;
  const { error } = await client.from("reseller_products").delete().eq("reseller_id", resellerId).eq("product_id", productId);
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to remove product assignment."
    });
  }
  await logAdminAction(
    req,
    "unassign_reseller_product",
    `${resellerId} \u2192 ${productId}`,
    `Removed product "${productId}" assignment from reseller "${resellerId}"`,
    { resellerId, productId },
    "reseller_product",
    productId
  );
  return res.json({ ok: true });
});
adminRouter.get("/resellers/:id/wallet", async (req, res) => {
  const resellerId = String(req.params.id || "").trim();
  if (!resellerId) {
    return res.status(400).json({ ok: false, error: "Reseller ID required." });
  }
  const client = req.auth.client;
  const [profileRes, salesRes, txnsRes, withdrawalsRes] = await Promise.all([
    client.from("reseller_profiles").select(
      "id, reseller_code, business_name, available_balance, pending_earnings, total_earnings, reserved_balance, withdrawn_total, total_sales, total_orders, payout_method, payout_account, profiles(full_name, email, phone, city)"
    ).eq("id", resellerId).maybeSingle(),
    client.from("reseller_sales").select(
      "id, reseller_id, order_id, gross_sale, wholesale_cost, earning_amount, sale_status, credited_at, created_at, updated_at, orders(order_number, order_status, payment_status)"
    ).eq("reseller_id", resellerId).order("created_at", { ascending: false }).limit(200),
    client.from("wallet_transactions").select("id, reseller_id, reference_id, transaction_type, amount, status, description, created_at").eq("reseller_id", resellerId).order("created_at", { ascending: false }).limit(300),
    client.from("reseller_withdrawal_requests").select(
      "id, withdrawal_number, reseller_id, user_id, amount, status, payout_method, payout_account, note, payment_reference, admin_note, rejection_reason, processed_by, processed_at, created_at, updated_at"
    ).eq("reseller_id", resellerId).order("created_at", { ascending: false }).limit(200)
  ]);
  const queryErrors = [
    { query: "reseller_profiles", error: profileRes.error },
    { query: "reseller_sales", error: salesRes.error },
    { query: "wallet_transactions", error: txnsRes.error },
    { query: "reseller_withdrawal_requests", error: withdrawalsRes.error }
  ].filter((entry) => entry.error);
  if (queryErrors.length > 0) {
    const first = queryErrors[0];
    console.error("[TechVault Admin Reseller Wallet] Failed to load wallet:", {
      resellerId,
      failingQueries: queryErrors.map((e) => ({
        query: e.query,
        code: e.error?.code,
        message: e.error?.message,
        details: e.error?.details,
        hint: e.error?.hint
      }))
    });
    return res.status(isSchemaMissingError(first.error) ? 503 : 500).json({
      ok: false,
      schemaReady: !isSchemaMissingError(first.error),
      error: isSchemaMissingError(first.error) ? `Migration 010 schema missing on ${first.query}. Apply 010_reseller_withdrawal_system.sql first.` : "Failed to load reseller wallet."
    });
  }
  if (!profileRes.data) {
    return res.status(404).json({ ok: false, error: "Reseller not found." });
  }
  const p = profileRes.data;
  const profileRow = Array.isArray(p.profiles) ? p.profiles[0] : p.profiles;
  return res.json({
    ok: true,
    schemaVersion: "010",
    wallet: {
      resellerId: p.id,
      resellerCode: p.reseller_code || "",
      businessName: p.business_name || profileRow?.full_name || "",
      email: profileRow?.email || "",
      availableBalance: Number(p.available_balance || 0),
      pendingEarnings: Number(p.pending_earnings || 0),
      totalEarnings: Number(p.total_earnings || 0),
      reservedBalance: Number(p.reserved_balance || 0),
      withdrawnTotal: Number(p.withdrawn_total || 0),
      totalSales: Number(p.total_sales || 0),
      totalOrders: Number(p.total_orders || 0),
      payoutMethod: p.payout_method || "bKash",
      payoutAccount: p.payout_account || ""
    },
    features: {
      withdrawalsEnabled: true,
      reservedCommissionEnabled: false,
      twoStepPayoutConfirmationEnabled: false
    },
    sales: (salesRes.data || []).map(mapResellerSaleRow),
    withdrawals: (withdrawalsRes.data || []).map(mapWithdrawalRequestRow),
    transactions: (txnsRes.data || []).map(mapWalletTransactionRow)
  });
});
adminRouter.post("/resellers/:id/wallet-adjustment", async (req, res) => {
  if (String(req.body?.transactionType || "").trim().toLowerCase() === "payout") {
    return res.status(400).json({
      ok: false,
      error: "Direct manual payouts are disabled. Use the reseller withdrawal request and Mark Paid workflow."
    });
  }
  const parsed = walletAdjustmentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const resellerId = String(req.params.id || "").trim();
  if (!resellerId) {
    return res.status(400).json({ ok: false, error: "Reseller ID required." });
  }
  const transactionType = parsed.data.transactionType || "adjustment";
  const rawRef = (parsed.data.referenceId || parsed.data.idempotencyKey || "").trim();
  const referenceId = rawRef || `${transactionType.toUpperCase()}-${crypto2.randomUUID()}`;
  const description = (parsed.data.description || parsed.data.reason || "").trim();
  const { data, error } = await req.auth.client.rpc("record_reseller_wallet_adjustment_atomic", {
    p_reseller_id: resellerId,
    p_reference_id: referenceId,
    p_transaction_type: transactionType,
    p_amount: parsed.data.amount,
    p_description: description
  });
  if (error) {
    console.error("[TechVault Admin Wallet Adjustment] RPC error:", {
      resellerId,
      transactionType,
      referenceId,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint
    });
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Wallet adjustment failed."
    });
  }
  return res.status(201).json({
    ok: true,
    result: data,
    referenceId,
    transactionType
  });
});
adminRouter.get("/reseller-applications", async (req, res) => {
  const q = sanitizeSearch(req.query.q);
  const status = String(req.query.status || "all").trim().toLowerCase();
  let query = req.auth.client.from("reseller_applications").select("*").order("created_at", { ascending: false }).limit(200);
  if (status && ["pending", "approved", "rejected"].includes(status)) {
    query = query.eq("application_status", status);
  }
  if (q) {
    query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,phone.ilike.%${q}%,business_name.ilike.%${q}%`);
  }
  const { data, error } = await query;
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 500).json({
      ok: false,
      error: isSchemaMissingError(error) ? "Reseller applications table not migrated yet. Run migration 008." : "Failed to load reseller applications."
    });
  }
  return res.json({
    ok: true,
    applications: (data || []).map((row) => ({
      id: row.id,
      userId: row.user_id,
      fullName: row.full_name || "",
      businessName: row.business_name || "",
      email: row.email || "",
      phone: row.phone || "",
      division: row.division || "",
      city: row.city || "",
      address: row.address || "",
      status: row.application_status || "pending",
      adminNote: row.admin_note || "",
      reviewedBy: row.reviewed_by || null,
      reviewedAt: row.reviewed_at || null,
      createdAt: row.created_at || "",
      updatedAt: row.updated_at || ""
    }))
  });
});
adminRouter.post("/reseller-applications/:id/review", async (req, res) => {
  const appId = String(req.params.id || "").trim();
  const decision = String(req.body?.decision || "").trim().toLowerCase();
  const note = String(req.body?.adminNote || "").trim().slice(0, 500);
  if (!["approved", "rejected"].includes(decision)) {
    return res.status(400).json({ ok: false, error: 'Decision must be "approved" or "rejected".' });
  }
  const { data, error } = await req.auth.client.rpc("review_reseller_application", {
    p_application_id: appId,
    p_decision: decision,
    p_admin_note: note
  });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to review reseller application."
    });
  }
  return res.json({ ok: true, result: data });
});
adminRouter.post("/users/:id/grant-admin", async (req, res) => {
  const targetUserId = String(req.params.id || "").trim();
  const note = String(req.body?.note || "").trim().slice(0, 300);
  if (!/^[0-9a-f-]{8,}$/i.test(targetUserId)) {
    return res.status(400).json({ ok: false, error: "Valid user UUID required." });
  }
  const { data, error } = await req.auth.client.rpc("grant_admin_role", {
    p_target_user_id: targetUserId,
    p_note: note
  });
  if (error) {
    return res.status(isSchemaMissingError(error) ? 503 : 400).json({
      ok: false,
      error: error.message || "Failed to grant admin role."
    });
  }
  return res.json({ ok: true, result: data });
});
adminRouter.post("/users/:id/role", async (req, res) => {
  const targetUserId = String(req.params.id || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetUserId)) {
    return res.status(400).json({ ok: false, error: "Valid user UUID required." });
  }
  const parsed = changeUserRoleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  const { data, error } = await req.auth.client.rpc("change_user_role_atomic", {
    p_target_user_id: targetUserId,
    p_new_role: parsed.data.role,
    p_note: parsed.data.note || ""
  });
  if (error) {
    const msg = error.message || "Failed to update user role.";
    if (isSchemaMissingError(error) && /change_user_role_atomic/i.test(msg)) {
      return res.status(503).json({
        ok: false,
        error: "Role management RPC is not installed yet. Apply migration 015_admin_user_role_management.sql in Supabase."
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
adminRouter.get("/banners", async (req, res) => {
  const placement = String(req.query.placement || "").trim();
  let query = req.auth.client.from("banners").select("*").order("display_order", { ascending: true });
  if (placement) query = query.eq("placement", placement);
  const { data, error } = await query;
  if (error) return res.status(500).json({ ok: false, error: "Failed to load banners." });
  return res.json({ ok: true, banners: data || [] });
});
adminRouter.post("/banners", async (req, res) => {
  const parsed = bannerUpsertSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const b = parsed.data;
  const id = b.id || `hero-${Date.now()}`;
  const { data, error } = await req.auth.client.from("banners").upsert({
    id,
    title: b.title,
    image_url: b.imageUrl,
    cta_link: b.ctaLink,
    backdrop: b.backdrop,
    theme: b.theme,
    placement: b.placement,
    is_active: b.isActive,
    display_order: b.displayOrder
  }).select("*").single();
  if (error) return res.status(400).json({ ok: false, error: error.message });
  await logAdminAction(
    req,
    "upsert_banner",
    data.title,
    `Saved hero banner "${data.title}" (active: ${data.is_active})`,
    { bannerId: data.id, displayOrder: data.display_order },
    "banner",
    data.id
  );
  return res.status(201).json({ ok: true, banner: data });
});
adminRouter.patch("/banners/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  const body = req.body || {};
  const patch = {};
  if (typeof body.title === "string") patch.title = body.title.trim();
  if (typeof body.imageUrl === "string") patch.image_url = body.imageUrl.trim();
  if (typeof body.ctaLink === "string") patch.cta_link = body.ctaLink.trim();
  if (typeof body.backdrop === "string") patch.backdrop = body.backdrop.trim();
  if (body.theme === "light" || body.theme === "dark") patch.theme = body.theme;
  if (body.isActive !== void 0) patch.is_active = Boolean(body.isActive);
  if (body.displayOrder !== void 0) patch.display_order = Math.max(0, Math.floor(Number(body.displayOrder)));
  const { data, error } = await req.auth.client.from("banners").update(patch).eq("id", id).select("*").single();
  if (error) return res.status(400).json({ ok: false, error: error.message });
  await logAdminAction(
    req,
    "update_banner",
    data.title || id,
    `Updated banner "${data.title || id}" (${Object.keys(patch).join(", ")})`,
    { bannerId: id, changedFields: Object.keys(patch) },
    "banner",
    id
  );
  return res.json({ ok: true, banner: data });
});
adminRouter.delete("/banners/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  const { error } = await req.auth.client.from("banners").delete().eq("id", id);
  if (error) return res.status(400).json({ ok: false, error: error.message });
  await logAdminAction(req, "delete_banner", id, `Deleted banner ${id}`, { bannerId: id }, "banner", id);
  return res.json({ ok: true });
});
adminRouter.get("/reviews", async (req, res) => {
  const { data, error } = await req.auth.client.from("reviews").select("*").order("created_at", { ascending: false });
  if (error) return res.status(500).json({ ok: false, error: "Failed to load reviews." });
  return res.json({ ok: true, reviews: data || [] });
});
adminRouter.patch("/reviews/:id", async (req, res) => {
  const status = String(req.body?.status || "").trim();
  if (!["Pending", "Approved", "Rejected"].includes(status)) {
    return res.status(400).json({ ok: false, error: "Invalid review status." });
  }
  const { data, error } = await req.auth.client.from("reviews").update({ review_status: status }).eq("id", String(req.params.id)).select("*").single();
  if (error) return res.status(400).json({ ok: false, error: error.message });
  await logAdminAction(
    req,
    "moderate_review",
    data.product_id || data.id,
    `Set review status to "${status}"`,
    { reviewId: data.id, status },
    "review",
    data.id
  );
  return res.json({ ok: true, review: data });
});
adminRouter.post("/coupons", async (req, res) => {
  const parsed = couponSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  const c = parsed.data;
  const { data, error } = await req.auth.client.from("coupons").upsert({
    code: c.code.toUpperCase(),
    discount_type: c.discountType,
    value: c.value,
    min_spend: c.minSpend,
    max_discount: c.maxDiscount ?? null,
    usage_limit: c.usageLimit ?? null,
    expires_at: c.expiresAt || null,
    status: c.status
  }).select("*").single();
  if (error) return res.status(400).json({ ok: false, error: error.message });
  await logAdminAction(
    req,
    "upsert_coupon",
    data.code,
    `Saved coupon "${data.code}" (${data.discount_type} ${data.value})`,
    { code: data.code, status: data.status },
    "coupon",
    data.code
  );
  return res.status(201).json({ ok: true, coupon: data });
});
var SITE_SETTINGS_PERMISSION_MSG = "Permission denied updating site_settings in Supabase. Ensure GRANT INSERT, UPDATE ON public.site_settings TO authenticated and the site_settings_admin_write RLS policy are applied.";
function handleSiteSettingsError(res, error) {
  if (isPermissionDeniedError(error)) {
    return res.status(403).json({ ok: false, error: SITE_SETTINGS_PERMISSION_MSG });
  }
  if (isSchemaMissingError(error)) {
    return res.status(503).json({ ok: false, error: "Database schema not migrated yet." });
  }
  return res.status(400).json({ ok: false, error: error.message || "Failed to save website content." });
}
async function readSiteSetting(client, key) {
  const { data, error } = await client.from("site_settings").select("key, value").eq("key", key).maybeSingle();
  if (error) throw error;
  return { exists: Boolean(data), value: data?.value ?? null };
}
async function upsertSiteSetting(client, key, value, isPublic = true) {
  return client.from("site_settings").upsert({
    key,
    value,
    is_public: isPublic,
    updated_at: (/* @__PURE__ */ new Date()).toISOString()
  }).select("*").single();
}
function normalizeOrderedList(list) {
  return [...list].sort((a, b) => Number(a.displayOrder ?? 0) - Number(b.displayOrder ?? 0)).map((item, idx) => ({ ...item, displayOrder: idx }));
}
adminRouter.get("/content", async (req, res) => {
  const { data, error } = await req.auth.client.from("site_settings").select("key, value, updated_at").in("key", ["branding", "hero_slides", "store_policies", "store_faqs", "store_profile"]);
  if (error) {
    return handleSiteSettingsError(res, error);
  }
  const map = {};
  for (const row of data || []) {
    map[row.key] = row.value;
  }
  const brandingObj = map.branding && typeof map.branding === "object" && !Array.isArray(map.branding) ? map.branding : {};
  const brandingStoreName = typeof brandingObj.storeName === "string" && brandingObj.storeName.trim() ? brandingObj.storeName.trim() : "TechVault";
  const rawProfile = map.store_profile && typeof map.store_profile === "object" && !Array.isArray(map.store_profile) ? map.store_profile : {};
  const { storeName: _ignoredProfileStoreName, ...cleanStoreProfile } = rawProfile;
  return res.json({
    ok: true,
    branding: {
      storeName: brandingStoreName,
      logoUrl: typeof brandingObj.logoUrl === "string" && !/^data:/i.test(brandingObj.logoUrl) ? brandingObj.logoUrl : "",
      logoAlt: brandingStoreName,
      logoProvider: typeof brandingObj.logoProvider === "string" ? brandingObj.logoProvider : "",
      logoPublicId: typeof brandingObj.logoPublicId === "string" ? brandingObj.logoPublicId : ""
    },
    heroSlidesConfigured: Object.prototype.hasOwnProperty.call(map, "hero_slides"),
    heroSlides: Array.isArray(map.hero_slides) ? normalizeOrderedList(map.hero_slides) : [],
    policies: Array.isArray(map.store_policies) ? normalizeOrderedList(map.store_policies) : [],
    faqs: Array.isArray(map.store_faqs) ? normalizeOrderedList(map.store_faqs) : [],
    storeProfile: cleanStoreProfile
  });
});
adminRouter.put("/content/logo", async (req, res) => {
  const parsed = brandingSettingSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  let prevBranding = {};
  try {
    const existing = await readSiteSetting(req.auth.client, "branding");
    if (existing.value && typeof existing.value === "object" && !Array.isArray(existing.value)) {
      prevBranding = existing.value;
    }
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const resolvedStoreName = (parsed.data.storeName || String(prevBranding.storeName || "TechVault")).trim() || "TechVault";
  const nextBranding = {
    storeName: resolvedStoreName,
    logoUrl: parsed.data.logoUrl,
    logoAlt: resolvedStoreName,
    logoProvider: parsed.data.logoUrl ? parsed.data.logoProvider : "",
    logoPublicId: parsed.data.logoUrl ? parsed.data.logoPublicId : ""
  };
  const { data, error } = await upsertSiteSetting(req.auth.client, "branding", nextBranding, true);
  if (error) return handleSiteSettingsError(res, error);
  const oldProvider = String(prevBranding.logoProvider || "");
  const oldPublicId = String(prevBranding.logoPublicId || "");
  if (oldPublicId && oldPublicId !== nextBranding.logoPublicId) {
    await deleteStoredImage(req.auth.client, oldProvider, oldPublicId);
  }
  await logAdminAction(
    req,
    "update_logo",
    "branding",
    nextBranding.logoUrl ? "Updated website logo" : "Cleared website logo",
    { logoProvider: nextBranding.logoProvider, hasLogo: Boolean(nextBranding.logoUrl) },
    "setting",
    "branding"
  );
  return res.json({ ok: true, branding: data.value });
});
adminRouter.delete("/content/logo", async (req, res) => {
  let prevBranding = {};
  try {
    const existing = await readSiteSetting(req.auth.client, "branding");
    if (existing.value && typeof existing.value === "object" && !Array.isArray(existing.value)) {
      prevBranding = existing.value;
    }
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const resolvedStoreName = String(prevBranding.storeName || "TechVault").trim() || "TechVault";
  const nextBranding = {
    storeName: resolvedStoreName,
    logoUrl: "",
    logoAlt: resolvedStoreName,
    logoProvider: "",
    logoPublicId: ""
  };
  const { data, error } = await upsertSiteSetting(req.auth.client, "branding", nextBranding, true);
  if (error) return handleSiteSettingsError(res, error);
  const oldProvider = String(prevBranding.logoProvider || "");
  const oldPublicId = String(prevBranding.logoPublicId || "");
  if (oldPublicId) {
    await deleteStoredImage(req.auth.client, oldProvider, oldPublicId);
  }
  await logAdminAction(req, "delete_logo", "branding", "Removed website logo", {}, "setting", "branding");
  return res.json({ ok: true, branding: data.value });
});
adminRouter.post("/content/hero-slides", async (req, res) => {
  const parsed = heroSlideCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "hero_slides");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const id = parsed.data.id || `hero-${Date.now()}-${crypto2.randomBytes(3).toString("hex")}`;
  if (current.some((s) => s.id === id)) {
    return res.status(409).json({ ok: false, error: "A slide with this id already exists." });
  }
  const newSlide = {
    ...parsed.data,
    id,
    displayOrder: current.length
  };
  const nextList = normalizeOrderedList([...current, newSlide]);
  const { error } = await upsertSiteSetting(req.auth.client, "hero_slides", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(
    req,
    "create_hero_slide",
    newSlide.title,
    `Created hero slide "${newSlide.title}"`,
    { slideId: newSlide.id, isActive: newSlide.isActive },
    "setting",
    "hero_slides"
  );
  return res.status(201).json({ ok: true, slide: nextList.find((s) => s.id === id), heroSlides: nextList });
});
adminRouter.put("/content/hero-slides/reorder", async (req, res) => {
  const parsed = contentReorderSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "hero_slides");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const byId = new Map(current.map((s) => [String(s.id), s]));
  const ordered = [];
  const used = /* @__PURE__ */ new Set();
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
  const { error } = await upsertSiteSetting(req.auth.client, "hero_slides", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(req, "reorder_hero_slides", "hero_slides", `Reordered ${nextList.length} hero slides`, { count: nextList.length }, "setting", "hero_slides");
  return res.json({ ok: true, heroSlides: nextList });
});
adminRouter.patch("/content/hero-slides/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  const parsed = heroSlidePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  }
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "hero_slides");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const idx = current.findIndex((s) => String(s.id) === id);
  if (idx === -1) return res.status(404).json({ ok: false, error: "Hero slide not found." });
  const oldSlide = current[idx];
  const updatedSlide = { ...oldSlide, ...parsed.data, id };
  const nextRaw = current.map((s, i) => i === idx ? updatedSlide : s);
  const nextList = normalizeOrderedList(nextRaw);
  const { error } = await upsertSiteSetting(req.auth.client, "hero_slides", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  const oldPublicId = String(oldSlide.publicId || "");
  const oldProvider = String(oldSlide.provider || "");
  const stillUsed = nextList.some((s) => String(s.publicId || "") === oldPublicId);
  if (oldPublicId && !stillUsed) {
    await deleteStoredImage(req.auth.client, oldProvider, oldPublicId);
  }
  await logAdminAction(
    req,
    "update_hero_slide",
    String(updatedSlide.title || id),
    `Updated hero slide "${updatedSlide.title || id}"`,
    { slideId: id, changedFields: Object.keys(parsed.data) },
    "setting",
    "hero_slides"
  );
  return res.json({ ok: true, slide: nextList.find((s) => s.id === id), heroSlides: nextList });
});
adminRouter.delete("/content/hero-slides/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "hero_slides");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const target = current.find((s) => String(s.id) === id);
  if (!target) return res.status(404).json({ ok: false, error: "Hero slide not found." });
  const nextList = current.filter((s) => String(s.id) !== id).map((s, idx) => ({ ...s, displayOrder: idx }));
  const { error } = await upsertSiteSetting(req.auth.client, "hero_slides", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  const oldPublicId = String(target.publicId || "");
  const oldProvider = String(target.provider || "");
  if (oldPublicId && !nextList.some((s) => String(s.publicId || "") === oldPublicId)) {
    await deleteStoredImage(req.auth.client, oldProvider, oldPublicId);
  }
  await logAdminAction(req, "delete_hero_slide", String(target.title || id), `Deleted hero slide "${target.title || id}"`, { slideId: id }, "setting", "hero_slides");
  return res.json({ ok: true, heroSlides: nextList });
});
adminRouter.post("/content/policies", async (req, res) => {
  const parsed = storePolicyCreateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "store_policies");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const id = parsed.data.id || `policy-${Date.now()}-${crypto2.randomBytes(3).toString("hex")}`;
  if (current.some((p) => p.id === id)) {
    return res.status(409).json({ ok: false, error: "A policy with this id already exists." });
  }
  const newPolicy = { ...parsed.data, id, displayOrder: current.length };
  const nextList = normalizeOrderedList([...current, newPolicy]);
  const { error } = await upsertSiteSetting(req.auth.client, "store_policies", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(req, "create_policy", newPolicy.title, `Created store policy "${newPolicy.title}"`, { policyId: id }, "setting", "store_policies");
  return res.status(201).json({ ok: true, policy: nextList.find((p) => p.id === id), policies: nextList });
});
adminRouter.put("/content/policies/reorder", async (req, res) => {
  const parsed = contentReorderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "store_policies");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const byId = new Map(current.map((p) => [String(p.id), p]));
  const ordered = [];
  const used = /* @__PURE__ */ new Set();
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
  const { error } = await upsertSiteSetting(req.auth.client, "store_policies", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(req, "reorder_policies", "store_policies", `Reordered ${nextList.length} store policies`, { count: nextList.length }, "setting", "store_policies");
  return res.json({ ok: true, policies: nextList });
});
adminRouter.patch("/content/policies/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  const parsed = storePolicyPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "store_policies");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const idx = current.findIndex((p) => String(p.id) === id);
  if (idx === -1) return res.status(404).json({ ok: false, error: "Policy not found." });
  const updated = { ...current[idx], ...parsed.data, id };
  const nextList = normalizeOrderedList(current.map((p, i) => i === idx ? updated : p));
  const { error } = await upsertSiteSetting(req.auth.client, "store_policies", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(req, "update_policy", String(updated.title || id), `Updated store policy "${updated.title || id}"`, { policyId: id }, "setting", "store_policies");
  return res.json({ ok: true, policy: nextList.find((p) => p.id === id), policies: nextList });
});
adminRouter.delete("/content/policies/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "store_policies");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const target = current.find((p) => String(p.id) === id);
  if (!target) return res.status(404).json({ ok: false, error: "Policy not found." });
  const nextList = current.filter((p) => String(p.id) !== id).map((p, idx) => ({ ...p, displayOrder: idx }));
  const { error } = await upsertSiteSetting(req.auth.client, "store_policies", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(req, "delete_policy", String(target.title || id), `Deleted store policy "${target.title || id}"`, { policyId: id }, "setting", "store_policies");
  return res.json({ ok: true, policies: nextList });
});
adminRouter.post("/content/faqs", async (req, res) => {
  const parsed = storeFaqCreateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "store_faqs");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const id = parsed.data.id || `faq-${Date.now()}-${crypto2.randomBytes(3).toString("hex")}`;
  if (current.some((f) => f.id === id)) {
    return res.status(409).json({ ok: false, error: "An FAQ with this id already exists." });
  }
  const newFaq = { ...parsed.data, id, displayOrder: current.length };
  const nextList = normalizeOrderedList([...current, newFaq]);
  const { error } = await upsertSiteSetting(req.auth.client, "store_faqs", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(req, "create_faq", newFaq.question.slice(0, 80), `Created FAQ "${newFaq.question.slice(0, 80)}"`, { faqId: id }, "setting", "store_faqs");
  return res.status(201).json({ ok: true, faq: nextList.find((f) => f.id === id), faqs: nextList });
});
adminRouter.put("/content/faqs/reorder", async (req, res) => {
  const parsed = contentReorderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "store_faqs");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const byId = new Map(current.map((f) => [String(f.id), f]));
  const ordered = [];
  const used = /* @__PURE__ */ new Set();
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
  const { error } = await upsertSiteSetting(req.auth.client, "store_faqs", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(req, "reorder_faqs", "store_faqs", `Reordered ${nextList.length} FAQs`, { count: nextList.length }, "setting", "store_faqs");
  return res.json({ ok: true, faqs: nextList });
});
adminRouter.patch("/content/faqs/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  const parsed = storeFaqPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: formatZodError(parsed.error) });
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "store_faqs");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const idx = current.findIndex((f) => String(f.id) === id);
  if (idx === -1) return res.status(404).json({ ok: false, error: "FAQ not found." });
  const updated = { ...current[idx], ...parsed.data, id };
  const nextList = normalizeOrderedList(current.map((f, i) => i === idx ? updated : f));
  const { error } = await upsertSiteSetting(req.auth.client, "store_faqs", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(req, "update_faq", String(updated.question || id).slice(0, 80), `Updated FAQ "${String(updated.question || id).slice(0, 80)}"`, { faqId: id }, "setting", "store_faqs");
  return res.json({ ok: true, faq: nextList.find((f) => f.id === id), faqs: nextList });
});
adminRouter.delete("/content/faqs/:id", async (req, res) => {
  const id = String(req.params.id || "").trim();
  let current = [];
  try {
    const existing = await readSiteSetting(req.auth.client, "store_faqs");
    if (Array.isArray(existing.value)) current = existing.value;
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
  const target = current.find((f) => String(f.id) === id);
  if (!target) return res.status(404).json({ ok: false, error: "FAQ not found." });
  const nextList = current.filter((f) => String(f.id) !== id).map((f, idx) => ({ ...f, displayOrder: idx }));
  const { error } = await upsertSiteSetting(req.auth.client, "store_faqs", nextList, true);
  if (error) return handleSiteSettingsError(res, error);
  await logAdminAction(req, "delete_faq", String(target.question || id).slice(0, 80), `Deleted FAQ "${String(target.question || id).slice(0, 80)}"`, { faqId: id }, "setting", "store_faqs");
  return res.json({ ok: true, faqs: nextList });
});
var DEFAULT_NOTIFICATIONS_CONFIG = {
  orderPlacedEmail: true,
  lowStockAlert: true,
  resellerApplicationAlert: true,
  dailyDigest: false
};
adminRouter.get("/settings/notifications_config", async (req, res) => {
  try {
    const existing = await readSiteSetting(req.auth.client, "notifications_config");
    const raw = existing.value && typeof existing.value === "object" && !Array.isArray(existing.value) ? existing.value : {};
    return res.json({
      ok: true,
      configured: existing.exists,
      notificationsConfig: {
        orderPlacedEmail: raw.orderPlacedEmail !== void 0 ? Boolean(raw.orderPlacedEmail) : DEFAULT_NOTIFICATIONS_CONFIG.orderPlacedEmail,
        lowStockAlert: raw.lowStockAlert !== void 0 ? Boolean(raw.lowStockAlert) : DEFAULT_NOTIFICATIONS_CONFIG.lowStockAlert,
        resellerApplicationAlert: raw.resellerApplicationAlert !== void 0 ? Boolean(raw.resellerApplicationAlert) : DEFAULT_NOTIFICATIONS_CONFIG.resellerApplicationAlert,
        dailyDigest: raw.dailyDigest !== void 0 ? Boolean(raw.dailyDigest) : DEFAULT_NOTIFICATIONS_CONFIG.dailyDigest
      }
    });
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
});
adminRouter.get("/settings/store_profile", async (req, res) => {
  try {
    const existing = await readSiteSetting(req.auth.client, "store_profile");
    const raw = existing.value && typeof existing.value === "object" && !Array.isArray(existing.value) ? existing.value : {};
    const { storeName: _ignoredStoreName, ...cleanProfile } = raw;
    return res.json({ ok: true, storeProfile: cleanProfile });
  } catch (err) {
    return handleSiteSettingsError(res, err);
  }
});
adminRouter.put("/settings/:key", async (req, res) => {
  const key = String(req.params.key || "").trim();
  if (!key || !/^[a-z0-9_]{2,60}$/i.test(key)) {
    return res.status(400).json({ ok: false, error: "Invalid setting key." });
  }
  let settingValue = req.body?.value ?? {};
  let isPublic = Boolean(req.body?.isPublic ?? true);
  let removedMedia = [];
  if (key === "homepage_sections") {
    const parsedSections = homepageSectionsSettingSchema.safeParse(req.body?.value);
    if (!parsedSections.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedSections.error) });
    }
    const seenIds = /* @__PURE__ */ new Set();
    const deduped = parsedSections.data.filter((sec) => {
      if (seenIds.has(sec.id)) return false;
      seenIds.add(sec.id);
      return true;
    });
    settingValue = deduped.sort((a, b) => a.displayOrder - b.displayOrder);
    isPublic = true;
  } else if (key === "branding") {
    const parsedBranding = brandingSettingSchema.safeParse(req.body?.value);
    if (!parsedBranding.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedBranding.error) });
    }
    try {
      const existing = await readSiteSetting(req.auth.client, "branding");
      if (existing.value && typeof existing.value === "object" && !Array.isArray(existing.value)) {
        const prev = existing.value;
        const oldPublicId = String(prev.logoPublicId || "");
        if (oldPublicId && oldPublicId !== parsedBranding.data.logoPublicId) {
          removedMedia.push({ provider: String(prev.logoProvider || ""), publicId: oldPublicId });
        }
      }
    } catch (err) {
      return handleSiteSettingsError(res, err);
    }
    const normalizedStoreName = parsedBranding.data.storeName.trim() || "TechVault";
    settingValue = {
      ...parsedBranding.data,
      storeName: normalizedStoreName,
      logoAlt: normalizedStoreName,
      logoProvider: parsedBranding.data.logoUrl ? parsedBranding.data.logoProvider : "",
      logoPublicId: parsedBranding.data.logoUrl ? parsedBranding.data.logoPublicId : ""
    };
    isPublic = true;
  } else if (key === "hero_slides") {
    const parsedSlides = heroSlidesSettingSchema.safeParse(req.body?.value);
    if (!parsedSlides.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedSlides.error) });
    }
    const nextSlides = normalizeOrderedList(parsedSlides.data);
    try {
      const existing = await readSiteSetting(req.auth.client, "hero_slides");
      if (Array.isArray(existing.value)) {
        const keptIds = new Set(nextSlides.map((s) => s.publicId).filter(Boolean));
        for (const old of existing.value) {
          const oldId = String(old.publicId || "");
          if (oldId && !keptIds.has(oldId)) {
            removedMedia.push({ provider: String(old.provider || ""), publicId: oldId });
          }
        }
      }
    } catch (err) {
      return handleSiteSettingsError(res, err);
    }
    settingValue = nextSlides;
    isPublic = true;
  } else if (key === "store_policies") {
    const parsedPolicies = storePoliciesSettingSchema.safeParse(req.body?.value);
    if (!parsedPolicies.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedPolicies.error) });
    }
    settingValue = normalizeOrderedList(parsedPolicies.data);
    isPublic = true;
  } else if (key === "store_faqs") {
    const parsedFaqs = storeFaqsSettingSchema.safeParse(req.body?.value);
    if (!parsedFaqs.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedFaqs.error) });
    }
    settingValue = normalizeOrderedList(parsedFaqs.data);
    isPublic = true;
  } else if (key === "store_profile") {
    const parsedProfile = storeProfileSettingSchema.safeParse(req.body?.value);
    if (!parsedProfile.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedProfile.error) });
    }
    let existingProfile = {};
    try {
      const existing = await readSiteSetting(req.auth.client, "store_profile");
      if (existing.value && typeof existing.value === "object" && !Array.isArray(existing.value)) {
        existingProfile = existing.value;
      }
    } catch (err) {
      return handleSiteSettingsError(res, err);
    }
    const { storeName: _ignoredExistingStoreName, ...cleanExisting } = existingProfile;
    settingValue = { ...cleanExisting, ...parsedProfile.data };
    isPublic = true;
  } else if (key === "notifications_config") {
    const parsedNotif = notificationsConfigSettingSchema.safeParse(req.body?.value);
    if (!parsedNotif.success) {
      return res.status(400).json({ ok: false, error: formatZodError(parsedNotif.error) });
    }
    settingValue = parsedNotif.data;
    isPublic = false;
  }
  const { data, error } = await upsertSiteSetting(req.auth.client, key, settingValue, isPublic);
  if (error) return handleSiteSettingsError(res, error);
  for (const media of removedMedia) {
    await deleteStoredImage(req.auth.client, media.provider, media.publicId);
  }
  await logAdminAction(
    req,
    "update_site_setting",
    key,
    `Updated site setting "${key}"`,
    { key, isPublic: data.is_public },
    "setting",
    key
  );
  return res.json({ ok: true, setting: data });
});
adminRouter.get("/logs", async (req, res) => {
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 200), 500);
  const { data, error } = await req.auth.client.from("activity_logs").select("*").order("created_at", { ascending: false }).limit(limit);
  if (error) return res.status(500).json({ ok: false, error: "Failed to load logs." });
  return res.json({ ok: true, logs: data || [] });
});

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-XSS-Protection", "0");
    next();
  });
  app.use("/api/admin/uploads", express.json({ limit: "8mb" }));
  app.use("/api/profile/media", express.json({ limit: "8mb" }));
  app.use(express.json({ limit: "1mb" }));
  app.use(["/api/profile", "/api/cart", "/api/wishlist", "/api/reseller-applications", "/api/reseller", "/api/admin"], (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    next();
  });
  app.use("/api", publicRouter);
  app.use("/api", ordersRouter);
  app.use("/api/profile", profileRouter);
  app.use("/api/cart", cartRouter);
  app.use("/api/wishlist", wishlistRouter);
  app.use("/api/reseller-applications", resellerApplicationsRouter);
  app.use("/api/reseller", resellerRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api", (_req, res) => {
    res.status(404).json({ ok: false, error: "API route not found." });
  });
  if (!serverEnv.isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== "true" },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
            res.setHeader("Pragma", "no-cache");
          }
        }
      })
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
  app.listen(serverEnv.port, "0.0.0.0", () => {
    console.log(`TechVault server listening on http://localhost:${serverEnv.port} (${serverEnv.nodeEnv})`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start TechVault server:", err);
  process.exit(1);
});
