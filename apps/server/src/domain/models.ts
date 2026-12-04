import type { OrderStatus, PaymentMethod, PromoKind } from '@istock/shared';
import type { FazerPurchase } from '../providers/fazercards.js';
import type { DigitalState } from '../services/digital-fulfillment.js';

export interface User {
  id: number;
  firstName: string;
  lastName: string | null;
  username: string | null;
  photoUrl: string | null;
}

/** One app of an order, priced when the order was created. */
export interface OrderItem {
  appId: string;
  appName: string;
  appIconUrl: string;
  priceKopecks: number;
  discountKopecks: number;
}

export interface Order {
  id: number;
  paymentOrderId: string;
  userId: number;
  /** At least one app, in the order the buyer added them. */
  items: OrderItem[];
  /** Sum of app prices before the bulk discount. */
  subtotalKopecks: number;
  discountKopecks: number;
  /** What the buyer pays (subtotal minus discount); checked against the payment. */
  amountKopecks: number;
  amountStars?: number;
  starsCheckoutId?: string | null;
  starsInvoiceVersion?: number;
  nextPaymentSyncAt?: Date;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
  paymentId: string | null;
  paymentUrl: string | null;
  paymentSyncedAt: Date | null;
  /** Paid with a test payment; kept out of revenue. */
  isSandbox: boolean;
  /** The promo code the order was let through with (payments open by promo code only). */
  promoCodeId: number | null;
  /** Order id in the delivery API; null until the delivery is created after payment. */
  deliveryRef: string | null;
  /** Last known delivery deadline from the delivery API. */
  deliveryExpiresAt: Date | null;
  digitalRequest?: FazerPurchase;
  digitalState?: DigitalState;
  digitalRef?: string;
  /** The buyer received a login code (or said Apple did not ask for one); unlocks the last step. */
  codeReceivedAt: Date | null;
  paidAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
}

export type NewOrder = Pick<
  Order,
  | 'paymentOrderId'
  | 'userId'
  | 'items'
  | 'subtotalKopecks'
  | 'discountKopecks'
  | 'amountKopecks'
  | 'paymentMethod'
  | 'status'
> &
  Partial<Pick<Order, 'promoCodeId' | 'digitalRequest' | 'digitalState' | 'amountStars'>>;

export type OrderPatch = Partial<
  Pick<
    Order,
    | 'status'
    | 'paymentId'
    | 'paymentUrl'
    | 'nextPaymentSyncAt'
    | 'paymentSyncedAt'
    | 'isSandbox'
    | 'deliveryRef'
    | 'deliveryExpiresAt'
    | 'digitalState'
    | 'digitalRef'
    | 'codeReceivedAt'
    | 'paidAt'
    | 'completedAt'
  >
>;

/** Lets a buyer pay while payments are open by promo code only, or pays for the order itself (free). */
export interface PromoCode {
  id: number;
  /** Upper case, matches PROMO_CODE_PATTERN. */
  code: string;
  kind: PromoKind;
  /** Apps the code covers in total, across all buyers and orders. */
  maxApps: number;
  /** Admin who created the code. */
  createdBy: number;
  disabledAt: Date | null;
  createdAt: Date;
}

export type NewPromoCode = Pick<PromoCode, 'code' | 'maxApps' | 'createdBy' | 'kind'>;

/** Sales of a period; revenue figures leave out test payments, which are counted on their own. */
export interface SalesSummary {
  starsOrders?: number;
  revenueStars?: number;
  refundedStars?: number;
  /** Orders paid in the period and not refunded. */
  paidOrders: number;
  appsSold: number;
  revenueKopecks: number;
  discountKopecks: number;
  buyers: number;
  /** Of paidOrders: let through by a promo code. */
  promoOrders: number;
  /** Orders handed out for free by a promo code; never part of the paid figures above. */
  freeOrders: number;
  freeApps: number;
  sandboxOrders: number;
  sandboxKopecks: number;
  /** Orders opened in the period, whatever happened to them. */
  createdOrders: number;
  /** Refunds made in the period (the order may have been paid earlier). */
  refunds: number;
  refundedKopecks: number;
  newUsers: number;
  /** Best sellers, most sold first. */
  topApps: Array<{ name: string; count: number }>;
}

/** One explicit attempt to receive a login code. Holds no code, only ids to resume the attempt. */
export interface CodeWaitAttempt {
  id: number;
  orderId: number;
  groupId: string;
  /** Reused by network retries of this attempt so the API never starts a second wait. */
  idempotencyKey: string;
  /** Known once the API accepted the attempt. */
  waitId: string | null;
  createdAt: Date;
}

export type NewCodeWaitAttempt = Pick<CodeWaitAttempt, 'orderId' | 'groupId' | 'idempotencyKey'>;

/** An inline keyboard button. Broadcasts carry only url and web_app ones; callback buttons are the admin's controls. */
export type InlineButton =
  | { kind: 'url'; text: string; url: string; iconCustomEmojiId?: string }
  | { kind: 'web_app'; text: string; url: string; iconCustomEmojiId?: string }
  | { kind: 'callback'; text: string; data: string };

export type BroadcastButton = Exclude<InlineButton, { kind: 'callback' }>;

/** Rows of buttons; an empty list means no keyboard. */
export type Keyboard<T extends InlineButton = InlineButton> = readonly (readonly T[])[];

/**
 * Telegram formatting entity stored verbatim (UTF-16 offset/length) so broadcasts preserve
 * custom (premium) emojis and rich formatting without lossy HTML/Markdown re-serialization.
 */
export type BroadcastEntity =
  | {
      type:
        | 'bold'
        | 'italic'
        | 'underline'
        | 'strikethrough'
        | 'spoiler'
        | 'blockquote'
        | 'expandable_blockquote'
        | 'code';
      offset: number;
      length: number;
    }
  | { type: 'pre'; offset: number; length: number; language?: string }
  | { type: 'text_link'; offset: number; length: number; url: string }
  | {
      type: 'text_mention';
      offset: number;
      length: number;
      user: { id: number; is_bot: boolean; first_name: string; last_name?: string; username?: string };
    }
  | { type: 'custom_emoji'; offset: number; length: number; custom_emoji_id: string }
  | {
      type: 'date_time';
      offset: number;
      length: number;
      unix_time: number;
      date_time_format: 'r' | `${'w' | ''}${'d' | 'D' | ''}${'t' | 'T' | ''}`;
    };

/** Media types that support spoiler and caption position options in Bot API. */
export type VisualMediaBroadcastKind = 'photo' | 'video' | 'animation';
/** Media types that support caption + caption_entities in Bot API. */
export type CaptionedMediaBroadcastKind = 'document' | 'audio' | 'voice';
/** Media types without captions. */
export type PlainMediaBroadcastKind = 'video_note' | 'sticker';

/** Snapshot of an admin broadcast message sent directly via Bot API send* methods. */
export type BroadcastContent =
  | {
      kind: 'text';
      text: string;
      entities?: readonly BroadcastEntity[];
      linkPreviewDisabled?: boolean;
    }
  | {
      kind: VisualMediaBroadcastKind;
      fileId: string;
      caption?: string;
      captionEntities?: readonly BroadcastEntity[];
      hasSpoiler?: boolean;
      showCaptionAboveMedia?: boolean;
    }
  | {
      kind: CaptionedMediaBroadcastKind;
      fileId: string;
      caption?: string;
      captionEntities?: readonly BroadcastEntity[];
    }
  | {
      kind: PlainMediaBroadcastKind;
      fileId: string;
    };

/**
 * awaiting_content → draft ⇄ awaiting_buttons → sending → done.
 * cancelled and failed are final too; failed means the source message is gone.
 */
export type BroadcastStatus =
  | 'awaiting_content'
  | 'awaiting_buttons'
  | 'draft'
  | 'sending'
  | 'done'
  | 'cancelled'
  | 'failed';

/** The admin's message that every user receives a copy of. */
export interface MessageRef {
  chatId: number;
  messageId: number;
}

export interface BroadcastCounters {
  sent: number;
  /** The user blocked the bot or deleted the account. */
  blocked: number;
  failed: number;
}

export interface Broadcast extends BroadcastCounters {
  id: number;
  authorId: number;
  status: BroadcastStatus;
  /** Structured message snapshot; null falls back to copyMessage via `source`. */
  content: BroadcastContent | null;
  /** null until the admin sends the message. */
  source: MessageRef | null;
  buttons: Keyboard<BroadcastButton>;
  progressMessageId: number | null;
  /** Last user id handled; sending resumes after it. */
  cursorUserId: number | null;
  /** Recipients counted when sending started. */
  total: number;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}

export type BroadcastPatch = Partial<
  Pick<
    Broadcast,
    | 'status'
    | 'content'
    | 'source'
    | 'buttons'
    | 'progressMessageId'
    | 'cursorUserId'
    | 'total'
    | 'sent'
    | 'blocked'
    | 'failed'
    | 'startedAt'
    | 'finishedAt'
  >
>;
