import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api';
import { ME, SELLER, renderWithProviders } from '../../test/render';
import { LegalPage } from './LegalPage';

function renderDoc(doc: string, me = ME) {
  vi.spyOn(api, 'me').mockResolvedValue(me);
  return renderWithProviders(<LegalPage />, { route: `/legal/${doc}`, path: '/legal/:doc' });
}

describe('LegalPage', () => {
  it('shows the terms with the seller contacts', async () => {
    renderDoc('terms');

    expect(await screen.findByRole('heading', { level: 1, name: 'Пользовательское соглашение' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Возврат денег/ })).toBeInTheDocument();
    const details = await screen.findByRole('region', { name: 'Контакты' });
    expect(details).toHaveTextContent(SELLER.name);
    expect(screen.getAllByRole('link', { name: SELLER.email })[0]).toHaveAttribute('href', `mailto:${SELLER.email}`);
    expect(screen.getByRole('link', { name: /Политика конфиденциальности/ })).toHaveAttribute('href', '/legal/privacy');
  });

  it('shows the privacy policy: what is stored and who receives it', async () => {
    renderDoc('privacy');

    expect(await screen.findByRole('heading', { level: 1, name: 'Политика конфиденциальности' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveTextContent(/идентификатор Telegram/);
    expect(screen.getByRole('main')).toHaveTextContent(/Platega/);
    expect(screen.getByRole('main')).toHaveTextContent(/Install-IOS/);
    expect(screen.getByRole('main')).toHaveTextContent(/не хранит/);
    expect(screen.getByRole('link', { name: /Пользовательское соглашение/ })).toHaveAttribute('href', '/legal/terms');
  });

  it.each(['terms', 'privacy'])('shows the entrepreneur and bank details in %s', async (doc) => {
    renderDoc(doc);

    await screen.findByRole('region', { name: 'Контакты' });
    const details = within(screen.getByRole('region', { name: 'Реквизиты ИП' }));
    expect(details.getAllByRole('definition').map((field) => field.textContent)).toEqual([
      'ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ МУСАЕВА ПАТИМАТ МАГОМЕДОВНА',
      '367032, РОССИЯ, РЕСП ДАГЕСТАН, Г МАХАЧКАЛА, УЛ МАГОМЕТА ГАДЖИЕВА, Д 160, КВ 22',
      '056012574193',
      '326050000130292',
      '40802810600010033347',
      'АО «ТБанк»',
      '7710140679',
      '044525974',
      '30101810145250000974',
      '127287, г. Москва, ул. Хуторская 2-я, д. 38А, стр. 26',
    ]);
  });

  it.each(['terms', 'privacy'])('does not mention a channel subscription in %s', async (doc) => {
    renderDoc(doc);

    await screen.findByRole('region', { name: 'Контакты' });
    expect(screen.getByRole('main')).not.toHaveTextContent(/подписк|подписан|на канал/i);
  });

  it('keeps the entrepreneur details visible when the contacts are not configured', async () => {
    renderDoc('terms', { ...ME, seller: null });

    expect(await screen.findByText('Контакты пока не указаны')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Реквизиты ИП' })).toHaveTextContent('056012574193');
  });

  it('sends unknown documents to the catalog', () => {
    renderDoc('cookies');

    expect(screen.getByTestId('navigated')).toBeInTheDocument();
  });
});
