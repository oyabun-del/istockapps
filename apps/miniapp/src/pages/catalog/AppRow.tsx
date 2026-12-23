import { formatRub, priceItem, type AppDto } from '@istock/shared';
import { Link } from 'react-router-dom';
import { AppIcon } from '../../components/ui/AppIcon';
import { Icon } from '../../components/ui/Icon';
import { hapticImpact } from '../../lib/telegram';

type Props = {
  app: AppDto;
  isInCart: boolean;
  discountPerItemKopecks: number;
  onToggleCart: (app: AppDto) => void;
};

export function AppRow({ app, isInCart, discountPerItemKopecks, onToggleCart }: Props) {
  const { totalKopecks } = priceItem(app.priceKopecks, isInCart ? discountPerItemKopecks : 0);
  const cartLabel = isInCart ? `Убрать ${app.name} из корзины` : `Добавить ${app.name} в корзину`;

  return (
    <div className="flex items-center rounded-xl bg-surface-container transition-colors hover:bg-surface-container-high">
      <Link
        to={`/apps/${encodeURIComponent(app.id)}`} state={{ fromCatalog: true }}
        onClick={() => hapticImpact('light')}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-l-xl py-2.5 pl-3 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        <AppIcon key={app.iconUrl} src={app.iconUrl} />
        <span className="min-w-0 flex-1 text-label-lg [overflow-wrap:anywhere] text-on-surface">{app.name}</span>
        <span className="shrink-0 whitespace-nowrap text-label-lg font-semibold tabular-nums text-on-surface">{formatRub(totalKopecks)}</span>
      </Link>
      <button
        type="button"
        aria-label={cartLabel}
        aria-pressed={isInCart}
        onClick={(event) => {
          const button = event.currentTarget;
          onToggleCart(app);
          if (!isInCart) requestAnimationFrame(() => button.scrollIntoView?.({ block: 'nearest' }));
        }}
        className={`flex h-11 w-11 scroll-mb-[calc(12rem+var(--tg-safe-area-inset-bottom,0px))] scroll-mt-20 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
          isInCart ? 'text-success' : 'text-primary hover:text-on-surface'
        }`}
      >
        <Icon name={isInCart ? 'check' : 'add_shopping_cart'} className="text-[20px]" />
      </button>
    </div>
  );
}
