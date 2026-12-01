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
        to={`/apps/${encodeURIComponent(app.id)}`}
        onClick={() => hapticImpact('light')}
        className="flex min-w-0 flex-1 items-center gap-3.5 rounded-l-xl py-3.5 pl-3.5 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        <AppIcon key={app.iconUrl} src={app.iconUrl} />
        <span className="min-w-0 flex-1 truncate text-headline-sm text-on-surface">{app.name}</span>
        <span className="shrink-0 whitespace-nowrap text-label-lg font-bold tabular-nums text-secondary">{formatRub(totalKopecks)}</span>
      </Link>
      <button
        type="button"
        aria-label={cartLabel}
        aria-pressed={isInCart}
        onClick={() => onToggleCart(app)}
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
          isInCart ? 'text-primary' : 'text-outline hover:text-on-surface'
        }`}
      >
        <Icon name={isInCart ? 'check' : 'add_shopping_cart'} className="text-[20px]" />
      </button>
    </div>
  );
}
