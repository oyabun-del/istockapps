import type { DigitalCardCategoryDto } from '@istock/shared';
import { useId, useRef, useState } from 'react';
import { Icon } from '../../components/ui/Icon';

const FLAGS_PATH = '../../../node_modules/flag-icons/flags/4x3/';
const flags = import.meta.glob<string>('../../../node_modules/flag-icons/flags/4x3/??.svg', {
  eager: true, exhaustive: true, import: 'default', query: '?url&no-inline',
});
const countries = new Intl.DisplayNames('ru', { type: 'region' });
const countriesEn = new Intl.DisplayNames('en', { type: 'region' });
const otherRegions: Record<string, string> = {
  GLOBAL: 'Весь мир',
  EU: 'Европа',
  CIS: 'СНГ',
  MENA: 'Ближний Восток и Северная Африка',
  LATAM: 'Латинская Америка',
};
const regionSearchNames: Record<string, string> = { GB: 'UK Англия', AE: 'UAE', SA: 'KSA', US: 'USA Соединенные Штаты' };
const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const field = `min-h-12 w-full rounded-xl border border-outline bg-surface-container-lowest px-3 py-2 text-base ${focus}`;

function regionName(code: string | undefined, names: Intl.DisplayNames) {
  if (!code) return undefined;
  return otherRegions[code] ?? (/^[A-Z]{2}$/.test(code) ? names.of(code) : code);
}

export function cardRegionLabel(code: string | undefined) {
  return code === 'US' ? 'США' : regionName(code, countries);
}

function RegionFlag({ code }: { code?: string }) {
  if (!code) return null;
  const flag = otherRegions[code] ? undefined : flags[`${FLAGS_PATH}${code.toLowerCase()}.svg`];
  return flag
    ? <img src={flag} alt="" width={24} height={18} loading="lazy" className="shrink-0 rounded-sm object-cover" />
    : <Icon name="public" className="shrink-0 text-[20px] text-primary" />;
}

function normalizeSearch(value: string) {
  return value.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
}

function groupByRegion(categories: DigitalCardCategoryDto[]) {
  const groups = new Map<string, DigitalCardCategoryDto[]>();
  for (const category of categories) {
    const key = category.regionCode ?? category.id;
    const group = groups.get(key);
    if (group) group.push(category);
    else groups.set(key, [category]);
  }
  return [...groups].map(([key, cards]) => {
    const { name, regionCode } = cards[0]!;
    const label = cardRegionLabel(regionCode) ?? name;
    const search = normalizeSearch([
      label, regionCode, regionName(regionCode, countriesEn), regionCode && regionSearchNames[regionCode],
    ].join(' '));
    return { key, cards, label, search, regionCode };
  }).sort((a, b) => a.label.localeCompare(b.label, 'ru'));
}

export function CardCategoryPicker({ categories, categoryId, regionHelp, quickSelect = false, onSelect }: {
  categories: DigitalCardCategoryDto[];
  categoryId: string;
  regionHelp?: string;
  quickSelect?: boolean;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const panelId = useId();
  const helpId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const groups = groupByRegion(categories);
  const selected = groups.find(({ cards }) => cards.some(({ id }) => id === categoryId));
  if (!groups.length || (groups.length === 1 && !groups[0]!.regionCode && groups[0]!.cards.length === 1)) return null;

  const canChoose = groups.length > 1 || !selected || Boolean(regionHelp);
  const showQuickSelect = quickSelect && groups.length <= 4;
  const label = categories.every(({ regionCode }) => regionCode) ? 'Регион аккаунта' : 'Регион и тип карты';
  const query = normalizeSearch(search);
  const visible = groups.filter((group) => group.search.includes(query));
  const selectedLabel = selected && <><RegionFlag code={selected.regionCode} />{selected.label}</>;

  return (
    <div className="digital-panel space-y-3">
      <fieldset className="min-w-0">
        <legend className="mb-2 text-headline-sm">{label}</legend>
        {showQuickSelect ? (
          <div className="grid grid-cols-2 gap-2" aria-describedby={regionHelp ? helpId : undefined}>
            {groups.map((group) => (
              <button key={group.key} type="button" aria-pressed={group.key === selected?.key}
                onClick={() => { if (group.key !== selected?.key) onSelect(group.cards[0]!.id); }}
                className="digital-choice flex min-h-11 min-w-0 items-center gap-2 px-2 py-2 text-left text-label-lg">
                <RegionFlag code={group.regionCode} />
                <span className="min-w-0 break-words">{group.label}</span>
              </button>
            ))}
          </div>
        ) : canChoose ? (
          <>
            <button type="button" ref={toggle} aria-expanded={open} aria-controls={panelId}
              aria-describedby={regionHelp ? helpId : undefined}
              onClick={() => { setOpen(!open); setSearch(''); }}
              className={`${field} flex items-center gap-2 text-left`}>
              {selectedLabel ?? 'Выберите регион'}
              <Icon name="expand_more" className={`ml-auto shrink-0 text-[20px] ${open ? 'rotate-180' : ''}`} />
            </button>
            <div id={panelId} hidden={!open} className="mt-2 rounded-xl bg-surface-container p-2"
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setOpen(false);
                  toggle.current?.focus();
                }
              }}>
              {open && groups.length > 6 && (
                <input type="search" aria-label="Поиск по регионам" placeholder="Поиск по регионам" className={field}
                  value={search} onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
              )}
              {open && (
                <ul className="mt-1 max-h-60 space-y-0.5 overflow-y-auto p-1">
                  {visible.map((group) => (
                    <li key={group.key}>
                      <button type="button" aria-pressed={group.key === selected?.key}
                        onClick={() => {
                          if (group.key !== selected?.key) onSelect(group.cards[0]!.id);
                          setOpen(false);
                          toggle.current?.focus();
                        }}
                        className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-body-md ${focus} ${group.key === selected?.key ? 'bg-surface-container-high text-primary' : 'hover:bg-surface-container-high'}`}>
                        <RegionFlag code={group.regionCode} />
                        {group.label}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {open && !visible.length && <p role="status" className="p-2 text-body-sm">Регионы не найдены</p>}
            </div>
          </>
        ) : <div className={`${field} flex items-center gap-2`}>{selectedLabel}</div>}
        {regionHelp && <p id={helpId} className="mt-2 text-body-sm text-on-surface-variant">{regionHelp}</p>}
      </fieldset>
      {selected && selected.cards.length > 1 && (
        <label className="flex flex-col gap-2 text-label-lg">
          Тип карты
          <select className={field} value={categoryId} onChange={(event) => onSelect(event.target.value)}>
            {selected.cards.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}
