import { redemptionCodes, type FazerCards, type FazerPurchase } from '../providers/fazercards.js';

export type DigitalState = 'queued' | 'submitting' | 'processing' | 'completed' | 'review';

export interface DigitalJob {
  id: number;
  paymentOrderId: string;
  request: FazerPurchase;
  state: DigitalState;
  ref: string | null;
  paidAt: Date;
  leaseUntil?: Date;
}

export interface DigitalResult {
  state: DigitalState;
  ref: string | null;
  nextAt: Date | null;
  issue?: 'fazer_timeout' | 'fazer_uncertain' | 'fazer_reference_mismatch' | 'fazer_supplier_failed' | 'fazer_unavailable';
}

export interface DigitalJobs {
  due(now: Date): Promise<DigitalJob[]>;
  claim(job: DigitalJob, now: Date): Promise<boolean>;
  save(job: DigitalJob, result: DigitalResult): Promise<boolean>;
}

const MAX_WAIT_MS = 60 * 60 * 1000;
const POLL_DELAY_MS = 30_000;

export class DigitalFulfillment {
  constructor(
    private readonly store: DigitalJobs,
    private readonly api: Pick<FazerCards, 'submit' | 'status'>,
    private readonly notifyReview: (id: number) => void,
    private readonly now = () => new Date(),
  ) {}

  async reconcile(): Promise<void> {
    for (const job of await this.store.due(this.now())) {
      if (!await this.store.claim(job, this.now())) continue;
      const result = await this.fulfill(job);
      if (await this.store.save(job, result) && result.state === 'review') this.notifyReview(job.id);
    }
  }

  private async fulfill(job: DigitalJob): Promise<DigitalResult> {
    const review: DigitalResult = { state: 'review', ref: job.ref, nextAt: null };
    const now = this.now().getTime();
    if (job.state === 'submitting') return { ...review, issue: 'fazer_uncertain' };
    if (now - job.paidAt.getTime() >= MAX_WAIT_MS) return { ...review, issue: 'fazer_timeout' };
    const nextAt = new Date(now + POLL_DELAY_MS);
    try {
      const order = job.ref
        ? await this.api.status(job.ref)
        : await this.api.submit(job.request, job.paymentOrderId);
      if (job.ref && order.id !== job.ref) return { ...review, issue: 'fazer_reference_mismatch' };
      if (order.status === 'completed' && (job.request.kind !== 'card' || redemptionCodes(order).length)) {
        return { state: 'completed', ref: order.id, nextAt: null };
      }
      if (['failed', 'refund', 'refunded', 'cancelled'].includes(order.status)) {
        return { ...review, ref: order.id, issue: 'fazer_supplier_failed' };
      }
      return { state: 'processing', ref: order.id, nextAt };
    } catch {
      // The supplier publishes no minimum lifetime for deduplication. Never blindly replay a purchase.
      return job.ref ? { state: 'processing', ref: job.ref, nextAt, issue: 'fazer_unavailable' }
        : { ...review, issue: 'fazer_uncertain' };
    }
  }
}
