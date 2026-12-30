import { z } from 'zod';

export const orderItemInputSchema = z.object({
  productId: z.string().min(1).max(120),
  variantId: z.string().uuid().optional().nullable(),
  quantity: z.coerce.number().int().min(1).max(100),
  variant: z.string().max(120).optional().default('Standard'),
  sellingPrice: z.coerce.number().min(0).max(50000000).optional(),
});

export const createOrderSchema = z.object({
  customerName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160).optional().or(z.literal('')),
  phone: z.string().trim().min(6).max(32),
  address: z.string().trim().min(5).max(400),
  deliveryZoneId: z.string().trim().max(80).optional(),
  deliveryMethod: z.string().trim().min(2).max(120).default('Express Dhaka Courier'),
  paymentMethod: z.string().trim().min(2).max(80).default('Cash on Delivery'),
  couponCode: z.string().trim().max(40).optional().or(z.literal('')),
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/).optional(),
  items: z.array(orderItemInputSchema).min(1).max(50),
});

export const resellerProductAssignSchema = z.object({
  isEnabled: z.boolean().optional().default(true),
  customWholesalePrice: z.coerce.number().min(0).max(50_000_000).nullable().optional(),
});

export const orderStatusValues = [
  'Order Placed',
  'Order Confirmed',
  'Processing',
  'Ready to Ship',
  'Shipped',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
  'Failed Delivery',
  'Returned',
  'Refund Processing',
  'Refunded',
] as const;

export const updateOrderTrackingSchema = z.object({
  status: z.enum(orderStatusValues).optional(),
  courierProvider: z.string().trim().max(120).optional(),
  trackingNumber: z.string().trim().max(80).optional(),
  trackingNote: z.string().trim().max(500).optional(),
  paymentConfirmed: z.boolean().optional(),
  restoreInventory: z.boolean().optional(),
});

export const withdrawalRequestSchema = z.object({
  amount: z.coerce.number().positive().max(10_000_000),
  payoutMethod: z.string().trim().min(2).max(60).optional(),
  payoutAccount: z.string().trim().min(4).max(180).optional(),
  note: z.string().trim().max(300).optional().default(''),
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/).optional(),
});

export const withdrawalRequestCreateSchema = z.object({
  amount: z.coerce
    .number()
    .refine(
      (v) => Number.isFinite(v) && v > 0 && v <= 10_000_000,
      { message: 'Amount must be a finite number greater than 0 and at most 10,000,000.' }
    )
    .refine(
      (v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6,
      { message: 'Amount must have at most 2 decimal places.' }
    ),
  payoutMethod: z.enum(['bKash', 'Nagad', 'Rocket']),
  payoutAccount: z.string().trim().min(4, 'Payout account must be at least 4 characters.').max(120),
  note: z.string().trim().max(400).optional().default(''),
  idempotencyKey: z
    .string()
    .trim()
    .min(8, 'Valid idempotency key is required.')
    .max(120)
    .regex(/^[A-Za-z0-9._:-]+$/, 'Invalid idempotency key format.'),
});

export const withdrawalReviewSchema = z.object({
  action: z.enum(['mark_paid', 'reject']),
  paymentReference: z.string().trim().max(140).optional().default(''),
  adminNote: z.string().trim().max(400).optional().default(''),
  rejectionReason: z.string().trim().max(400).optional().default(''),
}).refine((val) => {
  if (val.action === 'reject') {
    return val.rejectionReason.trim().length >= 3;
  }
  return true;
}, {
  message: 'A rejection reason (at least 3 characters) is required when rejecting a withdrawal.',
  path: ['rejectionReason'],
});

export const walletAdjustmentSchema = z.object({
  transactionType: z.enum(['bonus', 'adjustment']).default('adjustment'),
  referenceId: z.string().trim().min(3).max(120).optional(),
  amount: z.coerce.number().refine((v) => Number.isFinite(v) && v !== 0 && Math.abs(v) <= 10_000_000, {
    message: 'Amount must be a finite non-zero number within limit.',
  }),
  description: z.string().trim().max(300).optional(),
  reason: z.string().trim().max(300).optional(),
  idempotencyKey: z.string().trim().min(3).max(120).regex(/^[A-Za-z0-9._:-]+$/).optional(),
}).refine((val) => {
  const text = (val.description || val.reason || '').trim();
  return text.length >= 3;
}, {
  message: 'A description or reason (at least 3 characters) is required.',
  path: ['description'],
});

export const walletConfigSchema = z.object({
  returnPeriodDays: z.coerce.number().int().min(0).max(365),
  minWithdrawalAmount: z.coerce.number().min(0).max(10_000_000),
  commissionSettlementMode: z.enum(['option_b_reserved']).optional().default('option_b_reserved'),
});

export const inventoryConfigSchema = z.object({
  lowStockThreshold: z.coerce.number().int().min(1).max(10_000),
});

export const inventoryAdjustSchema = z.object({
  productId: z.string().trim().min(1).max(120),
  variantId: z.string().uuid().optional().nullable(),
  newStock: z.coerce.number().int().min(0).max(1_000_000),
  reason: z.string().trim().min(3).max(300),
});

export const variantSaveSchema = z.object({
  productId: z.string().trim().min(1).max(120),
  variantId: z.string().uuid().optional().nullable(),
  sku: z.string().trim().max(80).optional().nullable(),
  color: z.string().trim().max(60).optional().default(''),
  storage: z.string().trim().max(60).optional().default(''),
  priceOverride: z.coerce.number().min(0).max(50_000_000).optional().nullable(),
  resellerPriceOverride: z.coerce.number().min(0).max(50_000_000).optional().nullable(),
  stockQuantity: z.coerce.number().int().min(0).max(1_000_000).default(0),
  isActive: z.boolean().optional().default(true),
  reason: z.string().trim().max(300).optional().default('Variant created/updated by admin'),
});

export const partialReturnSchema = z.object({
  idempotencyKey: z.string().trim().min(6).max(128).regex(/^[A-Za-z0-9._:-]+$/).optional(),
  restoreInventory: z.boolean().optional().default(true),
  reason: z.string().trim().min(3).max(300),
  items: z
    .array(
      z.object({
        orderItemId: z.string().uuid().optional(),
        productId: z.string().trim().min(1).max(120).optional(),
        variantId: z.string().uuid().optional().nullable(),
        quantity: z.coerce.number().int().min(1).max(1000),
      })
    )
    .min(1)
    .max(50),
});

export const productUpsertSchema = z.object({
  id: z.string().trim().min(1).max(100).optional(),
  name: z.string().trim().min(2).max(180),
  slug: z.string().trim().min(2).max(180).optional(),
  sku: z.string().trim().min(2).max(80).optional(),
  brand: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(80),
  subcategory: z.string().trim().max(100).optional().default(''),
  description: z.string().trim().max(4000).optional().default(''),
  price: z.coerce.number().min(0).max(50000000),
  originalPrice: z.coerce.number().min(0).max(50000000).optional(),
  resellerPrice: z.coerce.number().min(0).max(50000000).optional(),
  stock: z.coerce.number().int().min(0).max(100000).default(10),
  badge: z.string().trim().max(60).optional().default(''),
  visualType: z.string().trim().max(40).optional().default('phone'),
  image: z.string().trim().max(500).optional().default(''),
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
  preOrder: z.boolean().optional(),
  videoUrl: z.string().trim().max(1000).refine(
    (val) => val === '' || val.startsWith('/') || /^https?:\/\//i.test(val),
    { message: 'Video URL must be an http(s) URL or a relative path.' }
  ).optional(),
  videoPath: z.string().trim().max(300).optional(),
  videoProvider: z.enum(['', 'supabase', 'cloudinary', 'external']).optional(),
  videoMimeType: z.enum(['', 'video/mp4', 'video/webm']).optional(),
  videoSize: z.coerce.number().int().min(0).max(26_214_400).optional(),
});

const safeMediaUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (val) => val === '' || val.startsWith('/') || /^https?:\/\//i.test(val),
    { message: 'Image URL must be an http(s) URL or a relative path.' }
  );

export const PRODUCT_VIDEO_MAX_BYTES = 25 * 1024 * 1024; // 25 MB

export const safeVideoUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (val) => val === '' || val.startsWith('/') || /^https?:\/\//i.test(val),
    { message: 'Video URL must be an http(s) URL or a relative path.' }
  );

export const productVideoUploadRequestSchema = z.object({
  mimeType: z.enum(['video/mp4', 'video/webm']),
  fileSize: z.coerce.number().int().min(1).max(PRODUCT_VIDEO_MAX_BYTES),
  productId: z.string().trim().max(100).optional(),
});

export const productVideoDiscardSchema = z.object({
  videoPath: z.string().trim().min(1).max(300),
});

export const productPatchSchema = z.object({
  name: z.string().trim().min(2).max(180).optional(),
  slug: z.string().trim().min(2).max(180).optional(),
  sku: z.string().trim().min(2).max(80).optional(),
  brand: z.string().trim().min(1).max(80).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  subcategory: z.string().trim().max(100).optional(),
  description: z.string().trim().max(4000).optional(),
  price: z.coerce.number().finite().min(0).max(50_000_000).optional(),
  originalPrice: z.coerce.number().finite().min(0).max(50_000_000).optional(),
  resellerPrice: z.coerce.number().finite().min(0).max(50_000_000).optional(),
  stock: z.coerce.number().int().min(0).max(100_000).optional(),
  stockReason: z.string().trim().max(300).optional(),
  badge: z.string().trim().max(60).optional(),
  visualType: z.string().trim().max(40).optional(),
  image: safeMediaUrlSchema.optional(),
  colors: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  storage: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  specifications: z.record(z.string(), z.string()).optional(),
  isActive: z.boolean().optional(),
  productStatus: z.enum(['Active', 'Out of Stock', 'Draft', 'Archived']).optional(),
  featured: z.boolean().optional(),
  trending: z.boolean().optional(),
  newArrival: z.boolean().optional(),
  bestSelling: z.boolean().optional(),
  flashSale: z.boolean().optional(),
  onlineExclusive: z.boolean().optional(),
  preOrder: z.boolean().optional(),
  videoUrl: safeVideoUrlSchema.optional(),
  videoPath: z.string().trim().max(300).optional(),
  videoProvider: z.enum(['', 'supabase', 'cloudinary', 'external']).optional(),
  videoMimeType: z.enum(['', 'video/mp4', 'video/webm']).optional(),
  videoSize: z.coerce.number().int().min(0).max(PRODUCT_VIDEO_MAX_BYTES).optional(),
});

export const categoryPatchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(600).optional(),
  icon: z.string().trim().max(60).optional(),
  image: z.string().trim().max(500).optional(),
  bannerImage: z.string().trim().max(500).optional(),
  bannerTitle: z.string().trim().max(120).optional(),
  bannerSubtitle: z.string().trim().max(260).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional(),
});

export const brandPatchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  tagline: z.string().trim().max(200).optional(),
  origin: z.string().trim().max(80).optional(),
  logoUrl: z.string().trim().max(500).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional(),
});

export const reviewCreateSchema = z.object({
  productId: z.string().trim().min(1).max(120),
  rating: z.coerce.number().int().min(1).max(5),
  title: z.string().trim().max(160).optional().default(''),
  comment: z.string().trim().min(4).max(2000),
});

export const supportTicketSchema = z.object({
  senderName: z.string().trim().min(2).max(120),
  senderEmail: z.string().trim().email().max(160).optional().or(z.literal('')),
  orderId: z.string().trim().max(60).optional().default(''),
  subject: z.string().trim().min(3).max(180),
  message: z.string().trim().min(5).max(3000),
  priority: z.enum(['Low', 'Normal', 'High']).optional().default('Normal'),
});

export const couponSchema = z.object({
  code: z.string().trim().min(2).max(40),
  discountType: z.enum(['fixed', 'percent', 'shipping']),
  value: z.coerce.number().min(0).max(500000),
  minSpend: z.coerce.number().min(0).max(5000000).default(0),
  maxDiscount: z.coerce.number().min(0).max(500000).nullable().optional(),
  usageLimit: z.coerce.number().int().min(1).max(1000000).nullable().optional(),
  expiresAt: z.string().trim().max(32).nullable().optional(),
  status: z.enum(['Active', 'Inactive', 'Expired']).default('Active'),
});

export const imageUploadSchema = z.object({
  dataUrl: z.string().min(32).max(7_500_000),
  folder: z.enum(['products', 'hero', 'logo', 'banners', 'general']).optional().default('general'),
});

export const productImageAttachSchema = z.object({
  url: z.string().trim().min(5).max(1000),
  altText: z.string().trim().max(200).optional().default(''),
  provider: z.enum(['local', 'supabase', 'cloudinary', 'external']).optional().default('supabase'),
  publicId: z.string().trim().max(300).optional().default(''),
  isPrimary: z.boolean().optional().default(false),
  mimeType: z.string().trim().max(60).optional().default(''),
  fileSize: z.coerce.number().int().min(0).max(10_000_000).optional().default(0),
});

export const bannerUpsertSchema = z.object({
  id: z.string().trim().min(1).max(100).optional(),
  title: z.string().trim().min(1).max(160),
  imageUrl: z.string().trim().min(5).max(1000),
  ctaLink: z.string().trim().max(300).optional().default('/shop'),
  backdrop: z.string().trim().max(120).optional().default('bg-slate-900'),
  theme: z.enum(['light', 'dark']).optional().default('dark'),
  placement: z.enum(['hero', 'promo_duo', 'announcement']).optional().default('hero'),
  isActive: z.boolean().optional().default(true),
  displayOrder: z.coerce.number().int().min(0).max(999).optional().default(0),
});

export const homepageSectionsSettingSchema = z
  .array(
    z.object({
      id: z
        .string()
        .trim()
        .min(2)
        .max(80)
        .regex(/^[a-z0-9_]+$/i, 'Invalid section id'),
      isActive: z.boolean(),
      displayOrder: z.coerce.number().int().min(1).max(100),
      customTitle: z.string().trim().max(120).optional().default(''),
      customTitleBn: z.string().trim().max(160).optional().default(''),
    })
  )
  .min(1)
  .max(50);

const persistedMediaUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (val) => {
      if (val === '') return true;
      if (/^data:/i.test(val)) return false;
      if (/^javascript:/i.test(val)) return false;
      return val.startsWith('/') || /^https?:\/\//i.test(val);
    },
    { message: 'Image must be a permanent http(s) URL or storage path (base64 data URLs are not allowed).' }
  );

const safeLinkUrlSchema = z
  .string()
  .trim()
  .max(400)
  .refine(
    (val) => {
      if (val === '') return true;
      if (/^(javascript|data|vbscript):/i.test(val)) return false;
      return val.startsWith('/') || val.startsWith('#') || /^https?:\/\//i.test(val);
    },
    { message: 'URL must be a relative path (/...) or an http(s) URL.' }
  );

const mediaProviderSchema = z.enum(['supabase', 'cloudinary', 'external', '']).optional().default('');

export const brandingSettingSchema = z.object({
  storeName: z.string().trim().min(1).max(120).optional().default('TechVault'),
  logoUrl: persistedMediaUrlSchema.optional().default(''),
  logoAlt: z.string().trim().max(120).optional().default('TechVault'),
  logoProvider: mediaProviderSchema,
  logoPublicId: z.string().trim().max(400).optional().default(''),
});

export const heroSlideItemSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Invalid slide id'),
  title: z.string().trim().min(1, 'Heading is required').max(160),
  subtitle: z.string().trim().max(240).optional().default(''),
  description: z.string().trim().max(600).optional().default(''),
  ctaLabel: z.string().trim().max(80).optional().default(''),
  ctaLink: safeLinkUrlSchema.optional().default('/shop'),
  image: persistedMediaUrlSchema.refine((val) => val.length > 0, {
    message: 'Hero slide image is required.',
  }),
  provider: mediaProviderSchema,
  publicId: z.string().trim().max(400).optional().default(''),
  backdrop: z.string().trim().max(160).optional().default('bg-slate-900'),
  theme: z.enum(['light', 'dark']).optional().default('dark'),
  isActive: z.boolean().optional().default(true),
  displayOrder: z.coerce.number().int().min(0).max(999).optional().default(0),
});

export const heroSlideCreateSchema = heroSlideItemSchema.omit({ id: true }).extend({
  id: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Invalid slide id')
    .optional(),
});

export const heroSlidePatchSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  subtitle: z.string().trim().max(240).optional(),
  description: z.string().trim().max(600).optional(),
  ctaLabel: z.string().trim().max(80).optional(),
  ctaLink: safeLinkUrlSchema.optional(),
  image: persistedMediaUrlSchema.refine((val) => val.length > 0, {
    message: 'Hero slide image cannot be empty.',
  }).optional(),
  provider: mediaProviderSchema.optional(),
  publicId: z.string().trim().max(400).optional(),
  backdrop: z.string().trim().max(160).optional(),
  theme: z.enum(['light', 'dark']).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional(),
});

export const heroSlidesSettingSchema = z.array(heroSlideItemSchema).max(30);

export const storePolicyItemSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Invalid policy id'),
  title: z.string().trim().min(1, 'Policy title is required').max(160),
  content: z.string().trim().min(1, 'Policy content is required').max(10000),
  isActive: z.boolean().optional().default(true),
  displayOrder: z.coerce.number().int().min(0).max(999).optional().default(0),
});

export const storePolicyCreateSchema = storePolicyItemSchema.omit({ id: true }).extend({
  id: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Invalid policy id')
    .optional(),
});

export const storePolicyPatchSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  content: z.string().trim().min(1).max(10000).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional(),
});

export const storePoliciesSettingSchema = z.array(storePolicyItemSchema).max(50);

export const storeFaqItemSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Invalid FAQ id'),
  question: z.string().trim().min(1, 'Question is required').max(300),
  answer: z.string().trim().min(1, 'Answer is required').max(5000),
  isActive: z.boolean().optional().default(true),
  displayOrder: z.coerce.number().int().min(0).max(999).optional().default(0),
});

export const storeFaqCreateSchema = storeFaqItemSchema.omit({ id: true }).extend({
  id: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Invalid FAQ id')
    .optional(),
});

export const storeFaqPatchSchema = z.object({
  question: z.string().trim().min(1).max(300).optional(),
  answer: z.string().trim().min(1).max(5000).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(999).optional(),
});

export const storeFaqsSettingSchema = z.array(storeFaqItemSchema).max(100);

export const contentReorderSchema = z.object({
  orderedIds: z.array(z.string().trim().min(1).max(100)).min(1).max(100),
});

export const storeProfileSettingSchema = z.object({
  tagline: z.string().trim().max(240).optional(),
  hotline: z.string().trim().max(80).optional(),
  supportEmail: z.string().trim().email('Invalid email address').max(160).optional().or(z.literal('')),
  address: z.string().trim().max(400).optional(),
  whatsappNumber: z.string().trim().max(60).optional(),
  whatsappDefaultMessage: z.string().trim().max(400).optional(),
  announcement: z.string().trim().max(300).optional(),
  promoBannerText: z.string().trim().max(300).optional(),
  maintenanceMode: z.boolean().optional(),
  maintenanceTitle: z.string().trim().max(160).optional(),
  maintenanceMessage: z.string().trim().max(1000).optional(),
});

export const notificationsConfigSettingSchema = z.object({
  orderPlacedEmail: z.boolean(),
  lowStockAlert: z.boolean(),
  resellerApplicationAlert: z.boolean(),
  dailyDigest: z.boolean(),
});

export const changeUserRoleSchema = z.object({
  role: z.enum(['customer', 'reseller', 'admin']),
  note: z.string().trim().max(300).optional().default(''),
});

export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
    .slice(0, 3)
    .join('; ');
}
