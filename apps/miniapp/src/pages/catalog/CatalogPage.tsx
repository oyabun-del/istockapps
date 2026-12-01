import { discountTierFor, type AppDto } from '@istock/shared';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useRef, useState } from 'react';
import { CartBar } from '../../components/cart/CartBar';
import { Page } from '../../components/layout/Page';
import { SupportButton } from '../../components/SupportButton';
import { ErrorState, EmptyState, Skeleton } from '../../components/ui/StateViews';
import { Icon } from '../../components/ui/Icon';
import { useAddToCart } from '../../hooks/useCart';
import { useDebounce } from '../../hooks/useDebounce';
import { api, errorMessage } from '../../lib/api';
import { cartStore, formatAppCount, useCartIds } from '../../lib/cart';
import { EASE_OUT_EXPO, LIST_STAGGER_S } from '../../lib/motion';
import { queryKeys } from '../../lib/queries';
import { storefrontSections } from '../digital/storefront';
import { AppRow } from './AppRow';
import { CatalogOverview } from './CatalogOverview';
import { CategoryChips } from './CategoryChips';
import { SearchBar } from './SearchBar';

const SEARCH_DEBOUNCE_MS = 300;
const ALL_CATEGORY = 'all';
const SKELETON_ROWS = 5;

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

  return (
    <Page subtitle="Каталог">
      <h1 className="sr-only">Каталог</h1>
      <div className="flex flex-col gap-space-lg">
        <SearchBar value={search} onChange={setSearch} />
        <CategoryChips categories={categories.data ?? []} activeId={category} onSelect={setCategory} />
      </div>
      {isBrowsing && (
        <div className="mt-space-lg flex flex-col gap-space-xl">
          <CatalogOverview {...storefront} onBrowseApps={() => {
            appsHeading.current?.focus({ preventScroll: true });
            appsHeading.current?.scrollIntoView?.({ block: 'start' });
          }} />
        </div>
      )}
      <div className="mt-space-xl flex items-baseline justify-between gap-2">
        <h2 ref={appsHeading} tabIndex={-1}
          className="scroll-mt-[calc(4.5rem+var(--tg-content-safe-area-inset-top,0px))] border-l-[3px] border-primary pl-2.5 text-headline-sm focus:outline-none">
          {search.trim() ? 'Результаты поиска' : 'iOS-приложения'}
        </h2>
        {apps.data && <span className="text-label-md text-on-surface-variant">{formatAppCount(apps.data.length)}</span>}
      </div>

      <section aria-label="Список приложений" aria-busy={apps.isFetching} className="mt-space-md flex flex-col gap-space-md">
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

        <AnimatePresence initial mode="popLayout">
          {apps.data?.map((app, index) => (
            <motion.div
              key={app.id}
              layout="position"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.42, ease: EASE_OUT_EXPO, delay: index * LIST_STAGGER_S } }}
              exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.16 } }}
            >
              <AppRow
                app={app}
                isInCart={cartIds.includes(app.id)}
                discountPerItemKopecks={discountPerItemKopecks}
                onToggleCart={toggleCart}
              />
            </motion.div>
          ))}
        </AnimatePresence>
      </section>
      {isBrowsing && (
        <section className="my-space-xl flex flex-col gap-3 rounded-2xl bg-surface-container p-space-lg">
          <h2 className="flex items-center gap-2 text-headline-sm">
            <Icon name="support_agent" className="text-[20px] text-primary" />
            Поддержка в Telegram
          </h2>
          <SupportButton isSecondary />
        </section>
      )}
      <CartBar hasBottomNav />
    </Page>
  );
}
