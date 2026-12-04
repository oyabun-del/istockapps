import type { AdminFulfillment, AdminPayment, AdminSource } from '@istock/shared';

export const sourceLabel: Record<AdminSource, string> = { install: 'Install‑IOS', fazer: 'FazerCards', wata: 'WATA Stars' };
export const paymentLabel: Record<AdminPayment, string> = {
  pending: 'Ожидает оплаты', paid: 'Оплачено', failed: 'Сбой оплаты', closed: 'Закрыто',
  refunded: 'Возврат', review: 'На проверке', unknown: 'Нет данных',
};
export const fulfillmentLabel: Record<AdminFulfillment, string> = {
  waiting: 'После оплаты', queued: 'В очереди', processing: 'В обработке', download: 'Скачивание', activation: 'Активация',
  completed: 'Выполнено', review: 'Требует сверки', failed: 'Сбой исполнения', closed: 'Закрыто', unknown: 'Нет данных',
};
export const issueLabel: Record<string, string> = {
  amount_mismatch: 'Сумма платежа отличается от суммы заказа', payment_review: 'Платёж требует ручной сверки',
  payment_create_failed: 'Не удалось выставить счёт', payment_failed: 'Платёж завершился ошибкой',
  delivery_overdue: 'Срок выдачи истёк', fazer_timeout: 'Истекло время ожидания поставщика',
  fazer_uncertain: 'Проверьте создание заказа у поставщика', fazer_reference_mismatch: 'Номер заказа поставщика не совпал',
  fazer_supplier_failed: 'Поставщик сообщил об ошибке', fazer_unavailable: 'FazerCards временно недоступен',
  fazer_review: 'Выдача требует ручной сверки', wata_failed: 'WATA сообщила о сбое заказа',
  wata_create_uncertain: 'Проверьте создание счёта в WATA', wata_create_refused: 'WATA отклонила создание счёта',
  wata_unavailable: 'WATA временно недоступна', wata_review: 'WATA ожидает решения по оплате',
};

const installSteps = { delivery: 'выдаче', credentials: 'получении данных активации', code_wait_start: 'запросе кода', code_wait_status: 'проверке кода' };
for (const [step, label] of Object.entries(installSteps)) {
  issueLabel[`installios_${step}_unavailable`] = `Install‑IOS недоступен при ${label}`;
  issueLabel[`installios_${step}_expired`] = `Срок истёк при ${label}`;
  issueLabel[`installios_${step}_revoked`] = `Доступ отозван при ${label}`;
  issueLabel[`installios_${step}_rate_limit`] = `Лимит запросов при ${label}`;
}
export const eventLabel: Record<string, string> = {
  ...issueLabel, created: 'Заказ создан', paid: 'Оплата подтверждена', completed: 'Заказ выполнен',
  failed: 'Заказ завершился ошибкой', expired: 'Срок оплаты истёк', cancelled: 'Заказ отменён', refunded: 'Платёж возвращён',
  delivery_created: 'Выдача началась', download_confirmed: 'Скачивание подтверждено', credentials_issued: 'Данные активации выданы',
  code_wait_started: 'Запрошен код активации', code_received: 'Код получен', code_skipped: 'Шаг с кодом пропущен',
  fazer_submitting: 'Отправляем заказ поставщику', fazer_processing: 'Поставщик обрабатывает заказ',
  fazer_completed: 'Поставщик подтвердил выдачу', wata_Creating: 'Создаётся счёт', wata_Uncertain: 'Счёт требует сверки',
  wata_Pending: 'Счёт выставлен', wata_Review: 'Оплата на проверке', wata_Paid: 'Оплачено, ожидается зачисление',
  wata_Success: 'Stars зачислены', wata_Fail: 'WATA завершила заказ с ошибкой', wata_Refunded: 'Платёж возвращён',
};
export const methodLabel: Record<string, string> = { SBP: 'СБП', CISPAY_SBP: 'СБП · CisPay', XTR: 'Telegram Stars',
  WATA: 'WATA', CARD: 'Карта', CRYPTO: 'Криптовалюта', PROMO: 'Промокод' };
export const rub = (kopecks: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB',
  maximumFractionDigits: kopecks % 100 ? 2 : 0, minimumFractionDigits: kopecks % 100 ? 2 : 0 }).format(kopecks / 100);
export const date = (value: string) => new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
export const time = (value: number) => new Intl.DateTimeFormat('ru-RU', { timeStyle: 'medium' }).format(value);
