import { formatRub, priceItem, type AppDto } from '@istock/shared';
import { Link } from 'react-router-dom';
import { AppIcon } from '../../components/ui/AppIcon';
import { Icon } from '../../components/ui/Icon';
import { hapticImpact } from '../../lib/telegram';

type Props = {
  app: AppDto;
  isInCart: boolean;
  /** Discount the cart's tier gives each app; shown only on apps in the cart. */
  discountPerItemKopecks: number;
  onToggleCart: (app: AppDto) => void;
};

function Price({ app, isInCart, discountPerItemKopecks }: Omit<Props, 'onToggleCart'>) {
  const { discountKopecks, totalKopecks } = priceItem(app.priceKopecks, isInCart ? discountPerItemKopecks : 0);
  return (
    <span className="flex shrink-0 flex-col items-end whitespace-nowrap tabular-nums">
      <span className="text-headline-md font-bold text-on-surface">{formatRub(totalKopecks)}</span>
      {discountKopecks > 0 && <s className="text-body-sm text-on-surface-variant">{formatRub(app.priceKopecks)}</s>}
    </span>
  );
}

export function AppRow({ app, isInCart, discountPerItemKopecks, onToggleCart }: Props) {
  const cartLabel = isInCart ? `Убрать ${app.name} из корзины` : `Добавить ${app.name} в корзину`;
  return (
    <div className="flex items-center gap-2 py-2.5">
      <Link
        to={`/apps/${encodeURIComponent(app.id)}`}
        onClick={() => hapticImpact('light')}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <AppIcon key={app.iconUrl} src={app.iconUrl} />
        <span className="flex min-w-0 flex-col">
          <span className="break-words text-body-md font-semibold text-on-surface">{app.name}</span>
          {app.subtitle && <span className="truncate text-body-sm text-on-surface-variant">{app.subtitle}</span>}
        </span>
      </Link>
      <Price app={app} isInCart={isInCart} discountPerItemKopecks={discountPerItemKopecks} />
      <button
        type="button"
        aria-label={cartLabel}
        aria-pressed={isInCart}
        onClick={() => onToggleCart(app)}
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
          isInCart ? 'bg-primary-container text-on-primary' : 'bg-surface-container-high text-on-surface hover:bg-surface-bright'
        }`}
      >
        <Icon name={isInCart ? 'check' : 'add_shopping_cart'} className="text-[20px]" />
      </button>
    </div>
  );
}
