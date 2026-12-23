import { Icon } from '../../components/ui/Icon';

type Props = {
  value: string;
  filtered?: boolean;
  onChange: (value: string) => void;
};

export function SearchBar({ value, onChange, filtered }: Props) {
  return (
    <div className="relative flex w-full items-center">
      <Icon name="search" className="pointer-events-none absolute left-3.5 text-[18px] text-outline" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={filtered ? 'Поиск в категории' : 'Поиск приложений'}
        aria-label="Поиск приложений"
        enterKeyHint="search"
        className="h-11 w-full rounded-[14px] bg-surface-container-low pl-10 pr-10 text-body-md text-on-surface transition-colors placeholder:text-outline focus:bg-surface-container focus:outline-none focus:ring-2 focus:ring-primary [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Очистить поиск"
          className="absolute right-0 flex h-11 w-11 items-center justify-center rounded-full text-outline hover:text-on-surface"
        >
          <Icon name="cancel" className="text-[18px]" />
        </button>
      )}
    </div>
  );
}
