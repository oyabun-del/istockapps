import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ApiError, api } from '../../lib/api';
import { makeOrder, renderWithProviders } from '../../test/render';
import { DigitalPage } from './DigitalPage';

it('opens and closes the bundled installation video from the catalog', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['topup'], categories: [] });
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });

  const button = await screen.findByRole('button', { name: 'Видеоинструкция по установке' });
  const label = 'Видеоинструкция по установке приложения';
  expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
  await userEvent.click(button);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByLabelText(label)).toHaveAttribute('src', expect.stringContaining('instruction.mp4'));
  await userEvent.click(button);
  expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
});

it('filters storefront groups and keeps the selected filter on return', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({
    enabled: true, kinds: ['card', 'topup'],
    categories: [{ id: 'roblox_ru', name: 'Roblox (RU)' }],
  });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([]);
  vi.spyOn(api, 'paymentMethods').mockResolvedValue([{ method: 'SBP' }]);
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });

  await userEvent.click(await screen.findByRole('button', { name: 'Подарочные карты' }));
  expect(screen.queryByRole('link', { name: 'Пополнение Steam' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('link', { name: 'Roblox' }));
  await userEvent.click(screen.getByRole('button', { name: 'К каталогу' }));
  expect(screen.getByRole('button', { name: 'Подарочные карты' })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: 'Все' }));
  expect(screen.getByRole('link', { name: 'Пополнение Steam' })).toBeInTheDocument();
});

it('keeps PlayStation and Roblox in distinct storefront sections', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card'], categories: [
    { id: 'roblox_ru', name: 'Roblox (RU)' },
    { id: 'playstation_tr', name: 'PlayStation (TR)' },
  ] });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([]);
  vi.spyOn(api, 'paymentMethods').mockResolvedValue([{ method: 'XTR', kopecksPerStar: 100 }]);
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });
  await userEvent.click(await screen.findByRole('link', { name: 'PlayStation' }));
  expect(screen.getByRole('radio', { name: 'PlayStation (TR)' })).toBeChecked();
  expect(screen.queryByRole('radio', { name: 'Roblox (RU)' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'К каталогу' }));
  expect(screen.getByRole('link', { name: 'Roblox' })).toBeInTheDocument();
});

it('shows a server quote before creating a gift-card invoice', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card'], categories: [{ id: 'pubg_mobile', name: 'PUBG Mobile' }] });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([{ id: 'uc60', name: '60 UC', priceKopecks: 10_000 }]);
  vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'PUBG Mobile · 60 UC', priceKopecks: 10_000 });
  vi.spyOn(api, 'paymentMethods').mockResolvedValue([{ method: 'SBP' }]);
  const create = vi.spyOn(api, 'digitalOrder').mockResolvedValue(makeOrder());
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });

  await userEvent.click(await screen.findByRole('link', { name: 'PUBG' }));
  await userEvent.click(await screen.findByRole('radio', { name: /60 UC/ }));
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

it('refreshes a stale price and asks the buyer to approve the new total', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card'], categories: [{ id: 'roblox_ru', name: 'Roblox (RU)' }] });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([{ id: 'sku', name: '100 Robux', priceKopecks: 10_000 }]);
  vi.spyOn(api, 'paymentMethods').mockResolvedValue([{ method: 'SBP' }]);
  vi.spyOn(api, 'digitalQuote')
    .mockResolvedValueOnce({ name: 'Roblox · 100 Robux', priceKopecks: 10_000 })
    .mockResolvedValueOnce({ name: 'Roblox · 100 Robux', priceKopecks: 12_500 });
  const create = vi.spyOn(api, 'digitalOrder')
    .mockRejectedValueOnce(new ApiError('PRICE_CHANGED', 'Цена обновилась', 409))
    .mockResolvedValueOnce(makeOrder());
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });
  await userEvent.click(await screen.findByRole('link', { name: 'Roblox' }));
  await userEvent.click(await screen.findByRole('radio', { name: /100 Robux/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  await userEvent.selectOptions(await screen.findByLabelText('Способ оплаты'), 'SBP');
  await userEvent.click(screen.getByRole('button', { name: 'Выставить счёт' }));
  await waitFor(() => expect(screen.getByRole('region', { name: 'Итого' })).toHaveTextContent(/К оплате 125/));
  expect(create).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole('button', { name: 'Выставить счёт' }));
  expect(await screen.findByTestId('navigated')).toBeInTheDocument();
  expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ expectedTotalKopecks: 12_500 }));
});

it('quotes a Steam deposit for the entered login and separates the deposit from the total', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card', 'topup'], categories: [] });
  vi.spyOn(api, 'paymentMethods').mockResolvedValue([{ method: 'SBP' }]);
  const quote = vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'Пополнение Steam · 100.00 ₽', priceKopecks: 11_000 });
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });

  await userEvent.click(await screen.findByRole('link', { name: 'Пополнение Steam' }));
  await userEvent.type(screen.getByLabelText('Логин Steam'), 'buyer');
  const amount = screen.getByLabelText('Сумма зачисления, ₽');
  await userEvent.click(screen.getByRole('button', { name: '300 ₽' }));
  expect(amount).toHaveValue('300');
  await userEvent.clear(amount);
  await userEvent.type(amount, '100,00');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  await waitFor(() => expect(screen.getByRole('region', { name: 'Итого' })).toHaveTextContent(/К оплате 110/));
  expect(quote).toHaveBeenCalledWith({ kind: 'topup', steamLogin: 'buyer', amount: '100.00' });
});

it('quotes an edition only for a region returned by the supplier and shows its recipient', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card', 'gift'], categories: [] });
  vi.spyOn(api, 'paymentMethods').mockResolvedValue([{ method: 'CARD' }]);
  vi.spyOn(api, 'digitalGames').mockResolvedValue([{ appid: 42, name: 'Test game' }]);
  vi.spyOn(api, 'digitalEditions').mockResolvedValue([{ subId: 17, name: 'Standard', regions: [{ region: 'KZ', priceKopecks: 10_000 }] }]);
  const quote = vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'Test game · Steam Gift (KZ)', priceKopecks: 10_000 });
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });

  await userEvent.click(await screen.findByRole('link', { name: 'Игры Steam' }));
  await screen.findByRole('option', { name: 'Test game' });
  await userEvent.selectOptions(screen.getByLabelText('Игра'), '42');
  await screen.findByRole('option', { name: 'Standard' });
  await userEvent.selectOptions(screen.getByLabelText('Издание'), '17');
  expect(screen.queryByRole('option', { name: /^RU/ })).not.toBeInTheDocument();
  await userEvent.selectOptions(screen.getByLabelText('Регион аккаунта Steam'), 'KZ');
  await userEvent.type(screen.getByLabelText('Ссылка-приглашение получателя'), 'https://s.team/p/a/b');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(await screen.findByText('Получатель: https://s.team/p/a/b')).toBeInTheDocument();
  expect(quote).toHaveBeenCalledWith({ kind: 'gift', appId: 42, subId: 17, region: 'KZ', inviteUrl: 'https://s.team/p/a/b' });
});

it('shows delivered Stars separately from the native invoice amount', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['stars'], categories: [] });
  vi.spyOn(api, 'paymentMethods').mockResolvedValue([{ method: 'SBP' }, { method: 'XTR', kopecksPerStar: 100 }]);
  const quote = vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'Telegram Stars · 50 ⭐', priceKopecks: 9901 });
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });
  await userEvent.click(await screen.findByRole('link', { name: 'Telegram Stars' }));
  await userEvent.type(await screen.findByLabelText('Получатель в Telegram'), '@receiver');
  await userEvent.type(screen.getByLabelText('Количество Stars к зачислению'), '50');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(await screen.findByText('Telegram Stars · 50 ⭐')).toBeInTheDocument();
  await userEvent.selectOptions(screen.getByLabelText('Способ оплаты'), 'XTR');
  expect(screen.getByRole('region', { name: 'Итого' })).toHaveTextContent('К оплате 100 ⭐');
  await userEvent.selectOptions(screen.getByLabelText('Способ оплаты'), 'SBP');
  expect(screen.getByRole('region', { name: 'Итого' })).toHaveTextContent(/К оплате .*₽/);
  expect(quote).toHaveBeenCalledWith({ kind: 'stars', username: '@receiver', quantity: 50 });
});
