import { Link } from 'react-router-dom';
import { Icon } from '../../components/ui/Icon';
import { ServiceBanner } from '../digital/ServiceBanner';
import type { storefrontSections } from '../digital/storefront';

export function CatalogServiceLinks({ services, cards }: ReturnType<typeof storefrontSections>) {
  const apple = cards.find(({ id }) => id === 'app-store');
  const remaining = cards.filter(({ id }) => id !== 'app-store');
  const [steam] = services;
  const tiles = steam ? [{ ...steam, label: 'Steam' }, ...remaining] : remaining;
  if (!apple && !tiles.length) return null;

  return (
    <nav aria-label="Разделы каталога" className="mb-3 space-y-5">
      {apple && (
        <Link to="/digital?service=app-store" state={{ fromCatalog: true }} className="block rounded-2xl">
          <ServiceBanner serviceId={apple.id} art={apple.art} featured>
            <span className="text-body-sm font-medium text-white/90">{apple.description}</span>
            <span className="mt-0.5 block text-headline-md font-bold tracking-tight max-[359px]:text-headline-sm">{apple.label}</span>
          </ServiceBanner>
        </Link>
      )}
      {tiles.length > 0 && (
        <section>
          <h2 className="mb-3 text-headline-sm">Игры и пополнения</h2>
          <div className="grid grid-cols-2 gap-3">
            {tiles.map(({ id, art, label, icon }) => (
              <Link key={id} to={`/digital?service=${id}`} state={{ fromCatalog: true }}
                className="flex min-h-[60px] min-w-0 items-center gap-2.5 rounded-[14px] bg-surface-container p-3 text-label-lg transition-colors hover:bg-surface-container-high max-[359px]:gap-[6px] max-[359px]:p-[8px] max-[359px]:text-body-sm">
                <span className="grid size-9 max-[359px]:size-[32px] shrink-0 place-items-center overflow-hidden rounded-[10px] bg-surface-container-high">
                  {art ? <img src={art} alt="" className={steam?.id === id || id === 'playstation'
                    ? 'size-full object-cover object-left' : 'size-8 max-[359px]:size-[28px] object-contain'} /> : <Icon name={icon} />}
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </nav>
  );
}
