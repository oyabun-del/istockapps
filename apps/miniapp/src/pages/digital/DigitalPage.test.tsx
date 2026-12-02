import { screen, waitFor, within } from '@testing-library/react';
import type { DigitalCardCategoryDto } from '@istock/shared';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import steamLogo from '../../assets/storefront/steam.svg';
import { ApiError, api } from '../../lib/api';
import { makeOrder, renderWithProviders } from '../../test/render';
import { DigitalPage } from './DigitalPage';

const roblox: DigitalCardCategoryDto = { id: 'roblox_ru', name: 'Roblox (RU)', section: 'roblox', regionCode: 'RU' };
const pubg: DigitalCardCategoryDto = { id: 'pubg_mobile', name: 'PUBG Mobile', section: 'pubg' };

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
    categories: [roblox],
  });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([]);
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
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
    roblox,
    { id: 'playstation_tr', name: 'PlayStation (TR)', section: 'playstation', regionCode: 'TR' },
  ] });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([]);
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });
  await userEvent.click(await screen.findByRole('link', { name: 'PlayStation' }));
  const region = screen.getByRole('group', { name: 'Регион аккаунта' });
  expect(screen.queryByRole('group', { name: 'Номинал карты' })).not.toBeInTheDocument();
  await userEvent.click(within(region).getByRole('button', { name: 'Турция' }));
  expect(region).toHaveTextContent('Турция');
  expect(within(region).getByRole('button', { name: 'Турция' })).toHaveAttribute('aria-pressed', 'true');
  expect(region.querySelector('img')).toHaveAttribute('src', expect.stringContaining('tr.svg'));
  expect(region).not.toHaveTextContent('Россия');
  await userEvent.click(screen.getByRole('button', { name: 'К каталогу' }));
  expect(screen.getByRole('link', { name: 'Roblox' })).toBeInTheDocument();
});

it('groups regional card types, searches by country, and quotes only the newly selected card', async () => {
  const countries: DigitalCardCategoryDto[] = ['US', 'JP', 'AU', 'FR', 'DE', 'BR', 'GB'].map((regionCode) => ({
    id: `category_${regionCode}`, name: `Apple Gift Card | ${regionCode}`, section: 'app-store', regionCode,
  }));
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card'], categories: [
    ...countries, { id: 'other_uk', name: 'iTunes Gift Card (UK)', section: 'app-store', regionCode: 'GB' },
  ] });
  const offers = vi.spyOn(api, 'digitalCards').mockResolvedValue([{ id: 'same-sku', name: 'Номинал', priceKopecks: 10_000 }]);
  const quote = vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'iTunes Gift Card · Номинал', priceKopecks: 10_000 });
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  const user = userEvent.setup();
  renderWithProviders(<DigitalPage />, { route: '/digital?service=app-store', path: '/digital' });

  await user.click(await screen.findByRole('radio', { name: /Номинал/ }));
  await user.click(screen.getByRole('button', { name: 'США' }));
  await user.type(screen.getByRole('searchbox', { name: 'Поиск по регионам' }), 'UK');
  const result = screen.getByRole('button', { name: 'Великобритания' });
  expect(result.querySelector('img')).toHaveAttribute('src', expect.stringContaining('gb.svg'));
  expect(screen.queryByRole('button', { name: 'Япония' })).not.toBeInTheDocument();
  await user.click(result);
  const types = screen.getByRole('combobox', { name: 'Тип карты' });
  expect(within(types).getAllByRole('option')).toHaveLength(2);
  expect(await screen.findByRole('radio', { name: /Номинал/ })).not.toBeChecked();
  await user.selectOptions(types, 'other_uk');
  await user.click(await screen.findByRole('radio', { name: /Номинал/ }));
  await user.click(screen.getByRole('button', { name: 'Проверить цену' }));

  expect(offers).toHaveBeenLastCalledWith('other_uk');
  expect(quote).toHaveBeenCalledWith({ kind: 'card', categoryId: 'other_uk', cardId: 'same-sku' });
});

it('shows a server quote before creating a gift-card invoice', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card'], categories: [pubg] });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([{ id: 'uc60', name: '60 UC', priceKopecks: 4900 }]);
  vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'PUBG Mobile · 60 UC', priceKopecks: 4900 });
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  const create = vi.spyOn(api, 'digitalOrder').mockResolvedValue(makeOrder({ paymentMethod: 'CISPAY_SBP' }));
  const appMethods = vi.spyOn(api, 'paymentMethods');
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });

  await userEvent.click(await screen.findByRole('link', { name: 'PUBG' }));
  await userEvent.click(await screen.findByRole('radio', { name: /60 UC/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(await screen.findByRole('heading', { name: 'PUBG Mobile · 60 UC' })).toHaveFocus();
  expect(screen.getByRole('region', { name: 'Итого' })).toHaveTextContent('Версия игры — PUBG Mobile');
  expect(screen.getByText(/Цена подтверждена/)).toBeInTheDocument();
  expect(create).not.toHaveBeenCalled();
  expect(appMethods).not.toHaveBeenCalled();
  expect(await screen.findByText('СБП через CisPay')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Выставить счёт' }));
  expect(await screen.findByTestId('navigated')).toBeInTheDocument();
  expect(create).toHaveBeenCalledWith({
    purchase: { kind: 'card', categoryId: 'pubg_mobile', cardId: 'uc60' },
    paymentMethod: 'CISPAY_SBP',
    expectedTotalKopecks: 4900,
  });
});

it('refreshes a stale price and asks the buyer to approve the new total', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card'], categories: [roblox] });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([{ id: 'sku', name: '100 Robux', priceKopecks: 10_000 }]);
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  vi.spyOn(api, 'digitalQuote')
    .mockResolvedValueOnce({ name: 'Roblox · 100 Robux', priceKopecks: 10_000 })
    .mockResolvedValueOnce({ name: 'Roblox · 100 Robux', priceKopecks: 12_500 });
  const create = vi.spyOn(api, 'digitalOrder')
    .mockRejectedValueOnce(new ApiError('PRICE_CHANGED', 'Цена обновилась', 409))
    .mockResolvedValueOnce(makeOrder());
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });
  await userEvent.click(await screen.findByRole('link', { name: 'Roblox' }));
  await userEvent.click(screen.getByRole('button', { name: 'Россия' }));
  await userEvent.click(await screen.findByRole('radio', { name: /100 Robux/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(await screen.findByText('СБП через CisPay')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Выставить счёт' }));
  await waitFor(() => expect(screen.getByRole('region', { name: 'Итого' })).toHaveTextContent(/К оплате 125/));
  expect(create).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole('button', { name: 'Выставить счёт' }));
  expect(await screen.findByTestId('navigated')).toBeInTheDocument();
  expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ expectedTotalKopecks: 12_500 }));
});

it('quotes a Steam deposit for the entered login and separates the deposit from the total', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card', 'topup'], categories: [] });
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  const quote = vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'Пополнение Steam · 100.00 ₽', priceKopecks: 11_000 });
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });

  await userEvent.click(await screen.findByRole('link', { name: 'Пополнение Steam' }));
  await userEvent.type(screen.getByLabelText('Логин Steam'), 'buyer');
  const amount = screen.getByLabelText('Сумма зачисления, ₽');
  await userEvent.click(screen.getByRole('button', { name: '300 ₽' }));
  expect(amount).toHaveValue('300');
  await userEvent.clear(amount);
  await userEvent.type(amount, '50');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(amount).toHaveFocus();
  expect(amount).toHaveAttribute('aria-invalid', 'true');
  expect(quote).not.toHaveBeenCalled();
  await userEvent.clear(amount);
  await userEvent.type(amount, '100,00');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  await waitFor(() => expect(screen.getByRole('region', { name: 'Итого' })).toHaveTextContent(/К оплате 110/));
  expect(screen.getByRole('region', { name: 'Итого' })).toHaveTextContent('Логин получателя — buyer');
  await userEvent.click(screen.getByRole('button', { name: 'Изменить логин' }));
  expect(screen.getByLabelText('Логин Steam')).toHaveFocus();
  expect(quote).toHaveBeenCalledWith({ kind: 'topup', steamLogin: 'buyer', amount: '100.00' });
});

it('finds a Steam gift, quotes an edition for the chosen region, and clears the quote when the region changes', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card', 'gift'], categories: [] });
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  const games = vi.spyOn(api, 'digitalGames').mockResolvedValue([{ appid: 42, name: 'Test game' }]);
  vi.spyOn(api, 'digitalEditions').mockResolvedValue([
    { subId: 17, name: 'Standard', regions: [{ region: 'KZ', priceKopecks: 10_000 }] },
    { subId: 18, name: 'Deluxe', regions: [{ region: 'US', priceKopecks: 20_000 }] },
  ]);
  const quote = vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'Test game · Steam Gift (KZ)', priceKopecks: 10_000 });
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });

  await userEvent.click(await screen.findByRole('link', { name: 'Игры Steam' }));
  const search = await screen.findByRole('searchbox', { name: 'Поиск игры' });
  expect(games).not.toHaveBeenCalled();
  await userEvent.type(search, 'test');
  const game = await screen.findByRole('button', { name: 'Test game' });
  expect(games).toHaveBeenLastCalledWith('test');
  expect(game.querySelector('img')).toHaveAttribute('src', steamLogo);
  await userEvent.click(game);
  const region = await screen.findByRole('combobox', { name: 'Регион аккаунта получателя' });
  expect(screen.queryByRole('combobox', { name: 'Издание' })).not.toBeInTheDocument();
  expect(within(region).queryByRole('option', { name: 'Россия' })).not.toBeInTheDocument();
  await userEvent.selectOptions(region, 'KZ');
  const edition = screen.getByRole('combobox', { name: 'Издание' });
  expect(within(edition).getByRole('option', { name: /Standard.*100/ })).toBeInTheDocument();
  expect(within(edition).queryByRole('option', { name: /Deluxe/ })).not.toBeInTheDocument();
  await userEvent.selectOptions(edition, '17');
  const invite = screen.getByLabelText('Ссылка-приглашение получателя');
  await userEvent.type(invite, 'https://steamcommunity.com/id/buyer');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(invite).toHaveFocus();
  expect(invite).toHaveAttribute('aria-invalid', 'true');
  expect(quote).not.toHaveBeenCalled();
  await userEvent.clear(invite);
  await userEvent.type(invite, 'https://s.team/p/a/b');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(await screen.findByText('Получатель: https://s.team/p/a/b')).toBeInTheDocument();
  expect(quote).toHaveBeenCalledWith({ kind: 'gift', appId: 42, subId: 17, region: 'KZ', inviteUrl: 'https://s.team/p/a/b' });

  await userEvent.selectOptions(region, 'US');
  expect(screen.queryByRole('region', { name: 'Итого' })).not.toBeInTheDocument();
  expect(edition).toHaveValue('0');
  expect(within(edition).getByRole('option', { name: /Deluxe.*200/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Проверить цену' })).toBeDisabled();
  await userEvent.selectOptions(edition, '18');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(quote).toHaveBeenLastCalledWith({ kind: 'gift', appId: 42, subId: 18, region: 'US', inviteUrl: 'https://s.team/p/a/b' });
});

it('distinguishes a Steam catalog error from an empty search and lets the buyer retry', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['gift'], categories: [] });
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([]);
  vi.spyOn(api, 'digitalGames')
    .mockRejectedValueOnce(new ApiError('CATALOG_PROVIDER_ERROR', 'Каталог временно недоступен', 502))
    .mockResolvedValueOnce([]);
  renderWithProviders(<DigitalPage />, { route: '/digital?service=steam-gift', path: '/digital' });

  const search = await screen.findByRole('searchbox', { name: 'Поиск игры' });
  await userEvent.type(search, 'unknown');
  expect(await screen.findByRole('alert')).toHaveTextContent('Каталог временно недоступен');
  await userEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('Игры не найдены.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('shows delivered Stars separately from the CisPay total in rubles', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['stars'], categories: [] });
  vi.spyOn(api, 'digitalStarsLimits').mockResolvedValue({ minQuantity: 50, maxQuantity: 300 });
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  const quote = vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'Telegram Stars · 50 ⭐', priceKopecks: 9901 });
  renderWithProviders(<DigitalPage />, { route: '/digital', path: '/digital' });
  await userEvent.click(await screen.findByRole('link', { name: 'Telegram Stars' }));
  const recipient = await screen.findByLabelText('Получатель в Telegram');
  await userEvent.type(recipient, 'Receiver');
  await userEvent.click(await screen.findByRole('button', { name: '50 ★' }));
  expect(screen.queryByRole('button', { name: '500 ★' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Количество Stars к зачислению')).toHaveValue('50');
  await userEvent.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(await screen.findByText('Telegram Stars · 50 ⭐')).toBeInTheDocument();
  const summary = screen.getByRole('region', { name: 'Итого' });
  expect(summary).toHaveTextContent('К зачислению — 50 Stars');
  expect(summary).toHaveTextContent(/К оплате .*₽/);
  expect(await within(summary).findByText('СБП через CisPay')).toBeVisible();
  expect(within(summary).queryByRole('radio', { name: 'Telegram Stars' })).not.toBeInTheDocument();
  expect(quote).toHaveBeenCalledWith({ kind: 'stars', username: '@receiver', quantity: 50 });
  await userEvent.type(recipient, '2');
  expect(screen.queryByRole('region', { name: 'Итого' })).not.toBeInTheDocument();
});

it('allows manual Stars orders when supplier limits cannot be loaded and identifies invalid recipients', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['stars'], categories: [] });
  vi.spyOn(api, 'digitalStarsLimits').mockRejectedValue(new ApiError('CATALOG_PROVIDER_ERROR', 'Недоступно', 502));
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  const quote = vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'Telegram Stars · 125 ⭐', priceKopecks: 10_000 });
  const user = userEvent.setup();
  renderWithProviders(<DigitalPage />, { route: '/digital?service=telegram-stars', path: '/digital' });

  const recipient = await screen.findByLabelText('Получатель в Telegram');
  await user.type(recipient, '@bad');
  await user.type(screen.getByLabelText('Количество Stars к зачислению'), '125');
  await user.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(recipient).toHaveFocus();
  expect(recipient).toHaveAttribute('aria-invalid', 'true');
  expect(quote).not.toHaveBeenCalled();
  await user.type(recipient, 'name');
  await user.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(await screen.findByRole('region', { name: 'Итого' })).toHaveTextContent('@badname');
  expect(quote).toHaveBeenCalledWith({ kind: 'stars', username: '@badname', quantity: 125 });
});

it('explains unavailable payment and reuses the quote when a method returns', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card'], categories: [pubg] });
  vi.spyOn(api, 'digitalCards').mockResolvedValue([{ id: 'uc60', name: '60 UC', priceKopecks: 10_000 }]);
  const quote = vi.spyOn(api, 'digitalQuote').mockResolvedValue({ name: 'PUBG Mobile · 60 UC', priceKopecks: 10_000 });
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValueOnce([]).mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  const user = userEvent.setup();
  renderWithProviders(<DigitalPage />, { route: '/digital?service=pubg', path: '/digital' });

  await user.click(await screen.findByRole('radio', { name: /60 UC/ }));
  await user.click(screen.getByRole('button', { name: 'Проверить цену' }));
  expect(await screen.findByText('Оплата через CisPay сейчас недоступна.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Выставить счёт' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Проверить доступность оплаты' }));
  expect(await screen.findByText('СБП через CisPay')).toBeVisible();
  const invoice = screen.getByRole('button', { name: 'Выставить счёт' });
  expect(invoice).toBeEnabled();
  expect(quote).toHaveBeenCalledTimes(1);
});

it('names both PUBG games in the selector and clears the old package on a switch', async () => {
  vi.spyOn(api, 'digitalCatalog').mockResolvedValue({ enabled: true, kinds: ['card'], categories: [
    pubg, { id: 'pubg_battlegrounds_global', name: 'PUBG: BATTLEGROUNDS (Global)', section: 'pubg', regionCode: 'GLOBAL' },
  ] });
  vi.spyOn(api, 'digitalCards').mockImplementation(async (id) => [{
    id: 'same-sku', name: id === pubg.id ? '60 UC' : '500 G-Coin', priceKopecks: 10_000,
  }]);
  vi.spyOn(api, 'digitalPaymentMethods').mockResolvedValue([{ method: 'CISPAY_SBP' }]);
  renderWithProviders(<DigitalPage />, { route: '/digital?service=pubg', path: '/digital' });

  await userEvent.click(await screen.findByRole('radio', { name: /60 UC/ }));
  const game = screen.getByRole('group', { name: 'Версия игры' });
  expect(within(game).getByRole('radio', { name: 'PUBG Mobile' })).toBeChecked();
  await userEvent.click(within(game).getByRole('radio', { name: /PUBG: BATTLEGROUNDS/ }));
  expect(await screen.findByRole('radio', { name: /500 G-Coin/ })).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Проверить цену' })).toBeDisabled();
});
