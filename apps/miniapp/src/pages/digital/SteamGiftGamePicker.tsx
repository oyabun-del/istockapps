import { STEAM_GIFT_SEARCH_LIMIT, STEAM_GIFT_SEARCH_MAX_LENGTH, type DigitalGameDto } from '@istock/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import steamLogo from '../../assets/storefront/steam.svg';
import { Icon } from '../../components/ui/Icon';
import { ErrorState } from '../../components/ui/StateViews';
import { useDebounce } from '../../hooks/useDebounce';
import { api, errorMessage } from '../../lib/api';

const SEARCH_DEBOUNCE_MS = 300;

function SteamGameLabel({ name }: { name: string }) {
  return (
    <>
      <img src={steamLogo} alt="" width={28} height={28} className="size-7 shrink-0 object-cover object-left" />
      <span className="min-w-0 break-words text-label-lg">{name}</span>
    </>
  );
}

export function SteamGiftGamePicker({ game, onSelect }: {
  game?: DigitalGameDto;
  onSelect: (game?: DigitalGameDto) => void;
}) {
  const [search, setSearch] = useState('');
  const term = search.trim();
  const query = useDebounce(term, SEARCH_DEBOUNCE_MS);
  const showResults = Boolean(term) && query === term;
  const games = useQuery({
    queryKey: ['digital-games', query],
    queryFn: () => api.digitalGames(query),
    enabled: !game && showResults,
    retry: false,
  });

  if (game) {
    return (
      <div className="flex min-w-0 items-center gap-2 rounded-xl border border-outline bg-surface-container-lowest px-3 py-1">
        <SteamGameLabel name={game.name} />
        <button type="button" className="ml-auto min-h-11 shrink-0 px-1 text-label-lg text-primary"
          onClick={() => onSelect()} autoFocus>
          Изменить игру
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label className="flex flex-col gap-2 text-label-lg">
        Поиск игры
        <span className="relative flex items-center">
          <Icon name="search" className="pointer-events-none absolute left-3 text-[20px] text-outline" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
            placeholder="Введите название игры" maxLength={STEAM_GIFT_SEARCH_MAX_LENGTH}
            autoComplete="off" autoFocus={Boolean(search)} enterKeyHint="search"
            className="min-h-12 w-full rounded-xl border border-outline bg-surface-container-lowest py-2.5 pl-10 pr-3 text-base placeholder:text-outline" />
        </span>
      </label>
      {term && (!showResults || games.isPending) && (
        <p role="status" className="text-body-sm text-on-surface-variant">Ищем игры…</p>
      )}
      {showResults && games.isError && <ErrorState message={errorMessage(games.error)} onRetry={() => void games.refetch()} />}
      {showResults && games.isSuccess && (
        games.data.length ? (
          <>
            <ul aria-label="Результаты поиска игр" className="max-h-72 space-y-1.5 overflow-y-auto overscroll-contain p-1">
              {games.data.map((result) => (
                <li key={result.appid}>
                  <button type="button" onClick={() => onSelect(result)}
                    className="digital-choice flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left">
                    <SteamGameLabel name={result.name} />
                    <Icon name="chevron_right" className="ml-auto shrink-0 text-[18px] text-primary" />
                  </button>
                </li>
              ))}
            </ul>
            {games.data.length === STEAM_GIFT_SEARCH_LIMIT && (
              <p className="text-body-sm text-on-surface-variant">Уточните название, если нужной игры нет в списке.</p>
            )}
          </>
        ) : <p role="status" className="text-body-sm text-on-surface-variant">Игры не найдены.</p>
      )}
    </div>
  );
}
