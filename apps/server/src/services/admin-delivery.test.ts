import { expect, it, vi } from 'vitest';
import { BUYER, createPaidOrder, createTestContext } from '../test/fixtures.js';
import { silentLogger } from '../lib/logger.js';
import { DeliveryService } from './delivery-service.js';

it('reports a safe Install-IOS delivery error and clears the same stage after recovery', async () => {
  const ctx = createTestContext();
  const order = await createPaidOrder(ctx);
  const reportIssue = vi.fn(async () => {});
  const service = new DeliveryService({ repos: ctx.repos, delivery: ctx.delivery, notifications: ctx.notifications,
    logger: silentLogger, reportIssue });
  vi.spyOn(ctx.delivery, 'createDelivery').mockRejectedValueOnce(new Error('opaque provider diagnostics'));
  await expect(service.getDelivery(BUYER.id, order.id)).rejects.toMatchObject({ code: 'DELIVERY_PROVIDER_ERROR' });
  expect(reportIssue).toHaveBeenLastCalledWith(order.id, 'delivery', 'installios_delivery_unavailable');
  await service.getDelivery(BUYER.id, order.id);
  expect(reportIssue).toHaveBeenLastCalledWith(order.id, 'delivery', null);
});
