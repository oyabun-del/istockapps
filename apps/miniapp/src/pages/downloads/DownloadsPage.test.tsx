import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockOrderHistory } from '../../test/order-history';
import { cartStore } from '../../lib/cart';
import { MULTI_ORDER, makeOrder, renderWithProviders } from '../../test/render';
import { DownloadsPage } from './DownloadsPage';

const ORDERS = [
  makeOrder({ id: 1, status: 'paid' }),
  makeOrder({
    id: 2,
    status: 'awaiting_payment',
    paymentUrl: 'https://pay.example.com/2',
    expiresAt: new Date(Date.now() + 12 * 60 * 1000).toISOString(),
    paidAt: null,
  }),
  makeOrder({ id: 3, status: 'expired', paidAt: null }),
  makeOrder({ id: 4, status: 'completed' }),
];

function visibleOrders(): (string | null)[] {
  return screen.getAllByRole('article').map((item) => item.getAttribute('aria-label'));
}

function card(orderId: number) {
  return screen.getByRole('article', { name: `Заказ #${orderId}` });
}

describe('DownloadsPage', () => {
  it('splits orders into active and archived tabs with counts', async () => {
    mockOrderHistory(ORDERS);
    renderWithProviders(<DownloadsPage />);

    expect(await screen.findByRole('button', { name: 'Все (4)' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article')).toHaveLength(4);

    await userEvent.click(screen.getByRole('button', { name: 'Активные (2)' }));
    // Cards leaving the list finish their exit animation first.
    await waitFor(() => expect(visibleOrders()).toEqual(['Заказ #1', 'Заказ #2']));

    await userEvent.click(screen.getByRole('button', { name: 'Архив (2)' }));
    await waitFor(() => expect(visibleOrders()).toEqual(['Заказ #3', 'Заказ #4']));
  });

  it('opens the code from a delivered card without claiming redemption', async () => {
    mockOrderHistory([makeOrder({ status: 'completed', digital: { kind: 'card', needsReview: false } })]);
    renderWithProviders(<DownloadsPage />);
    expect(await screen.findByText('Карта выдана')).toBeVisible();
    expect(screen.getByRole('link', { name: /Открыть код/ })).toHaveAttribute('href', '/orders/7');
    expect(screen.queryByText('Активировано')).toBeNull();
  });

  it('loads the next page using the server cursor', async () => {
    const page = mockOrderHistory([]);
    const counts = { all: 2, active: 2, archive: 0, purchased: 2, activated: 0 };
    page.mockResolvedValueOnce({ counts, orders: [makeOrder({ id: 8 })], nextCursor: 8 })
      .mockResolvedValueOnce({ counts, orders: [makeOrder({ id: 3 })], nextCursor: null });
    renderWithProviders(<DownloadsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Показать ещё' }));
    expect(await screen.findByRole('article', { name: 'Заказ #3' })).toBeInTheDocument();
    expect(page).toHaveBeenLastCalledWith('all', 8);
    expect(screen.queryByRole('button', { name: 'Показать ещё' })).not.toBeInTheDocument();
  });

  it('offers the next action for each order state', async () => {
    mockOrderHistory(ORDERS);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderWithProviders(<DownloadsPage />);

    await screen.findAllByRole('article');
    expect(within(card(1)).getByRole('link', { name: /Продолжить/ })).toHaveAttribute('href', '/orders/1');
    expect(within(card(1)).getByRole('link', { name: /Инструкция/ })).toHaveAttribute('href', '/guide');
    expect(within(card(2)).getByText(/осталось 1[12]:\d\d/)).toBeInTheDocument();

    await userEvent.click(within(card(2)).getByRole('button', { name: 'Оплатить 349\u00a0₽' }));
    expect(open).toHaveBeenCalledWith('https://pay.example.com/2', '_blank', 'noopener,noreferrer');

    await userEvent.click(within(card(3)).getByRole('button', { name: /Оформить заново/ }));
    expect(cartStore.getSnapshot()).toEqual(['sberbank']);
    expect(await screen.findByTestId('navigated')).toBeInTheDocument();
  });

  it('names a multi-app order by its first app and shows the discount', async () => {
    mockOrderHistory([MULTI_ORDER]);
    renderWithProviders(<DownloadsPage />);

    const multi = await screen.findByRole('article', { name: `Заказ #${MULTI_ORDER.id}` });
    expect(within(multi).getByText('СберБанк Онлайн и ещё 2')).toBeInTheDocument();
    expect(within(multi).getByText(/скидка 300 ₽/)).toBeInTheDocument();
  });

  it('shows a free order as given by a promo code', async () => {
    const free = makeOrder({ id: 9, status: 'paid', paymentMethod: 'PROMO', amountKopecks: 0, discountKopecks: 34900 });
    mockOrderHistory([free]);
    renderWithProviders(<DownloadsPage />);

    const card = await screen.findByRole('article', { name: 'Заказ #9' });
    expect(within(card).getByText(/Заказ #9, бесплатно по промокоду/)).toBeInTheDocument();
    expect(within(card).queryByText(/скидка/)).not.toBeInTheDocument();
  });

  it('teaches what to do when there are no orders yet', async () => {
    mockOrderHistory([]);
    renderWithProviders(<DownloadsPage />);

    expect(await screen.findByText('Покупок пока нет')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Перейти в каталог' })).toHaveAttribute('href', '/');
  });

  it('explains an empty tab', async () => {
    mockOrderHistory([makeOrder({ id: 4, status: 'completed' })]);
    renderWithProviders(<DownloadsPage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Активные (0)' }));

    expect(await screen.findByText('Активных заказов нет')).toBeInTheDocument();
  });
});
