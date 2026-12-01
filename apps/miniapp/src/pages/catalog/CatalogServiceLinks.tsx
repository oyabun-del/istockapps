import { Link } from 'react-router-dom';
import { Icon } from '../../components/ui/Icon';
import type { IconName } from '../../lib/icons';
import type { storefrontSections } from '../digital/storefront';

const CARD_ORDER = ['playstation', 'roblox', 'pubg', 'app-store'] as const;
const CARD = 'relative flex w-full rounded-2xl bg-surface-container-low p-3 text-left transition-colors hover:bg-surface-container-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
const WIDE_CARD = 'min-h-20 items-center gap-3 px-4';

type CardContent = { label: string; description: string; icon: IconName; art?: string };

function ServiceCardContent({ label, description, icon, art, wide }: CardContent & { wide?: boolean }) {
  return (
    <>
      <span className={`flex shrink-0 items-center justify-center overflow-hidden bg-surface-container-high text-secondary ${wide ? 'h-14 w-14 rounded-xl' : 'h-10 w-10 rounded-lg'}`}>
        {art ? <img src={art} alt="" className="h-full w-full object-contain p-1.5" /> : <Icon name={icon} className="text-[22px]" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block break-words ${wide ? 'text-headline-sm' : 'text-body-md font-semibold'}`}>{label}</span>
        <span className="mt-0.5 block break-words text-body-sm text-on-surface-variant">{description}</span>
      </span>
      <Icon name="chevron_right" className={`shrink-0 text-[18px] text-outline ${wide ? '' : 'absolute right-3 top-6'}`} />
    </>
  );
}

function ServiceCard({ id, wide, ...content }: CardContent & { id: string; wide?: boolean }) {
  return (
    <Link to={`/digital?service=${id}`} state={{ fromCatalog: true }}
      className={`${CARD} ${wide ? WIDE_CARD : 'h-full min-h-28 flex-col gap-3'}`}>
      <ServiceCardContent {...content} wide={wide} />
    </Link>
  );
}

type Props = ReturnType<typeof storefrontSections> & { onAppsClick: () => void };

export function CatalogServiceLinks({ services, cards, onAppsClick }: Props) {
  const steamServices = services.filter(({ mode }) => mode === 'topup' || mode === 'gift');
  const [steam] = steamServices;
  const stars = services.find(({ mode }) => mode === 'stars');
  const orderedCards = CARD_ORDER.map((id) => cards.find((card) => card.id === id)).filter((card) => card !== undefined);
  if (!steam && !stars && !orderedCards.length) return null;

  return (
    <nav aria-labelledby="catalog-sections" className="mt-space-xl space-y-space-md">
      <h2 id="catalog-sections" className="flex items-center gap-2 text-headline-sm before:h-4 before:w-1 before:rounded-full before:bg-secondary">
        Разделы каталога
      </h2>
      {steam && (
        <ServiceCard {...steam} label="Steam"
          description={steamServices.length === 2 ? 'Пополнение баланса и игры подарком' : steam.description} wide />
      )}
      <button type="button" className={`${CARD} ${WIDE_CARD}`} onClick={onAppsClick}>
        <ServiceCardContent label="iOS-приложения" description="Приложения и игры для iPhone" icon="apps" wide />
      </button>
      {!!orderedCards.length && (
        <ul className="grid grid-cols-2 gap-space-md">
          {orderedCards.map((card) => (
            <li key={card.id} className="min-w-0">
              <ServiceCard {...card} />
            </li>
          ))}
        </ul>
      )}
      {stars && <ServiceCard {...stars} wide />}
    </nav>
  );
}
