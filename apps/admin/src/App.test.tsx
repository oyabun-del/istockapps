import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

const order = {
  id: '84', source: 'fazer', rawStatus: 'paid', title: 'Пополнение Steam', amountKopecks: 15900, amountStars: null,
  payment: 'paid', fulfillment: 'review', method: 'CISPAY_SBP', buyerId: '44', username: 'operator_test',
  createdAt: '2026-12-04T08:00:00Z', updatedAt: '2026-12-04T08:00:00Z', issue: 'fazer_supplier_failed', error: true, sandbox: false,
};

afterEach(() => vi.unstubAllGlobals());

async function open(path: string, handler: (url: string, init?: RequestInit) => unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const data = url === '/api/admin/session' ? { adminId: 42 } : handler(url, init);
    return Response.json({ success: true, data });
  }));
  const { App } = await import('./App.js');
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={query}>
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><App /></MemoryRouter>
  </QueryClientProvider>);
}

it('opens an affected order and displays separate payment and execution statuses with the failure reason', async () => {
  await open('/orders?queue=attention', (url) => url.includes('/orders/fazer/84')
    ? { ...order, events: [{ type: 'fazer_supplier_failed', at: order.updatedAt }], items: [] }
    : { orders: [order], nextCursor: null });
  const list = await screen.findByRole('table');
  expect(within(list).getByText('Оплачено')).toBeVisible();
  expect(within(list).getByText('Требует сверки')).toBeVisible();
  await userEvent.click(within(list).getByRole('link', { name: '#84' }));
  const detail = await screen.findByRole('complementary', { name: 'Карточка заказа' });
  expect(await within(detail).findAllByText('Поставщик сообщил об ошибке')).toHaveLength(2);
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('queue=attention'), expect.anything());
});

it('previews and publishes an edited price with the version loaded in the browser', async () => {
  const config = { version: 3, rules: { 'install.default': 19900 }, apps: [{ id: 'sample', name: 'Пример' }],
    enabled: { install: true, fazer: false, wata: false }, rates: { fazerRubPerUsd: null, kopecksPerStar: null } };
  let published: unknown;
  await open('/pricing', (url, init) => {
    if (url.endsWith('preview')) return { before: 19900, after: 25000, base: 19900, limited: false, at: order.updatedAt };
    if (init?.method === 'POST') published = JSON.parse(String(init.body));
    return url.includes('/history') ? [] : config;
  });
  const field = await screen.findByRole('textbox', { name: 'Базовая цена, ₽' });
  await userEvent.clear(field);
  await userEvent.type(field, '250');
  await userEvent.click(screen.getByRole('button', { name: 'Рассчитать' }));
  const preview = screen.getByRole('region', { name: 'Предпросмотр цены' });
  expect(await within(preview).findByText(/250[\s\u00a0]*₽/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Опубликовать' }));
  expect(published).toEqual({ version: 3, edits: [{ key: 'install.default', value: 25000 }] });
});

it('clears an inherited override only when there was an explicit rate and keeps zero as a valid edit', async () => {
  const config = { version: 1, rules: { 'fazer.default': 1200, 'fazer.category.steam_topup': 900 }, apps: [],
    enabled: { install: false, fazer: true, wata: false }, rates: { fazerRubPerUsd: 90, kopecksPerStar: null } };
  await open('/pricing?tab=fazer', () => config);
  const field = await screen.findByRole('textbox', { name: 'Наценка категории, %' });
  await userEvent.click(screen.getByRole('button', { name: 'Использовать общую наценку' }));
  expect(screen.getByText('Общее правило')).toBeVisible();
  await userEvent.type(field, '0');
  expect(screen.getByText('0%')).toBeVisible();
  await userEvent.type(field, '000');
  await userEvent.clear(field);
  await userEvent.type(field, '101');
  expect(screen.getByRole('alert')).toHaveTextContent('Проверьте выделенные значения');
  expect(screen.getByRole('button', { name: 'Опубликовать' })).toBeDisabled();
});

it('searches and filters the audit on the server before reading further pages', async () => {
  const key = 'fazer.category.roblox';
  await open('/pricing?tab=history', (url) => url.includes('/history')
    ? [{ version: 2, at: order.updatedAt, actor: '42', changes: [{ key, before: null, after: 500 }] }]
    : { version: 2, rules: { [key]: 500 }, apps: [], enabled: { install: false, fazer: true, wata: false },
      rates: { fazerRubPerUsd: 90, kopecksPerStar: null } });
  expect(await screen.findByRole('cell', { name: 'Roblox' })).toBeVisible();
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Правило' }), key);
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('key=fazer.category.roblox'), expect.anything());
});
