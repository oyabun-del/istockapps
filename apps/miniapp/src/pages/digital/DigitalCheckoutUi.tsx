import { formatRub, type DigitalOfferDto } from '@istock/shared';
import type { ReactNode, Ref } from 'react';
import { Icon } from '../../components/ui/Icon';
import { Skeleton } from '../../components/ui/StateViews';
import { ServiceBanner } from './ServiceBanner';
import './digital-checkout.css';

export function ServiceHeading({ serviceId, title, description, art, headingRef }: {
  title: string;
  description: string;
  art?: string;
  serviceId: string;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  return (
    <ServiceBanner serviceId={serviceId} art={art}>
      <h1 ref={headingRef} tabIndex={-1} className="digital-scroll-target text-headline-md font-bold tracking-tight focus:outline-none max-[359px]:text-headline-sm">{title}</h1>
      <p className="mt-1 text-body-sm text-white/90">{description}</p>
    </ServiceBanner>
  );
}
export function FieldHelp({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="digital-help">
      <summary>
        <Icon name="help" className="text-[17px]" />
        {title}
        <Icon name="expand_more" className="ml-auto text-[17px]" />
      </summary>
      <p className="pb-2 text-body-sm text-on-surface-variant">{children}</p>
    </details>
  );
}

export function DigitalOfferPicker({ loading, offers, selected, title, art, compact, onSelect }: {
  loading: boolean;
  compact?: boolean;
  offers?: DigitalOfferDto[];
  selected: string;
  title: string;
  art?: string;
  onSelect: (id: string) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-3 text-headline-sm">{title}</legend>
      {loading && (
        <div role="status" className="grid grid-cols-2 gap-2">
          <span className="sr-only">Загружаем номиналы</span>
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      )}
      {offers?.length === 0 && <p className="digital-panel text-body-sm text-on-surface-variant">Нет в наличии</p>}
      <div className="digital-offer-grid" data-compact={compact}>
        {offers?.map(({ id, name, priceKopecks }) => (
          <label key={id} className="relative min-w-0">
            <input type="radio" name="nominal" className="peer sr-only" value={id}
              checked={selected === id} onChange={() => onSelect(id)} />
            <span className="digital-offer">
              {!compact && <span className="digital-offer-art" aria-hidden="true">
                {art
                  ? <img src={art} alt="" width={36} height={36} className="relative size-9 object-contain" />
                  : <Icon name="credit_card" className="relative text-[25px]" />}
              </span>}
              <Icon name="check_circle" className="digital-choice-check absolute right-3 top-3 text-[19px]" />
              <span className="break-words pr-6 text-headline-sm">{name}</span>
              <span className="mt-auto break-words text-body-md font-semibold tabular-nums text-slate-300">{formatRub(priceKopecks)}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
