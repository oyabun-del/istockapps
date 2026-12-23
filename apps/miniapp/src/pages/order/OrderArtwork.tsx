import type { OrderDto } from '@istock/shared';
import { AppIconStack } from '../../components/ui/AppIconStack';
import { CARD_SECTIONS } from '../digital/storefront';

export function OrderArtwork({ order }: { order: OrderDto }) {
  // The storefront label is only a hint for decoration. Keep the original order details intact.
  if (order.digital?.kind === 'card') {
    const name = order.items[0]?.name;
    const card = CARD_SECTIONS.find(({ label }) => name?.startsWith(label));
    if (card) return <img src={card.art} alt="" width={56} height={56} className="h-14 w-14 shrink-0 object-contain" />;
  }
  return <AppIconStack items={order.items} />;
}
