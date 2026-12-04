import type { OrderStatus } from '@istock/shared';
import type {
  Broadcast,
  BroadcastPatch,
  BroadcastStatus,
  CodeWaitAttempt,
  NewCodeWaitAttempt,
  NewOrder,
  NewPromoCode,
  Order,
  OrderPatch,
  PromoCode,
  SalesSummary,
  User,
} from '../domain/models.js';

export interface UserRepository {
  upsert(user: User): Promise<User>;
  findById(id: number): Promise<User | null>;
  /** Ids of users the bot can still write to, ascending, after `afterId` (null = from the start). */
  listRecipients(afterId: number | null, limit: number): Promise<number[]>;
  countRecipients(): Promise<number>;
  /** `at` = when a message failed with 403; null when the user started the bot again. */
  setBotBlockedAt(id: number, at: Date | null): Promise<void>;
}

export interface OrderRepository {
  create(order: NewOrder): Promise<Order>;
  findById(id: number): Promise<Order | null>;
  findByPaymentOrderId(paymentOrderId: string): Promise<Order | null>;
  reserveStarsCheckout(id: number, checkoutId: string, version: number): Promise<boolean>;
  replaceStarsInvoice(id: number, version: number, url: string): Promise<Order | null>;
  refund(id: number, paymentId: string, sandbox: boolean, at: Date): Promise<Order | null>;
  /** Newest unpaid order with a payment link for exactly this set of apps (order of ids does not matter). */
  findPendingForApps(userId: number, appIds: readonly string[], createdAfter: Date): Promise<Order | null>;
  listByUser(userId: number, limit: number): Promise<Order[]>;
  historyPage(userId: number, statuses: readonly OrderStatus[], cursor: number | undefined, limit: number): Promise<{
    page: Order[];
    totals: { status: OrderStatus; count: number }[];
  }>;
  /** Due provider checks ordered by next attempt. Closed invoices are eligible within the late-payment window. */
  listForPaymentSync(statuses: readonly OrderStatus[], createdAfter: Date, due: Date, limit: number): Promise<Order[]>;
  /** Unconditional field update (never changes status). */
  update(id: number, patch: Omit<OrderPatch, 'status'>): Promise<Order>;
  /** Sets `codeReceivedAt` only if it is still empty; null when another request set it first. */
  markCodeReceived(id: number, at: Date): Promise<Order | null>;
  /**
   * Atomic compare-and-set: applies `patch` only if the current status is one of `from`.
   * Returns the updated order, or null if the status did not match (concurrent change).
   */
  transition(id: number, from: readonly OrderStatus[], patch: OrderPatch & { status: OrderStatus }): Promise<Order | null>;
  /** Apps of the code's orders that hold a place (see holdsPromoApps in domain/promo). */
  countPromoApps(promoCodeId: number, holdSince: Date): Promise<number>;
  /**
   * Creates the order only if the code still covers its apps; the check and the insert are atomic,
   * so two checkouts at once never overrun the limit. null when the code has no room left.
   */
  createWithinPromo(order: NewOrder & { promoCodeId: number }, maxApps: number, holdSince: Date): Promise<Order | null>;
}

export interface CodeWaitAttemptRepository {
  create(attempt: NewCodeWaitAttempt): Promise<CodeWaitAttempt>;
  /** Newest attempt for the group, or null. */
  findLatest(orderId: number, groupId: string): Promise<CodeWaitAttempt | null>;
  findByWaitId(orderId: number, waitId: string): Promise<CodeWaitAttempt | null>;
  setWaitId(id: number, waitId: string): Promise<void>;
}

export interface OrderEventRepository {
  add(orderId: number, type: string, data?: Record<string, unknown>): Promise<void>;
  addOnce(orderId: number, type: string, key: string, data: Record<string, unknown>): Promise<boolean>;
  has(orderId: number, type: string): Promise<boolean>;
}

export interface BroadcastRepository {
  create(authorId: number): Promise<Broadcast>;
  findById(id: number): Promise<Broadcast | null>;
  /** The author's broadcast that is still being prepared, or null. */
  findOpenDraft(authorId: number): Promise<Broadcast | null>;
  /** Oldest first. */
  listByStatus(status: BroadcastStatus): Promise<Broadcast[]>;
  /** Unconditional field update (never changes status). */
  update(id: number, patch: Omit<BroadcastPatch, 'status'>): Promise<Broadcast>;
  /** Atomic compare-and-set, like OrderRepository.transition. */
  transition(
    id: number,
    from: readonly BroadcastStatus[],
    patch: BroadcastPatch & { status: BroadcastStatus },
  ): Promise<Broadcast | null>;
}

/** Shop-wide string values by key. */
export interface SettingRepository {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  /** Writes `value` only if the current one is `expected` (null = not set yet); false when someone else wrote first. */
  compareAndSet(key: string, expected: string | null, value: string): Promise<boolean>;
}

export interface PromoCodeRepository {
  /** null when the code is already taken. */
  create(promo: NewPromoCode): Promise<PromoCode | null>;
  findByCode(code: string): Promise<PromoCode | null>;
  /** Newest first. */
  list(): Promise<PromoCode[]>;
  /** Sets disabledAt (kept if already set); null when there is no such code. */
  disable(code: string, at: Date): Promise<PromoCode | null>;
}

/** `from` null means since the first order. */
export interface DateRange {
  from: Date | null;
  to: Date;
}

export interface StatsRepository {
  summary(range: DateRange): Promise<SalesSummary>;
}

export interface Repositories {
  users: UserRepository;
  orders: OrderRepository;
  orderEvents: OrderEventRepository;
  codeWaits: CodeWaitAttemptRepository;
  broadcasts: BroadcastRepository;
  settings: SettingRepository;
  promoCodes: PromoCodeRepository;
  stats: StatsRepository;
}
