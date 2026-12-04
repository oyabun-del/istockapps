import type { PrismaClient } from '@prisma/client';
import type { FazerPurchase } from '../../providers/fazercards.js';
import type { DigitalJob, DigitalJobs, DigitalResult, DigitalState } from '../../services/digital-fulfillment.js';

const LEASE_MS = 120_000;

export class PrismaDigitalJobs implements DigitalJobs {
  constructor(private readonly db: PrismaClient) {}

  async due(now: Date): Promise<DigitalJob[]> {
    const orders = await this.db.order.findMany({
      where: {
        status: 'paid',
        isSandbox: false,
        paidAt: { not: null },
        OR: [
          { digitalState: 'queued' },
          { digitalState: { in: ['submitting', 'processing'] }, digitalNextAt: { lte: now } },
        ],
      },
      orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
      take: 10,
      select: { id: true, paymentOrderId: true, paidAt: true, digitalRequest: true, digitalState: true, digitalRef: true },
    });
    return orders.map((order) => ({
      id: order.id, paymentOrderId: order.paymentOrderId, paidAt: order.paidAt!,
      request: order.digitalRequest as FazerPurchase,
      state: order.digitalState as DigitalState, ref: order.digitalRef,
    }));
  }

  async claim(job: DigitalJob, now: Date): Promise<boolean> {
    const leaseUntil = new Date(now.getTime() + LEASE_MS);
    const result = await this.db.order.updateMany({
      where: {
        id: job.id, status: 'paid', isSandbox: false, digitalState: job.state,
        ...(job.state !== 'queued' && { digitalNextAt: { lte: now } }),
      },
      data: { digitalNextAt: leaseUntil, digitalState: job.state === 'queued' ? 'submitting' : job.state },
    });
    if (result.count) job.leaseUntil = leaseUntil;
    return result.count === 1;
  }

  async save(job: DigitalJob, result: DigitalResult): Promise<boolean> {
    if (!job.leaseUntil) return false;
    const updated = await this.db.order.updateMany({
      where: { id: job.id, status: 'paid', digitalNextAt: job.leaseUntil,
        digitalState: job.state === 'queued' ? 'submitting' : job.state },
      data: {
        digitalState: result.state, digitalRef: result.ref, digitalNextAt: result.nextAt, adminDigitalIssue: result.issue ?? null,
        ...(result.state === 'completed' && { status: 'completed', completedAt: new Date() }),
      },
    });
    return updated.count === 1;
  }
}
