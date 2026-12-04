export const ADMIN_ORDER_SOURCES = ['install', 'fazer', 'wata'] as const;
export const ADMIN_PAYMENT_STATES = ['pending', 'paid', 'failed', 'closed', 'refunded', 'review', 'unknown'] as const;
export const ADMIN_FULFILLMENT_STATES = [
  'waiting', 'queued', 'processing', 'download', 'activation', 'completed', 'review', 'failed', 'closed', 'unknown',
] as const;
export const MARKUP_CATEGORIES = [
  'steam_topup', 'steam_gift', 'playstation', 'roblox', 'pubg_mobile', 'pubg_battlegrounds', 'apple', 'telegram_stars',
] as const;

export type AdminSource = (typeof ADMIN_ORDER_SOURCES)[number];
export type AdminPayment = (typeof ADMIN_PAYMENT_STATES)[number];
export type AdminFulfillment = (typeof ADMIN_FULFILLMENT_STATES)[number];
export type MarkupCategory = (typeof MARKUP_CATEGORIES)[number];

export interface AdminOrder {
  source: AdminSource;
  id: string;
  rawStatus: string;
  payment: AdminPayment;
  fulfillment: AdminFulfillment;
  method: string;
  amountKopecks: number;
  amountStars: number | null;
  buyerId: string | null;
  username: string | null;
  title: string;
  sandbox: boolean;
  issue: string | null;
  error: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminOrderDetail extends AdminOrder {
  items: { name: string; priceKopecks: number; discountKopecks: number }[];
  events: { type: string; at: string }[];
  deadline: string | null;
  nextCheckAt: string | null;
  paymentRef: string | null;
  fulfillmentRef: string | null;
}
export interface AdminOrdersPage {
  orders: AdminOrder[];
  nextCursor: string | null;
}

export type PriceRules = Record<string, number>;
export type PriceEdit = { key: string; value: number | null };
export type PriceChange = { key: string; before: number | null; after: number | null };
export type PriceAudit = { version: number; actor: string | null; at: string; changes: PriceChange[] };
export const ADMIN_PRICE_PAGE_SIZE = 30;
export type PriceHistoryQuery = { before?: number; key?: string; from?: string };
export type PriceRevision = PriceAudit & { rules: PriceRules };
export type AdminPricing = PriceRevision & {
  apps: { id: string; name: string }[];
  rates: { fazerRubPerUsd: number | null; kopecksPerStar: number | null };
  enabled: { install: boolean; fazer: boolean; wata: boolean };
};

export type PriceSample = { kind: 'install'; appId: string }
  | { kind: 'fazer'; category: MarkupCategory; costUsd: string }
  | { kind: 'wata'; username: string; count: number };

export type PricePreview = {
  before: number;
  after: number;
  base: number;
  limited: boolean;
  at: string;
};
