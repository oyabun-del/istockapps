import { createHash, randomBytes } from 'node:crypto';

const LINK_MS = 5 * 60_000;
export const ADMIN_SESSION_SECONDS = 8 * 60 * 60;

export interface AdminGrant {
  tokenHash: string;
  adminId: bigint;
  kind: 'link' | 'session';
  expiresAt: Date;
}

export interface AdminGrantStore {
  create(grant: AdminGrant): Promise<void>;
  consume(tokenHash: string, now: Date): Promise<bigint | null>;
  findSession(tokenHash: string, now: Date): Promise<bigint | null>;
  revoke(tokenHash: string): Promise<void>;
}

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class AdminAccess {
  constructor(
    private readonly store: AdminGrantStore,
    private readonly adminIds: readonly number[],
    private readonly publicUrl: string,
    private readonly now = () => new Date(),
  ) {}

  async link(adminId: number): Promise<string | null> {
    if (!this.adminIds.includes(adminId)) return null;
    const token = randomBytes(32).toString('base64url');
    await this.store.create({ tokenHash: hash(token), adminId: BigInt(adminId), kind: 'link',
      expiresAt: new Date(this.now().getTime() + LINK_MS) });
    const url = new URL('/admin/', this.publicUrl);
    url.hash = 'login=' + token;
    return url.href;
  }

  async exchange(token: string): Promise<string | null> {
    const now = this.now();
    const adminId = await this.store.consume(hash(token), now);
    if (adminId === null || !this.adminIds.includes(Number(adminId))) return null;
    const session = randomBytes(32).toString('base64url');
    await this.store.create({ tokenHash: hash(session), adminId, kind: 'session',
      expiresAt: new Date(now.getTime() + ADMIN_SESSION_SECONDS * 1000) });
    return session;
  }

  async identify(token: string): Promise<number | null> {
    const adminId = await this.store.findSession(hash(token), this.now());
    return adminId !== null && this.adminIds.includes(Number(adminId)) ? Number(adminId) : null;
  }

  revoke(token: string): Promise<void> {
    return this.store.revoke(hash(token));
  }
}
