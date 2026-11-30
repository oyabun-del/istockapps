import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { api } from '../../lib/api';
import { makeOrder, renderWithProviders } from '../../test/render';
import { DigitalPage } from './DigitalPage';

it('shows a server quote before creating a gift-card invoice', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, categories: [{ id: 'pubg_mobile', name: 'PUBG Mobile' }] });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([{ id: 'uc60', name: '60 UC', priceKopecks: 10_000 }]);
  vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'PUBG Mobile · 60 UC', priceKopecks: 10_000 });
  vi.spyOn(api, 'paymentMethods').mockResolvedValue([{ method: 'SBP' }]);
  const create = vi.spyOn(api, 'digitalOrder').mockResolvedValue(makeOrder());
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });

  await userEvent.selectOptions(await screen.findByLabelText('Бренд и регион'), 'pubg_mobile');
  await screen.findByRole('option', { name: /60 UC/ });
  await userEvent.selectOptions(screen.getByLabelText('Номинал'), 'uc60');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(await screen.findByText('PUBG Mobile · 60 UC')).toBeInTheDocument();
  expect(create).not.toHaveBeenCalled();
  await userEvent.selectOptions(await screen.findByLabelText('Способ оплаты'), 'SBP');
  await userEvent.click(screen.getByRole('button', { name: 'Выставить счёт' }));
  expect(await screen.findByTestId('navigated')).toBeInTheDocument();
  expect(create).toHaveBeenCalledWith({
    purchase: { kind: 'card', categoryId: 'pubg_mobile', cardId: 'uc60' },
    paymentMethod: 'SBP',
    expectedTotalKopecks: 10_000,
  });
});
