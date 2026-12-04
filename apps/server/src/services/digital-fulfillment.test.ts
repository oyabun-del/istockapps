import { describe, expect, it, vi } from 'vitest';
import { DigitalFulfillment, type DigitalJob } from './digital-fulfillment.js';

const job: DigitalJob = {
  id: 12, paymentOrderId: 'invoice-uuid', request: { kind: 'card', categoryId: 'pubg_mobile', cardId: 'sku' },
  state: 'queued', ref: null, paidAt: new Date('2026-11-30T10:00:00Z'),
};

function setup(current = job) {
  const store = {
    due: vi.fn().mockResolvedValue([current]),
    claim: vi.fn().mockResolvedValue(true),
    save: vi.fn().mockResolvedValue(true),
  };
  const api = {
    submit: vi.fn().mockResolvedValue({ id: 'ord-42', status: 'processing' }),
    status: vi.fn().mockResolvedValue({ id: 'ord-42', status: 'completed', payload: { codes: ['TEST-CODE'] } }),
  };
  const review = vi.fn();
  return { store, api, review, worker: new DigitalFulfillment(store, api, review, () => new Date('2026-11-30T10:05:00Z')) };
}

describe('automatic digital fulfillment', () => {
  it('submits a paid order from the background and saves its provider ID', async () => {
    const { worker, store, api } = setup();
    await worker.reconcile();
    expect(api.submit).toHaveBeenCalledWith(job.request, job.paymentOrderId);
    expect(store.save).toHaveBeenCalledWith(job, expect.objectContaining({ state: 'processing', ref: 'ord-42' }));
  });

  it('skips an order already claimed by another worker', async () => {
    const { worker, store, api } = setup();
    store.claim.mockResolvedValue(false);
    await worker.reconcile();
    expect(api.submit).not.toHaveBeenCalled();
  });

  it('completes fulfillment when the provider supplies a code', async () => {
    const current: DigitalJob = { ...job, state: 'processing', ref: 'ord-42' };
    const { worker, store, api } = setup(current);
    await worker.reconcile();
    expect(api.status).toHaveBeenCalledWith('ord-42');
    expect(store.save).toHaveBeenCalledWith(current, expect.objectContaining({ state: 'completed' }));
  });

  it('keeps an ambiguous purchase for review without submitting it again', async () => {
    const { worker, api, review, store } = setup();
    api.submit.mockRejectedValue(new Error('timeout'));
    await worker.reconcile();
    expect(api.submit).toHaveBeenCalledTimes(1);
    expect(store.save).toHaveBeenCalledWith(job, expect.objectContaining({ state: 'review' }));
    expect(review).toHaveBeenCalledWith(12);
  });

  it('never resubmits after a crashed worker lost its submission response', async () => {
    const { worker, api, review } = setup({ ...job, state: 'submitting' });
    await worker.reconcile();
    expect(api.submit).not.toHaveBeenCalled();
    expect(review).toHaveBeenCalledWith(12);
  });

  it('rechecks after polling fails and never submits a second order', async () => {
    const current: DigitalJob = { ...job, state: 'processing', ref: 'ord-42' };
    const { worker, store, api } = setup(current);
    api.status.mockRejectedValue(new Error('timeout'));
    await worker.reconcile();
    expect(api.submit).not.toHaveBeenCalled();
    expect(store.save).toHaveBeenCalledWith(current, expect.objectContaining({ state: 'processing', ref: 'ord-42', nextAt: expect.any(Date) }));
  });

  it('finishes a pre-migration Stars purchase using the original FazerCards order reference', async () => {
    const current: DigitalJob = { ...job, request: { kind: 'stars', username: '@receiver', quantity: 50 },
      ref: 'ord-42', state: 'processing' };
    const { worker, api, store } = setup(current);
    api.status.mockResolvedValue({ id: 'ord-42', status: 'completed' });
    await worker.reconcile();
    expect(api.submit).not.toHaveBeenCalled();
    expect(api.status).toHaveBeenCalledExactlyOnceWith('ord-42');
    expect(store.save).toHaveBeenCalledWith(current, { state: 'completed', ref: 'ord-42', nextAt: null });
  });

  it('requests a review after a supplier refund', async () => {
    const current: DigitalJob = { ...job, state: 'processing', ref: 'ord-42' };
    const { worker, api, review } = setup(current);
    api.status.mockResolvedValue({ id: 'ord-42', status: 'refund' });
    await worker.reconcile();
    expect(review).toHaveBeenCalledWith(12);
  });

  it('completes a top-up after supplier confirmation without waiting for a code', async () => {
    const current: DigitalJob = { ...job, request: { kind: 'topup', steamLogin: 'buyer', amount: '100.00' } };
    const { worker, api, store } = setup(current);
    api.submit.mockResolvedValue({ id: 'ord-42', status: 'completed' });
    await worker.reconcile();
    expect(store.save).toHaveBeenCalledWith(current, { state: 'completed', ref: 'ord-42', nextAt: null });
  });
});
