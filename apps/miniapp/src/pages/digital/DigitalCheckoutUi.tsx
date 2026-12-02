import { formatRub, type ActivePaymentMethod, type DigitalOfferDto } from '@istock/shared';
import type { ReactNode, Ref } from 'react';
import { Icon } from '../../components/ui/Icon';
import { Skeleton } from '../../components/ui/StateViews';
import type { IconName } from '../../lib/icons';
import { PAYMENT_METHOD_META } from '../../lib/order-status';
import './digital-checkout.css';

export function ServiceHeading({ title, description, art, icon, headingRef }: {
  title: string;
  description: string;
  art?: string;
  icon: IconName;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  return (
    <header className="digital-service-heading">
      <span className="digital-service-icon" aria-hidden="true">
        {art ? <img src={art} alt="" width={100} height={100} /> : <Icon name={icon} />}
      </span>
      <div className="relative min-w-0">
        <h1 ref={headingRef} tabIndex={-1} className="digital-scroll-target break-words text-headline-lg text-white">{title}</h1>
        <p className="mt-1 text-body-sm text-slate-200">{description}</p>
      </div>
    </header>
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

export function DigitalOfferPicker({ loading, offers, selected, title, art, onSelect }: {
  loading: boolean;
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
      <div className="digital-offer-grid">
        {offers?.map(({ id, name, priceKopecks }) => (
          <label key={id} className="relative min-w-0">
            <input type="radio" name="nominal" className="peer sr-only" value={id}
              checked={selected === id} onChange={() => onSelect(id)} />
            <span className="digital-offer">
              <span className="digital-offer-art" aria-hidden="true">
                {art
                  ? <img src={art} alt="" width={36} height={36} className="relative size-9 object-contain" />
                  : <Icon name="credit_card" className="relative text-[25px]" />}
              </span>
              <Icon name="check_circle" className="digital-choice-check absolute right-3 top-3 text-[19px]" />
              <span className="break-words text-headline-sm">{name}</span>
              <span className="mt-auto break-words text-body-md font-semibold tabular-nums text-slate-300">{formatRub(priceKopecks)}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function DigitalPaymentOptions({ methods, selected, onSelect }: {
  methods: ActivePaymentMethod[];
  selected?: ActivePaymentMethod;
  onSelect: (method: ActivePaymentMethod) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-label-lg">Способ оплаты</legend>
      <div className="flex flex-wrap gap-2">
        {methods.map((method) => {
          const meta = PAYMENT_METHOD_META[method];
          return (
            <label key={method} className="relative flex min-w-0 flex-1">
              <input type="radio" name="digital-payment" className="peer sr-only" checked={selected === method}
                value={method} onChange={() => onSelect(method)} />
              <span className="digital-choice flex min-h-12 flex-1 flex-col items-center justify-center gap-1.5 px-2 py-2 text-center text-label-lg sm:flex-row">
                <Icon name={method === 'XTR' ? 'auto_awesome' : meta.icon} className="shrink-0 text-[17px]" />
                {meta.label}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
