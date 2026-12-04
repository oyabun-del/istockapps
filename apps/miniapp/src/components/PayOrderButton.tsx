import type { OrderDto } from '@istock/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import { api, errorMessage } from '../lib/api';
import { queryKeys } from '../lib/queries';
import { openPaymentLink } from '../lib/telegram';
import { Button } from './ui/Button';

type Props = Pick<ComponentProps<typeof Button>, 'size' | 'icon' | 'children'> & { order: OrderDto; onClose?: () => void };

export function PayOrderButton({ order, onClose, ...props }: Props) {
  const client = useQueryClient();
  const resume = useMutation({
    mutationFn: () => api.resumeStarsInvoice(order.id),
    onSuccess: (fresh) => {
      client.setQueryData(queryKeys.order(order.id), fresh);
      void client.invalidateQueries({ queryKey: queryKeys.orders });
      if (fresh.paymentUrl) openPaymentLink(fresh.paymentUrl, fresh.paymentMethod, onClose);
    },
  });
  const pay = () => {
    if (order.paymentMethod === 'XTR') resume.mutate();
    else if (order.paymentUrl) openPaymentLink(order.paymentUrl, order.paymentMethod, onClose);
  };
  return <>
    <Button {...props} isFullWidth isLoading={resume.isPending} onClick={pay} />
    {resume.isError && <p role="alert" className="text-body-sm text-error">{errorMessage(resume.error)}</p>}
  </>;
}
