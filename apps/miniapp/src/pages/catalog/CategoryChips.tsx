import type { CategoryDto } from '@istock/shared';
import { useEffect, useRef } from 'react';
import { hapticImpact } from '../../lib/telegram';
import { Icon } from '../../components/ui/Icon';

type Props = {
  categories: readonly CategoryDto[];
  activeId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
};

export function CategoryChips({ categories, activeId, onSelect, onClose }: Props) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus({ preventScroll: true });
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <section aria-labelledby="category-title">
      <button ref={close} type="button" onClick={onClose} className="flex min-h-11 items-center gap-2 text-label-lg text-primary">
        <Icon name="arrow_back" className="text-[20px]" />К каталогу
      </button>
      <h1 id="category-title" className="mb-4 text-headline-lg">Категории приложений</h1>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
        {categories.map(({ id, title, count }) => {
          const selected = id === activeId;
          const all = id === 'all';
          return (
            <button type="button" key={id} aria-pressed={selected}
              onClick={() => { hapticImpact('light'); onSelect(id); }}
              className={`flex min-h-[54px] items-center gap-1.5 rounded-[14px] px-3 py-2 text-left text-label-lg max-[359px]:px-2 max-[359px]:text-body-sm ${
                all ? 'col-span-2' : ''
              } ${selected ? 'bg-primary-container/20 text-primary ring-1 ring-inset ring-primary' : 'bg-surface-container hover:bg-surface-container-high'}`}>
              {all && <Icon name="apps" className="text-[20px]" />}
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{all ? 'Все приложения' : title}</span>
              {count !== undefined && <span className="tabular text-body-sm font-normal text-on-surface-variant">{count}</span>}
              {selected && <Icon name="check_circle" className="text-[17px]" />}
            </button>
          );
        })}
      </div>
    </section>
  );
}
