import type { ReactNode } from 'react';
import { Icon } from '../../components/ui/Icon';
import './service-banner.css';

type Props = {
  serviceId: string;
  art?: string;
  children: ReactNode;
  featured?: boolean;
};

export function ServiceBanner({ serviceId, art, children, featured = false }: Props) {
  return (
    <div className="service-banner" data-brand={serviceId} data-featured={featured}>
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {children}
        {featured && (
          <span className="mt-3 flex items-center gap-1 text-body-sm font-semibold">
            Выбрать карту <Icon name="chevron_right" className="text-[17px]" />
          </span>
        )}
      </div>
      {art && (
        <span className="service-art" aria-hidden="true">
          <img src={art} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />
        </span>
      )}
    </div>
  );
}
