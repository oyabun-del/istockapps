import { Link } from 'react-router-dom';
import type { storefrontSections } from '../digital/storefront';

export function CatalogServiceLinks({ services, cards }: ReturnType<typeof storefrontSections>) {
  const steam = services.find(({ mode }) => mode === 'topup' || mode === 'gift');
  const links = [...(steam ? [{ ...steam, label: 'Steam' }] : []), ...cards, ...services.filter(({ mode }) => mode === 'stars')];
  if (!links.length) return null;

  return (
    <nav aria-label="Пополнения и подарочные карты" className="mt-3 border-y border-outline-variant/60 py-1">
      <ul className="-mx-2 flex flex-wrap gap-x-1">
        {links.map(({ id, label }) => (
          <li key={id}>
            <Link to={`/digital?service=${id}`}
              className="flex min-h-11 items-center rounded-lg px-2 text-label-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
