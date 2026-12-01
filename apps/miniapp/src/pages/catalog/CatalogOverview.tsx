import { Link } from 'react-router-dom';
import { Icon } from '../../components/ui/Icon';
import type { IconName } from '../../lib/icons';
import type { storefrontSections } from '../digital/storefront';

const TILE = 'group min-w-0 rounded-2xl bg-surface-container p-3.5 text-left hover:bg-surface-container-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:p-4';

function TileIcon({ art, icon }: { art?: string; icon: IconName }) {
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-container-high text-primary">
      {art ? <img src={art} alt="" width={44} height={44} className="h-full w-full object-contain p-1" /> : <Icon name={icon} />}
    </span>
  );
}

function RowContent({ title, description, art, icon }: { title: string; description: string; art?: string; icon: IconName }) {
  return (
    <>
      <TileIcon art={art} icon={icon} />
      <span className="min-w-0 flex-1">
        <span className="block text-headline-sm">{title}</span>
        <span className="mt-1 block text-body-sm text-on-surface-variant">{description}</span>
      </span>
      <Icon name="chevron_right" className="shrink-0 rounded-full bg-surface-container-high p-1.5 text-[18px] text-primary" />
    </>
  );
}

type Props = ReturnType<typeof storefrontSections> & { onBrowseApps: () => void };

export function CatalogOverview({ services, cards, onBrowseApps }: Props) {
  const steam = services.find(({ mode }) => mode === 'topup' || mode === 'gift');
  const stars = services.find(({ mode }) => mode === 'stars');
  const steamDescription = services.some(({ mode }) => mode === 'topup') && services.some(({ mode }) => mode === 'gift')
    ? 'Пополнение баланса и игры подарком'
    : steam?.description;

  return (
    <>
      <Link to="/guide" className={`${TILE} flex items-start gap-4 bg-gradient-to-br from-surface-container to-surface-container-high`}>
        <span className="min-w-0 flex-1">
          <span className="block text-headline-md">Установка без компьютера</span>
          <span className="mt-2 block text-body-sm text-on-surface-variant">Как установить и активировать приложение на iPhone.</span>
        </span>
        <TileIcon icon="verified_user" />
      </Link>
      <section aria-labelledby="catalog-sections" className="space-y-3">
        <h2 id="catalog-sections" className="border-l-[3px] border-primary pl-2.5 text-headline-sm">Навигация по разделам</h2>
        <div className="grid grid-cols-2 gap-2.5">
          {steam && (
            <Link to={`/digital?service=${steam.id}`} className={`${TILE} col-span-2 flex items-center gap-3`}>
              <RowContent {...steam} title="Steam" description={steamDescription ?? steam.description} />
            </Link>
          )}
          <button type="button" onClick={onBrowseApps} className={`${TILE} col-span-2 flex items-center gap-3`}>
            <RowContent title="iOS-приложения" description="Приложения и игры для iPhone" icon="apps" />
          </button>
          {cards.map(({ id, label, description, art, icon }) => (
            <Link key={id} to={`/digital?service=${id}`} className={`${TILE} flex min-h-32 flex-col items-start`}>
              <TileIcon art={art} icon={icon} />
              <span className="mt-3 block text-label-lg">{label}</span>
              <span className="mt-1 block text-body-sm text-on-surface-variant">{description}</span>
              <Icon name="chevron_right" className="mt-auto self-end text-[18px] text-primary" />
            </Link>
          ))}
          {stars && (
            <Link to={`/digital?service=${stars.id}`} className={`${TILE} col-span-2 flex items-center gap-3`}>
              <RowContent {...stars} title={stars.label} />
            </Link>
          )}
        </div>
      </section>
    </>
  );
}
