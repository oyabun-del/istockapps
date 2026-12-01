import type { CategoryDto } from '@istock/shared';
import { motion } from 'motion/react';
import { Icon } from '../../components/ui/Icon';
import { toIconName } from '../../lib/icons';
import { HIGHLIGHT_SPRING } from '../../lib/motion';
import { hapticImpact } from '../../lib/telegram';

type Props = {
  categories: CategoryDto[];
  activeId: string;
  onSelect: (id: string) => void;
};

export function CategoryChips({ categories, activeId, onSelect }: Props) {
  if (categories.length === 0) return null;

  return (
    <div role="tablist" aria-label="Категории" className="-mx-margin flex items-center gap-1.5 overflow-x-auto px-margin">
      {categories.map((category) => {
        const isActive = category.id === activeId;
        return (
          <button
            key={category.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => {
              hapticImpact('light');
              onSelect(category.id);
            }}
            className={`relative flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-label-md transition-[color,transform] duration-200 before:absolute before:inset-x-0 before:inset-y-1.5 before:rounded-full before:bg-surface-container-low focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary active:scale-95 ${
              isActive ? 'text-on-primary-container' : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            {isActive && (
              <motion.span
                layoutId="category-active"
                transition={HIGHLIGHT_SPRING}
                className="absolute inset-x-0 inset-y-1.5 rounded-full bg-primary-container"
              />
            )}
            <Icon name={toIconName(category.icon)} className="relative text-[16px]" />
            <span className="relative">{category.title}</span>
          </button>
        );
      })}
    </div>
  );
}
