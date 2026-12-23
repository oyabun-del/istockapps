import type { OrderStatus } from './order-status.js';

// ---------- Envelope ----------

export interface ApiSuccess<T> {
  success: true;
  data: T;
  error: null;
}

export interface ApiFailure {
  success: false;
  data: null;
  error: { code: ErrorCode; message: string };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export const ERROR_CODES = [
  'UNAUTHORIZED',
  'NOT_SUBSCRIBED',
  'SUBSCRIPTION_CHECK_FAILED',
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'INVALID_STATE',
  'PAYMENT_METHOD_UNAVAILABLE',
  'PAYMENT_PROVIDER_ERROR',
  'DELIVERY_PROVIDER_ERROR',
  'CATALOG_PROVIDER_ERROR',
  'PRICE_CHANGED',
  'ORDER_AMOUNT_TOO_LARGE',
  'PAYMENTS_CLOSED',
  'PROMO_INVALID',
  'PROMO_LIMIT_REACHED',
  'TOO_MANY_REQUESTS',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

// ---------- Payment ----------

/**
 * CARD and CRYPTO remain readable for historical orders.
 * PROMO: the order was covered in full by a free promo code; no invoice was opened.
 */
export const PAYMENT_METHODS = ['SBP', 'CISPAY_SBP', 'CARD', 'CRYPTO', 'PROMO', 'XTR'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Methods for new app orders, in the order the cart shows them. */
export const ACTIVE_PAYMENT_METHODS = ['SBP', 'XTR'] as const satisfies readonly PaymentMethod[];
export type ActivePaymentMethod = (typeof ACTIVE_PAYMENT_METHODS)[number];

export const DIGITAL_PAYMENT_METHOD = 'CISPAY_SBP' satisfies PaymentMethod;

export interface PaymentMethodDto {
  method: ActivePaymentMethod;
  kopecksPerStar?: number;
}

export interface DigitalPaymentMethodDto {
  method: typeof DIGITAL_PAYMENT_METHOD;
}

/**
 * Who may open new invoices: everyone, only buyers with a promo code, or nobody.
 * Invoices opened earlier are honoured in every mode.
 */
export const PAYMENTS_MODES = ['open', 'promo', 'closed'] as const;
export type PaymentsMode = (typeof PAYMENTS_MODES)[number];

export interface CheckoutDto {
  paymentsMode: PaymentsMode;
}

/** Promo codes: 6–32 latin letters, digits, "_" or "-" (short ones are easy to guess); stored upper case. */
export const PROMO_CODE_PATTERN = /^[A-Z0-9_-]{6,32}$/;

export function normalizePromoCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export interface PromoCheckInput {
  code: string;
}

/**
 * access: lets the buyer pay while payments are open by promo code only; the buyer still pays.
 * free: covers the whole order, no payment is taken; works while payments are open or promo only.
 */
export const PROMO_KINDS = ['access', 'free'] as const;
export type PromoKind = (typeof PROMO_KINDS)[number];

export interface PromoCheckDto {
  /** Normalized code, as the buyer should send it with the order. */
  code: string;
  /** Apps the code still covers; an order with more apps is refused. */
  appsLeft: number;
  /** The code pays for the order itself: the cart is free. */
  isFree: boolean;
}

// ---------- Catalog ----------

export interface CategoryDto {
  count?: number;
  id: string;
  title: string;
  /** Material Symbols icon name; must be listed in apps/miniapp/src/lib/icons.ts, otherwise a fallback is shown. */
  icon: string;
}

export interface AppDto {
  id: string;
  name: string;
  subtitle: string;
  iconUrl: string;
  categoryId: string;
  priceKopecks: number;
  version: string | null;
  minIos: string | null;
}

// ---------- Orders ----------

export type DigitalPurchaseInput =
  | { kind: 'card'; categoryId: string; cardId: string }
  | { kind: 'topup'; steamLogin: string; amount: string }
  | { kind: 'gift'; appId: number; subId: number; region: string; inviteUrl: string };
export type DigitalProductKind = DigitalPurchaseInput['kind'];

export const TELEGRAM_STARS_USERNAME_PATTERN = /^@?[A-Za-z0-9_]{5,32}$/;
export interface DigitalOfferDto {
  id: string;
  name: string;
  priceKopecks: number;
}

export interface DigitalGameDto {
  appid: number;
  name: string;
}

export interface DigitalEditionDto {
  subId: number;
  name: string;
  regions: { region: string; priceKopecks: number }[];
}

export interface DigitalCardCategoryDto {
  id: string;
  name: string;
  section: 'app-store' | 'playstation' | 'roblox' | 'pubg';
  regionCode?: string;
}

export interface DigitalCatalogDto {
  enabled: boolean;
  kinds: readonly DigitalProductKind[];
  categories: DigitalCardCategoryDto[];
}

export interface DigitalCheckoutInput {
  purchase: DigitalPurchaseInput;
  expectedTotalKopecks: number;
  paymentMethod: typeof DIGITAL_PAYMENT_METHOD;
}

export const ORDER_HISTORY_TABS = ['all', 'active', 'archive'] as const;
export type OrderHistoryTab = (typeof ORDER_HISTORY_TABS)[number];
export type OrderHistoryCounts = Record<OrderHistoryTab | 'purchased' | 'activated', number>;

export interface OrderHistoryPage {
  orders: OrderDto[];
  counts: OrderHistoryCounts;
  nextCursor: number | null;
}

export interface OrderItemDto {
  id: string;
  name: string;
  iconUrl: string;
  priceKopecks: number;
  discountKopecks: number;
}

export interface OrderDto {
  id: number;
  amountStars?: number;
  digital?: { kind: DigitalProductKind | 'stars'; needsReview: boolean };
  status: OrderStatus;
  /** At least one app, in the order the buyer added them. */
  items: OrderItemDto[];
  /** Sum of app prices before the bulk discount. */
  subtotalKopecks: number;
  discountKopecks: number;
  /** What the buyer pays: subtotal minus discount. */
  amountKopecks: number;
  paymentMethod: PaymentMethod;
  paymentUrl: string | null;
  /** When the unpaid invoice expires (ISO); null once the order is no longer awaiting payment. */
  expiresAt: string | null;
  /** Deadline of the delivery once it was issued (ISO); the first code request moves it closer. */
  deliveryExpiresAt: string | null;
  createdAt: string;
  /** The login code step is done (code received or not asked by Apple); unlocks the last step. */
  isCodeReceived: boolean;
  paidAt: string | null;
  completedAt: string | null;
}

/**
 * available — links work; replacing — the account was blocked and a free replacement is being found;
 * revoked — access was withdrawn for good; expired — the delivery window is over;
 * unavailable — no links right now for another reason.
 */
export const DELIVERY_STATES = ['available', 'replacing', 'revoked', 'expired', 'unavailable'] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

export interface DeliveryAppDto {
  id: string;
  name: string;
  state: DeliveryState;
  /** Only present while the app is available. */
  links: { main: string; reserve: string } | null;
  /**
   * While replacing: seconds until the new account is due, counted from when the response was sent
   * (so no clocks are compared). null when the time is unknown or already reached.
   */
  replacementInSeconds: number | null;
}

/** One Apple account; its apps share login, password and confirmation codes. */
export interface DeliveryGroupDto {
  id: string;
  state: DeliveryState;
  expiresAt: string;
  /** Explanation from the delivery API when access was revoked. */
  message: string | null;
  codesLeft: number;
  apps: DeliveryAppDto[];
}

/**
 * Time the delivery API gives the buyer: to download and sign in before the first code request, and
 * to finish activation after it. The first code request shortens the whole order, links included.
 */
export interface DeliveryLimitsDto {
  installSeconds: number;
  activationSeconds: number;
}

/** Fresh snapshot of the delivery: always replaces the previous one as a whole. */
export interface DeliveryDto {
  /** Current deadline of the whole order; it moves closer once the first code is requested. */
  expiresAt: string;
  /** Limits of this order from the delivery API; null when it did not send them. */
  limits: DeliveryLimitsDto | null;
  /** When the shortened activation window started; null until the first code request. */
  activationStartedAt: string | null;
  /** Test mode of the delivery API: nothing is really charged. */
  isSandbox: boolean;
  groups: DeliveryGroupDto[];
  /** Some apps are waiting for a replacement account; the client should poll. */
  isReplacing: boolean;
}

export interface CredentialsDto {
  groups: Array<{ groupId: string; login: string; password: string }>;
}

export const CODE_WAIT_STATUSES = ['active', 'succeeded', 'code_expired', 'timed_out', 'cancelled'] as const;
export type CodeWaitStatus = (typeof CODE_WAIT_STATUSES)[number];

export interface CodeWaitDto {
  id: string;
  groupId: string;
  status: CodeWaitStatus;
  /** Present only while status is "succeeded" and the code is still fresh. */
  code: string | null;
  /**
   * Seconds the code keeps working, counted from when this response was received.
   * Relative on purpose: the device clock may be minutes off the server's.
   */
  codeTtlSeconds: number | null;
  /** When the wait for a code ends (ISO). */
  deadlineAt: string | null;
}

export interface StartCodeInput {
  groupId: string;
}

// ---------- User ----------

/** Who runs the shop, as the documents name it. */
export interface SellerDto {
  name: string;
  /** Address for personal data requests. */
  email: string;
}

export interface MeDto {
  user: { id: number; firstName: string; username: string | null; photoUrl: string | null };
  isSubscribed: boolean;
  /** False: the shop is open to everyone, so the channel is not shown at all. */
  isSubscriptionRequired: boolean;
  channelUrl: string;
  supportUrl: string;
  /** Seller named in the terms and privacy policy; null only in development. */
  seller: SellerDto | null;
  /** Shown in the cart before an order exists; each order then uses the limits from the delivery API. */
  deliveryLimits: DeliveryLimitsDto;
  /** Unknown values are null (e.g. the bot cannot read the channel). */
  channel: { title: string | null; subscriberCount: number | null };
}

export interface SubscriptionDto {
  isSubscribed: boolean;
}

// ---------- Requests ----------

export interface CatalogQuery {
  q?: string;
  category?: string;
}

export interface CreateOrderInput {
  /** Distinct app ids, 1..MAX_ORDER_ITEMS. */
  appIds: string[];
  paymentMethod: ActivePaymentMethod;
  /** Total the buyer saw; the order is refused with PRICE_CHANGED if the server's total differs. */
  expectedTotalKopecks?: number;
  /**
   * Required while payments are open only by promo code. While they are open to everyone only a free
   * code changes anything; an unknown code is refused in every mode.
   */
  promoCode?: string;
}
