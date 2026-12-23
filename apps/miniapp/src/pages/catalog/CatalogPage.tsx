import { discountTierFor, type AppDto } from '@istock/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/ui/Icon';
import { showBackButton } from '../../lib/telegram';
import { CartBar } from '../../components/cart/CartBar';
import { Page } from '../../components/layout/Page';
import { ErrorState, EmptyState, Skeleton } from '../../components/ui/StateViews';
import { useAddToCart } from '../../hooks/useCart';
import { useDebounce } from '../../hooks/useDebounce';
import { api, errorMessage } from '../../lib/api';
import { cartStore, formatAppCount, useCartIds } from '../../lib/cart';
import { queryKeys } from '../../lib/queries';
import { storefrontSections } from '../digital/storefront';
import { AppRow } from './AppRow';
import { CatalogServiceLinks } from './CatalogServiceLinks';
import { CategoryChips } from './CategoryChips';
import { SearchBar } from './SearchBar';

const SEARCH_DEBOUNCE_MS = 300;
const ALL_CATEGORY = 'all';
const SKELETON_ROWS = 4;

// Restore the previous list when returning from a product, even across lazy route mounts.
let previousList: { key: string; top: number } | undefined;

export function CatalogPage() {
  const { key } = useLocation();
  const [params, setParams] = useSearchParams();
  const category = params.get('category') || ALL_CATEGORY;
  const search = params.get('q') ?? '';
  const [choosing, setChoosing] = useState(false);
  const categoriesButton = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const returnTop = useRef(0);
  const updateFilters = useCallback((id: string, q: string) => {
    const next = new URLSearchParams();
    if (id !== ALL_CATEGORY) next.set('category', id);
    if (q) next.set('q', q);
    setParams(next, { replace: true });
  }, [setParams]);
  const appsHeading = useRef<HTMLHeadingElement>(null);
  const debouncedSearch = useDebounce(search.trim(), SEARCH_DEBOUNCE_MS);
  const isBrowsing = !search.trim() && category === ALL_CATEGORY;

  const query = { q: debouncedSearch || undefined, category: category === ALL_CATEGORY ? undefined : category };
  const categories = useQuery({ queryKey: queryKeys.categories, queryFn: api.categories, staleTime: 30_000 });
  const apps = useQuery({ queryKey: queryKeys.apps(query), queryFn: () => api.apps(query), staleTime: 30_000 });
  const digital = useQuery({ queryKey: ['digital-catalog'], queryFn: api.digitalCatalog, staleTime: 60_000 });
  const storefront = storefrontSections(digital.data);

  const cartIds = useCartIds();
  const addToCart = useAddToCart();
  const discountPerItemKopecks = discountTierFor(cartIds.length)?.perItemKopecks ?? 0;
  const toggleCart = (app: AppDto) => {
    if (cartIds.includes(app.id)) cartStore.remove(app.id);
    else addToCart(app);
  };

  const groups = categories.data ?? [];
  const selected = groups.find((group) => group.id === category);
  const allCount = groups.find((group) => group.id === ALL_CATEGORY)?.count;
  const filtered = category !== ALL_CATEGORY;
  const resetFilters = () => updateFilters(ALL_CATEGORY, '');
  const closePicker = useCallback(() => {
    closing.current = true;
    setChoosing(false);
  }, []);

  useEffect(() => {
    if (!categories.isSuccess) return;
    if (filtered && !selected) updateFilters(ALL_CATEGORY, search);
    if (choosing && groups.length < 2) closePicker();
  }, [categories.isSuccess, filtered, selected, groups.length, choosing, closePicker, search, updateFilters]);

  useEffect(() => {
    if (choosing) return showBackButton(closePicker);
    if (!isBrowsing) return showBackButton(() => updateFilters(ALL_CATEGORY, ''));
    return undefined;
  }, [choosing, closePicker, isBrowsing, updateFilters]);

  useLayoutEffect(() => {
    if (choosing) {
      if (window.scrollY) window.scrollTo(0, 0);
    } else if (closing.current) {
      closing.current = false;
      categoriesButton.current?.focus({ preventScroll: true });
      if (returnTop.current) window.scrollTo(0, returnTop.current);
    } else if (previousList?.key === key && apps.data) {
      if (previousList.top) window.scrollTo(0, previousList.top);
      previousList = undefined;
    }
  }, [choosing, key, apps.data]);

  const choose = (id: string) => {
    setChoosing(false);
    updateFilters(id, id === ALL_CATEGORY ? '' : search);
    if (window.scrollY) window.scrollTo(0, 0);
    requestAnimationFrame(() => appsHeading.current?.focus({ preventScroll: true }));
  };

  if (choosing) {
    return (
      <Page subtitle="Категории">
        <CategoryChips categories={groups} activeId={category} onClose={closePicker} onSelect={choose} />
      </Page>
    );
  }

  return (
    <Page subtitle="Каталог">
      <h1 className={isBrowsing ? 'mb-3 text-headline-lg tracking-tight' : 'sr-only'}>Каталог</h1>
      {isBrowsing && <CatalogServiceLinks {...storefront} />}
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
        <h2 ref={appsHeading} tabIndex={-1} className="text-headline-sm focus:outline-none">
          {filtered ? selected?.title ?? 'Приложения' : search.trim() ? 'Результаты поиска' : 'iOS-приложения'}
        </h2>
        {groups.length > 1 && (
          <button type="button" ref={categoriesButton}
            onClick={() => { returnTop.current = window.scrollY; setChoosing(true); }}
            className="flex min-h-11 items-center gap-1 text-body-sm font-semibold text-primary">
            Категории <Icon name="grid_view" className="text-[17px]" />
          </button>
        )}
      </div>
      <SearchBar value={search} onChange={(value) => updateFilters(category, value)} filtered={filtered} />
      {categories.isError && <button type="button" className="min-h-11 text-primary"
        onClick={() => void categories.refetch()}>Повторить загрузку категорий</button>}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 text-body-sm">
        {apps.data && <span className="text-on-surface-variant">{formatAppCount(apps.data.length)}</span>}
        {filtered && (
          <button type="button" onClick={resetFilters} className="min-h-11 font-semibold text-primary">
            Показать все{allCount !== undefined ? ` ${allCount}` : ''}
          </button>
        )}
      </div>

      <section aria-label="Список приложений" aria-busy={apps.isFetching} className="mt-space-sm space-y-space-md">
        {apps.isPending &&
          Array.from({ length: SKELETON_ROWS }, (_, index) => <Skeleton key={index} className="h-[72px]" />)}

        {apps.isError && <ErrorState message={errorMessage(apps.error)} onRetry={() => void apps.refetch()} />}

        {apps.data?.length === 0 && (
          <EmptyState
            icon="search_off"
            title="Ничего не нашли"
            text="Попробуйте другой запрос или напишите в поддержку, и мы добавим нужное приложение."
            action={
              <div className="flex flex-col">
                {filtered && search.trim() && (
                  <button type="button" onClick={() => updateFilters(ALL_CATEGORY, search)} className="min-h-11 text-label-lg text-primary">
                    Искать во всех категориях
                  </button>
                )}
                <button type="button" onClick={resetFilters} className="min-h-11 text-label-lg text-primary">
                  Сбросить фильтры
                </button>
              </div>
            }
          />
        )}

        {!!apps.data?.length && (
          <ul className="space-y-2" onClickCapture={(event) => {
            if (event.target instanceof Element && event.target.closest('a')) previousList = { key, top: window.scrollY };
          }}>
            {apps.data.map((app) => (
              <li key={app.id}>
                <AppRow app={app} isInCart={cartIds.includes(app.id)} discountPerItemKopecks={discountPerItemKopecks}
                  onToggleCart={toggleCart} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <CartBar hasBottomNav />
    </Page>
  );
}
