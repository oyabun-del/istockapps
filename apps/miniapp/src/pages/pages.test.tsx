import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MAX_ORDER_ITEMS } from '@istock/shared';
import { ApiError, api } from '../lib/api';
import { cartStore } from '../lib/cart';
import { ACTIVATION_STEPS, CRITICAL_SAFETY_RULE } from '../content/guide';
import { ME, SBER, makeApp, renderWithProviders } from '../test/render';
import { AppPage } from './app/AppPage';
import { CatalogPage } from './catalog/CatalogPage';
import { GuidePage } from './guide/GuidePage';

const CATEGORIES = [
  { id: 'all', title: 'Все', icon: 'grid_view' },
  { id: 'games', title: 'Игры', icon: 'sports_esports', count: 2 },
  { id: 'banks', title: 'Банки', icon: 'account_balance', count: 1 },
];

describe('CatalogPage', () => {
  it('links to available digital services and hides those links while searching apps', async () => {
    const roblox = { id: 'roblox_ru', name: 'Roblox (RU)', section: 'roblox' as const };
    vi.spyOn(api, 'categories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'apps').mockResolvedValue([SBER]);
    vi.spyOn(api, 'digitalCatalog').mockResolvedValue({
      enabled: true, kinds: ['gift', 'card'],
      categories: [roblox, { id: 'apple', name: 'Apple', section: 'app-store', regionCode: 'US' }],
    });

    renderWithProviders(<CatalogPage />);

    expect(await screen.findByRole('link', { name: /Steam/ })).toHaveAttribute('href', '/digital?service=steam-gift');
    expect(screen.getByRole('link', { name: /Roblox/ })).toHaveAttribute('href', '/digital?service=roblox');
    expect(screen.queryByRole('link', { name: /PlayStation/ })).not.toBeInTheDocument();
    const sections = within(screen.getByRole('navigation', { name: 'Разделы каталога' }));
    expect(sections.getAllByRole('link', { name: /App Store/ })).toHaveLength(1);
    expect(sections.getByRole('link', { name: /Выбрать карту/ })).toHaveAttribute('href', '/digital?service=app-store');

    await userEvent.type(screen.getByLabelText('Поиск приложений'), 'Сбер');
    expect(screen.queryByRole('navigation', { name: 'Разделы каталога' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Результаты поиска' })).toBeInTheDocument();
  });

  it('lists apps with prices and filters by category', async () => {
    vi.spyOn(api, 'categories').mockResolvedValue(CATEGORIES);
    const apps = vi.spyOn(api, 'apps').mockResolvedValue([SBER]);

    renderWithProviders(<CatalogPage />);

    const list = within(screen.getByRole('region', { name: 'Список приложений' }));
    const appLink = await list.findByRole('link', { name: /^СберБанк Онлайн/ });
    expect(appLink).toHaveAttribute('href', '/apps/sberbank');
    expect(appLink).toHaveTextContent('349 ₽');
    expect(list.queryByText(SBER.subtitle)).not.toBeInTheDocument();
    expect(screen.getByText('1 приложение')).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'Категории' }));
    await userEvent.click(screen.getByRole('button', { name: 'Игры 2' }));
    await waitFor(() => expect(apps).toHaveBeenLastCalledWith({ q: undefined, category: 'games' }));
  });

  it('keeps the query while changing category and allows searching everywhere', async () => {
    vi.spyOn(api, 'categories').mockResolvedValue(CATEGORIES);
    const apps = vi.spyOn(api, 'apps').mockResolvedValue([]);
    renderWithProviders(<CatalogPage />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Поиск приложений'), 'mine');
    await user.click(await screen.findByRole('button', { name: 'Категории' }));
    await user.click(screen.getByRole('button', { name: 'Игры 2' }));
    await waitFor(() => expect(apps).toHaveBeenLastCalledWith({ q: 'mine', category: 'games' }));
    await user.click(await screen.findByRole('button', { name: 'Искать во всех категориях' }));
    expect(screen.getByLabelText('Поиск приложений')).toHaveValue('mine');
    expect(screen.queryByRole('heading', { name: 'Игры' })).toBeNull();
  });

  it('clears a missing group after refresh and hides a useless category picker', async () => {
    vi.spyOn(api, 'categories').mockResolvedValue([{ id: 'all', title: 'Все', icon: 'apps', count: 1 }]);
    const apps = vi.spyOn(api, 'apps').mockResolvedValue([SBER]);
    renderWithProviders(<CatalogPage />, { route: '/?category=missing&q=test', path: '/' });
    await waitFor(() => expect(apps).toHaveBeenLastCalledWith({ q: 'test', category: undefined }));
    expect(screen.queryByRole('button', { name: 'Категории' })).toBeNull();
  });

  it('shows an empty state and resets filters', async () => {
    vi.spyOn(api, 'categories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'apps').mockResolvedValue([]);

    renderWithProviders(<CatalogPage />);
    await userEvent.type(screen.getByLabelText('Поиск приложений'), 'zzz');

    expect(await screen.findByText('Ничего не нашли')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Сбросить фильтры'));
    expect(screen.getByLabelText('Поиск приложений')).toHaveValue('');
  });

  it('shows errors with retry', async () => {
    vi.spyOn(api, 'categories').mockResolvedValue([]);
    const apps = vi.spyOn(api, 'apps').mockRejectedValue(new ApiError('CATALOG_PROVIDER_ERROR', 'Каталог недоступен', 502));

    renderWithProviders(<CatalogPage />);

    expect(await screen.findByText('Каталог недоступен')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(apps).toHaveBeenCalledTimes(2);
  });
});

describe('CatalogPage cart', () => {
  const TBANK = makeApp('tbank', 'Т-Банк');
  const CANVA = makeApp('canva', 'Canva');

  it('adds apps to the cart and shows the discount the moment the third one is added', async () => {
    vi.spyOn(api, 'categories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'apps').mockResolvedValue([SBER, TBANK, CANVA]);
    const app = vi.spyOn(api, 'app');
    renderWithProviders(<CatalogPage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Добавить СберБанк Онлайн в корзину' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Добавьте ещё 2 приложения для скидки 300 ₽');
    expect(screen.getByRole('link', { name: /Корзина: 1\u00a0приложение/ })).toHaveTextContent('349 ₽');

    await userEvent.click(screen.getByRole('button', { name: 'Добавить Т-Банк в корзину' }));
    await userEvent.click(screen.getByRole('button', { name: 'Добавить Canva в корзину' }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Добавьте ещё 2 приложения для скидки 750 ₽'),
    );
    const bar = screen.getByRole('link', { name: 'Корзина: 3\u00a0приложения, скидка 300\u00a0₽' });
    expect(within(bar).getByText('Скидка 300 ₽')).toBeVisible();
    expect(within(bar).getByText('747 ₽')).toBeInTheDocument();
    expect(within(bar).getByText('447 ₽')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Canva/ })).toHaveTextContent('99 ₽');
    expect(screen.getByRole('button', { name: 'Убрать Canva из корзины' })).toHaveAttribute('aria-pressed', 'true');
    // Prices come from the catalog list already on screen.
    expect(app).not.toHaveBeenCalled();
  });

  it('removes an app from the cart with the same button', async () => {
    vi.spyOn(api, 'categories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'apps').mockResolvedValue([SBER]);
    renderWithProviders(<CatalogPage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Добавить СберБанк Онлайн в корзину' }));
    await userEvent.click(screen.getByRole('button', { name: 'Убрать СберБанк Онлайн из корзины' }));

    expect(cartStore.getSnapshot()).toEqual([]);
    await waitFor(() => expect(screen.queryByRole('link', { name: /Корзина/ })).not.toBeInTheDocument());
  });
});

describe('AppPage', () => {
  it('only offers to add the app to the cart, then to open the cart', async () => {
    vi.spyOn(api, 'app').mockResolvedValue(SBER);
    const createOrder = vi.spyOn(api, 'createOrder');

    renderWithProviders(<AppPage />, { route: '/apps/sberbank', path: '/apps/:appId' });

    expect(await screen.findByText('Добавьте 3 приложения для скидки 300 ₽')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Оплатить/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'В корзину за 349\u00a0₽' }));

    expect(cartStore.getSnapshot()).toEqual(['sberbank']);
    expect(await screen.findByRole('status')).toHaveTextContent('Добавьте ещё 2 приложения для скидки 300 ₽');
    await userEvent.click(screen.getByRole('button', { name: 'Перейти в корзину' }));
    expect(await screen.findByTestId('navigated')).toBeInTheDocument();
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('takes the app back out of the cart', async () => {
    vi.spyOn(api, 'app').mockResolvedValue(SBER);
    cartStore.add('sberbank');

    renderWithProviders(<AppPage />, { route: '/apps/sberbank', path: '/apps/:appId' });

    await userEvent.click(await screen.findByRole('button', { name: 'Убрать из корзины' }));
    expect(cartStore.getSnapshot()).toEqual([]);
    expect(screen.getByRole('button', { name: 'В корзину за 349\u00a0₽' })).toBeInTheDocument();
  });

  it('blocks adding when the cart is full', async () => {
    vi.spyOn(api, 'app').mockImplementation(async (id) => (id === SBER.id ? SBER : makeApp(id, id)));
    cartStore.addMany(Array.from({ length: MAX_ORDER_ITEMS }, (_, index) => `app-${index}`));

    renderWithProviders(<AppPage />, { route: '/apps/sberbank', path: '/apps/:appId' });

    expect(await screen.findByRole('button', { name: /В корзину/ })).toBeDisabled();
    expect(screen.getByText(`В одном заказе не больше ${MAX_ORDER_ITEMS} приложений`)).toBeInTheDocument();
  });
});

describe('GuidePage', () => {
  const nth = (items: HTMLElement[], index: number): HTMLElement => {
    const item = items[index];
    if (!item) throw new Error(`No list item at ${index}`);
    return item;
  };
  /** Top-level steps only: a step's own walkthrough is a nested list. */
  const activationSteps = (): HTMLElement[] =>
    Array.from(screen.getByRole('list', { name: 'Шаги активации' }).children) as HTMLElement[];

  it('explains the activation from download to getting your own Apple Account back', () => {
    renderWithProviders(<GuidePage />);

    expect(screen.getByRole('heading', { name: 'Как активировать приложение' })).toBeInTheDocument();
    const steps = activationSteps();
    expect(steps).toHaveLength(5);
    expect(steps[0]).toHaveTextContent('Скачайте приложение');
    expect(steps[4]).toHaveTextContent('Верните свой аккаунт');
    expect(screen.getAllByText('Контент и покупки', { selector: 'strong' }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Медиаматериалы/)).toBeNull();
    expect(screen.queryAllByAltText(/Медиаматериалы/)).toHaveLength(0);
  });

  it('lists the safety rules and answers common problems', () => {
    renderWithProviders(<GuidePage />);

    const rules = screen.getByRole('region', { name: 'Важно до начала' });
    expect(within(rules).getByText(/только в App Store, не в iCloud/)).toBeInTheDocument();
    expect(within(rules).getByText(/Настройки → Приложения → App Store/)).toBeInTheDocument();
    expect(within(rules).getByText(/Не удаляйте и не обновляйте приложение/)).toBeInTheDocument();
    expect(screen.getByText('Код не приходит или не подходит')).toBeInTheDocument();
    expect(screen.getByText('Я удалил приложение')).toBeInTheDocument();
    expect(screen.getByText('Нет кнопки «Выйти»')).toBeInTheDocument();
  });

  it('opens every step with its key action and shows the names to tap as chips', () => {
    renderWithProviders(<GuidePage />);
    const steps = activationSteps();

    ACTIVATION_STEPS.forEach((step, index) => {
      expect(steps[index]).toHaveTextContent(step.action);
    });
    expect(within(nth(steps, 0)).getByText('Я скачал', { selector: 'strong' })).toBeInTheDocument();
    expect(within(nth(steps, 2)).getByText('Получить логин и пароль', { selector: 'strong' })).toBeInTheDocument();
    expect(within(nth(steps, 2)).getByText('Включить ожидание кода', { selector: 'strong' })).toBeInTheDocument();
    expect(within(nth(steps, 3)).getByText('Приложение работает', { selector: 'strong' })).toBeInTheDocument();
  });

  it('walks through signing out tap by tap and warns off the Apple Account sign-out', () => {
    renderWithProviders(<GuidePage />);
    const signOut = nth(activationSteps(), 1);

    const taps = within(within(signOut).getByRole('list', { name: 'Выйдите из App Store: по нажатиям' })).getAllByRole('listitem');
    expect(taps).toHaveLength(6);
    expect(taps[0]).toHaveTextContent('Настройки');
    const section = within(nth(taps, 2)).getByText('Контент и покупки', { selector: 'strong' });
    expect(within(section).getByTestId('app-store-icon')).toBeInTheDocument();
    expect(within(nth(taps, 3)).getByText('Просмотреть учётную запись', { selector: 'strong' })).toBeInTheDocument();
    expect(within(signOut).getByText(/выход из всего Аккаунта Apple/)).toBeInTheDocument();

    const signBackIn = nth(activationSteps(), 4);
    expect(within(signBackIn).getByRole('list', { name: 'Верните свой аккаунт: по нажатиям' })).toBeInTheDocument();
  });

  it('shows a schematic only for steps done on the iPhone outside the Mini App', () => {
    renderWithProviders(<GuidePage />);
    const steps = activationSteps();

    const sources = steps.flatMap((step, index) => {
      const images = step.querySelectorAll('img');
      const image = ACTIVATION_STEPS[index]?.image;
      if (!image) {
        expect(images).toHaveLength(0);
        return [];
      }
      expect(images).toHaveLength(1);
      expect(images[0]?.getAttribute('alt')).toBe(image.alt);
      expect(image.alt).toMatch(/^Схема: .{20,}/);
      return [images[0]?.getAttribute('src')];
    });
    expect(sources).toHaveLength(5);
    expect(new Set(sources).size).toBe(5);
  });

  it('opens a schematic full screen and closes it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GuidePage />);
    const [first] = screen.getAllByRole('button', { name: 'Увеличить схему' });
    if (!first) throw new Error('No schematic');

    await user.click(first);
    const dialog = screen.getByRole('dialog', { name: ACTIVATION_STEPS[0]?.image?.alt });
    await user.click(within(dialog).getByRole('button', { name: 'Закрыть' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(first);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('puts the iCloud ban first among the rules and highlights only it', () => {
    renderWithProviders(<GuidePage />);
    const region = within(screen.getByRole('region', { name: 'Важно до начала' }));

    expect(CRITICAL_SAFETY_RULE).toMatch(/iCloud/);
    expect(within(nth(region.getAllByRole('listitem'), 0)).getByText(CRITICAL_SAFETY_RULE, { selector: 'strong' })).toBeInTheDocument();
    // A whole rule in bold is the highlight; chips inside the other rules are nested deeper.
    expect(region.getAllByText(/.+/, { selector: 'li > strong' })).toHaveLength(1);
  });

  it('matches the buttons of the order screen and never promises a free re-download', () => {
    renderWithProviders(<GuidePage />);
    const text = screen.getByRole('main').textContent ?? '';

    expect(text).toContain('«Включить ожидание кода»');
    expect(text).toContain('«Apple не запросил код»');
    expect(text).not.toMatch(/«Получить код»|«Запросить новый код»|«Скачать снова»|Платить повторно не нужно/);
  });

  it('never mentions certificate, profile or IPA installation', () => {
    renderWithProviders(<GuidePage />);
    // Scoped to <main>: the bottom navigation has an unrelated «Профиль» tab.
    expect(screen.getByRole('main').textContent).not.toMatch(/сертификат|профил|IPA|разработчик|VPN/i);
  });
});
