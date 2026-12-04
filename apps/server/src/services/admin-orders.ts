import { ADMIN_ORDER_SOURCES, type AdminFulfillment, type AdminOrder, type AdminOrderDetail, type AdminPayment, type AdminSource } from '@istock/shared';
import { z } from 'zod';
import { AppError } from '../lib/app-error.js';

export const isNumericOrderId = (id: string) => /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2_147_483_647;
export const isWataOrderId = (id: string) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);

const cursorSchema = z.object({ createdAt: z.iso.datetime(), source: z.enum(ADMIN_ORDER_SOURCES), id: z.string() })
  .refine(({ source, id }) => source === 'wata' ? isWataOrderId(id) : isNumericOrderId(id));

export type AdminOrderCursor = z.infer<typeof cursorSchema>;

export function readOrderCursor(cursor: string): AdminOrderCursor {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Некорректная страница заказов.');
  }
}

export function orderCursor(order: AdminOrder): string {
  const { createdAt, source, id } = order;
  return Buffer.from(JSON.stringify({ createdAt, source, id })).toString('base64url');
}

export interface AdminOrderQuery {
  q?: string;
  source?: AdminSource;
  payment?: AdminPayment;
  fulfillment?: AdminFulfillment;
  from?: string;
  to?: string;
  queue: 'all' | 'active' | 'attention' | 'error';
  sandbox: 'live' | 'test' | 'all';
  cursor?: AdminOrderCursor;
  limit: number;
}

export interface AdminOrders {
  list(query: AdminOrderQuery): Promise<{ orders: AdminOrder[]; nextCursor: string | null }>;
  detail(source: AdminSource, id: string): Promise<AdminOrderDetail | null>;
}
