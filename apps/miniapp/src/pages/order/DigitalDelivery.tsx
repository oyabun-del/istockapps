import type { OrderDto } from '@istock/shared';
import { useQuery } from '@tanstack/react-query';
import { ErrorState } from '../../components/ui/StateViews';
import { api, errorMessage } from '../../lib/api';

export function DigitalDelivery({ order }: { order: OrderDto }) {
  const isComplete = order.status === 'completed';
  const isCard = order.digital?.kind === 'card';
  const codes = useQuery({
    queryKey: ['digital-codes', order.id],
    queryFn: () => api.digitalCodes(order.id),
    enabled: isComplete && isCard,
    gcTime: 0,
  });
  return (
    <section aria-live="polite" className="flex flex-col gap-space-sm rounded-xl bg-surface-container p-space-lg">
      {order.digital?.needsReview ? (
        <p>Поддержка проверяет выдачу. Оплата получена.</p>
      ) : !isComplete ? (
        <p>Заказ выполняется автоматически</p>
      ) : !isCard ? (
        <p>{order.digital?.kind === 'gift' ? 'Подарок отправлен в Steam'
          : order.digital?.kind === 'stars' ? 'Stars зачислены получателю' : 'Баланс Steam пополнен'}</p>
      ) : (
        <>
          <h2 className="text-headline-sm">Код активации</h2>
          {codes.isPending && <p>Загружаем код…</p>}
          {codes.isError && <ErrorState message={errorMessage(codes.error)} onRetry={() => void codes.refetch()} />}
          {codes.data?.codes.map((code, index) => (
            <code key={index} className="select-all break-all rounded-lg bg-surface-container-lowest p-space-md">{code}</code>
          ))}
        </>
      )}
    </section>
  );
}
