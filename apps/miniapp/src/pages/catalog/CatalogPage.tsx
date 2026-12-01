import { discountTierFor, type AppDto } from '@istock/shared';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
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

export function CatalogPage() {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState(ALL_CATEGORY);
  const appsHeading = useRef<HTMLHeadingElement>(null);
  const debouncedSearch = useDebounce(search.trim(), SEARCH_DEBOUNCE_MS);
  const isBrowsing = !search.trim() && category === ALL_CATEGORY;

  const query = { q: debouncedSearch || undefined, category: category === ALL_CATEGORY ? undefined : category };
  const categories = useQuery({ queryKey: queryKeys.categories, queryFn: api.categories, staleTime: Infinity });
  const apps = useQuery({ queryKey: queryKeys.apps(query), queryFn: () => api.apps(query), placeholderData: (prev) => prev });
  const digital = useQuery({ queryKey: ['digital-catalog'], queryFn: api.digitalCatalog, staleTime: 60_000 });
  const storefront = storefrontSections(digital.data);

  const cartIds = useCartIds();
  const addToCart = useAddToCart();
  const discountPerItemKopecks = discountTierFor(cartIds.length)?.perItemKopecks ?? 0;
  const toggleCart = (app: AppDto) => {
    if (cartIds.includes(app.id)) cartStore.remove(app.id);
    else addToCart(app);
  };

  const resetFilters = () => {
    setSearch('');
    setCategory(ALL_CATEGORY);
  };

  const goToApps = () => {
    appsHeading.current?.focus({ preventScroll: true });
    appsHeading.current?.scrollIntoView?.({ block: 'start' });
  };

  return (
    <Page subtitle="Каталог">
      <h1 className="sr-only">Каталог</h1>
      <div className="flex flex-col gap-space-md">
        <SearchBar value={search} onChange={setSearch} />
        <CategoryChips categories={categories.data ?? []} activeId={category} onSelect={setCategory} />
      </div>
      {isBrowsing && <CatalogServiceLinks {...storefront} onAppsClick={goToApps} />}
      <div className="mt-space-xl flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <h2 ref={appsHeading} tabIndex={-1}
          className="flex scroll-mt-[calc(4rem+var(--tg-content-safe-area-inset-top,0px))] items-center gap-2 text-headline-sm focus:outline-none before:h-4 before:w-1 before:rounded-full before:bg-primary">
          {search.trim() ? 'Результаты поиска' : 'iOS-приложения'}
        </h2>
        {apps.data && <span className="text-label-md text-on-surface-variant">{formatAppCount(apps.data.length)}</span>}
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
              <button type="button" onClick={resetFilters} className="text-label-lg text-primary">
                Сбросить фильтры
              </button>
            }
          />
        )}

        {!!apps.data?.length && (
          <ul className="space-y-space-md">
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
