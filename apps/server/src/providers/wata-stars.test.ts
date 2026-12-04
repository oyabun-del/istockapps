import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { WataStars } from './wata-stars.js';

const order = { id: '3574925d-ef4e-415e-aa40-ace81fa23215', username: 'buyer', count: 50, amountKopecks: 7501 };
const receipt = { orderId: order.id, username: '@Buyer', count: 50, amount: 75.01 };
describe('WATA Digital Goods', () => {
  it('checks the recipient, uses RUB minimum and rounds once on the total', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ starPrice: 1.4, minPrice: 1.5001 }));
    await expect(new WataStars('test', 0, fetcher).quote('buyer', 50)).resolves.toBe(7501);
    expect(fetcher).toHaveBeenCalledWith('https://dg-api.wata.pro/api/stars/price?username=buyer',
      expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer test' }) }));
  });

  it('sends one RUB amount and verifies the details returned with the payment link', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ...receipt, paymentLink: 'https://pay.example/invoice' }));
    const api = new WataStars('test', 0, fetcher);
    await expect(api.create(order, 'https://shop.example/return')).resolves.toBe('https://pay.example/invoice');
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toMatchObject({ orderId: order.id, amount: 75.01, count: 50, username: 'buyer' });
    fetcher.mockResolvedValue(Response.json({ ...receipt, username: 'someone_else', status: 'Success' }));
    await expect(api.status(order)).rejects.toThrow('mismatch');
  });

  it('verifies a WATA signature against the original request bytes', async () => {
    const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const fetcher = vi.fn().mockResolvedValue(Response.json({ value: keys.publicKey.export({ type: 'spki', format: 'pem' }) }));
    const api = new WataStars('test', 0, fetcher);
    const raw = Buffer.from(JSON.stringify({ orderId: order.id }));
    const sig = sign('RSA-SHA512', raw, keys.privateKey).toString('base64');
    expect(await api.authentic(raw, sig)).toBe(true);
    expect(await api.authentic(Buffer.concat([raw, Buffer.from(' ')]), sig)).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
