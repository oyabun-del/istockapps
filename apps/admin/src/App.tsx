import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { AdminApiError, api } from './api.js';
import { OrdersPage } from './OrdersPage.js';
import { PricingPage } from './PricingPage.js';

export function App({ loginToken = null }: { loginToken?: string | null }) {
  const pendingToken = useRef(loginToken);
  const session = useQuery({
    queryKey: ['session'], retry: false, refetchInterval: 60_000,
    queryFn: async () => {
      try {
        return await api<{ adminId: number }>('/session');
      } catch (error) {
        if (!(error instanceof AdminApiError) || error.status !== 401) throw error;
        if (!pendingToken.current) return null;
        const token = pendingToken.current;
        pendingToken.current = null;
        await api('/session', { token });
        return api<{ adminId: number }>('/session');
      }
    },
  });
  const logout = useMutation({
    mutationFn: () => api('/logout', {}),
    onSuccess: () => { window.location.replace('/admin/'); },
  });

  if (!session.data) {
    const active = session.isPending;
    return <main className="sign-in">
      <Brand />
      <h1>{active ? 'Открываем админку' : 'Вход в админку'}</h1>
      {active ? <p role="status">Проверяем сессию…</p> : <p>Отправьте <code>/admin</code> боту iStockApps в личном чате и откройте ссылку из ответа.</p>}
      {session.error && <p className="notice" role="alert">{session.error.message}</p>}
    </main>;
  }

  return <div className="shell">
    <aside className="sidebar">
      <Brand />
      <nav aria-label="Разделы">
        <NavLink to="/orders">Заказы</NavLink>
        <NavLink to="/pricing">Цены</NavLink>
      </nav>
      <div className="session-controls">
        <span className="muted">Telegram ID <span className="numeric">{session.data.adminId}</span></span>
        <button type="button" className="quiet" disabled={logout.isPending} onClick={() => logout.mutate()}>Выйти</button>
        {logout.error && <span role="alert">{logout.error.message}</span>}
      </div>
    </aside>
    <main className="workspace">
      <Routes>
        <Route path="/" element={<Navigate to="/orders" replace />} />
        <Route path="/orders" element={<OrdersPage />} />
        <Route path="/orders/:source/:id" element={<OrdersPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="*" element={<Navigate to="/orders" replace />} />
      </Routes>
    </main>
  </div>;
}

function Brand() {
  return <div className="brand"><span aria-hidden="true">i</span><strong>iStockApps</strong></div>;
}
