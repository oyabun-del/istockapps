import { isPaidStatus, isTerminalStatus, type OrderDto } from '@istock/shared';
import { vi } from 'vitest';
import { api } from '../lib/api';

export function mockOrderHistory(orders: OrderDto[]) {
  const active = orders.filter((order) => !isTerminalStatus(order.status));
  const archive = orders.filter((order) => isTerminalStatus(order.status));
  const counts = {
    all: orders.length, active: active.length, archive: archive.length,
    purchased: orders.filter((order) => isPaidStatus(order.status)).length,
    activated: orders.filter((order) => order.status === 'completed').length,
  };
  return vi.spyOn(api, 'orderHistory').mockImplementation(async (tab) => ({
    orders: tab === 'all' ? orders : tab === 'active' ? active : archive, counts, nextCursor: null,
  }));
}
