import type { OrderDto } from '@istock/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { CopyField } from '../../components/ui/CopyField';
import { Icon } from '../../components/ui/Icon';
import { ErrorState } from '../../components/ui/StateViews';
import { api, errorMessage } from '../../lib/api';

export function DigitalDelivery({ order, onRefresh, isRefreshing }: {
  order: OrderDto;
  onRefresh: () => void;
  isRefreshing: boolean;
}) {
  const isComplete = order.status === 'completed';
  const isCard = order.digital?.kind === 'card';
  const codes = useQuery({
    queryKey: ['digital-codes', order.id],
    queryFn: () => api.digitalCodes(order.id),
    enabled: isComplete && isCard && !order.digital?.needsReview,
    gcTime: 0,
  });
  return (
    <section className="flex min-w-0 flex-col gap-4">
      {order.digital?.needsReview ? (
        <>
          <p role="status">Поддержка проверяет выдачу. Оплата получена.</p>
          <Button variant="secondary" icon="refresh" onClick={onRefresh} isLoading={isRefreshing}>Обновить статус</Button>
        </>
      ) : !isComplete ? (
        <p role="status">Заказ выполняется автоматически</p>
      ) : !isCard ? (
        <p>{order.digital?.kind === 'gift' ? 'Подарок отправлен в Steam'
          : order.digital?.kind === 'stars' ? 'Stars зачислены получателю' : 'Баланс Steam пополнен'}</p>
      ) : (
        <>
          {codes.isPending && <p role="status">Загружаем код…</p>}
          {codes.isError && <ErrorState message={errorMessage(codes.error)} onRetry={() => void codes.refetch()} />}
          {codes.isSuccess && codes.data.codes.length === 0 && (
            <ErrorState message="Код пока недоступен. Повторите загрузку или напишите в поддержку."
              onRetry={() => void codes.refetch()} />
          )}
          {codes.data?.codes.map((code, index, list) => (
            <CopyField key={`${order.id}-${index}`} value={code} isCardCode
              label={list.length > 1 ? `Код ${index + 1}` : 'Код'} />
          ))}
          <p className="flex gap-2 text-body-sm text-on-surface-variant">
            <Icon name="lock" className="text-[18px] text-primary" />
            Храните код в секрете. Для обращения в поддержку достаточно номера заказа.
          </p>
          <Link to="/guide?topic=cards" className="flex min-h-12 items-center gap-3 rounded-xl bg-surface-container px-4 text-label-lg">
            <Icon name="help" className="text-[21px] text-primary" />
            Как использовать карту
            <Icon name="chevron_right" className="ml-auto text-[19px]" />
          </Link>
        </>
      )}
    </section>
  );
}
