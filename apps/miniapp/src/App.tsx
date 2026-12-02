import { lazy, Suspense, useEffect, useRef } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ErrorState, FullScreenLoader } from './components/ui/StateViews';
import { errorMessage } from './lib/api';
import { useMe } from './lib/queries';
import { getStartParam } from './lib/telegram';

const AppPage = lazy(() => import('./pages/app/AppPage').then(({ AppPage }) => ({ default: AppPage })));
const CartPage = lazy(() => import('./pages/cart/CartPage').then(({ CartPage }) => ({ default: CartPage })));
const CatalogPage = lazy(() => import('./pages/catalog/CatalogPage').then(({ CatalogPage }) => ({ default: CatalogPage })));
const DigitalPage = lazy(() => import('./pages/digital/DigitalPage').then(({ DigitalPage }) => ({ default: DigitalPage })));
const DownloadsPage = lazy(() => import('./pages/downloads/DownloadsPage').then(({ DownloadsPage }) => ({ default: DownloadsPage })));
const GuidePage = lazy(() => import('./pages/guide/GuidePage').then(({ GuidePage }) => ({ default: GuidePage })));
const LegalPage = lazy(() => import('./pages/legal/LegalPage').then(({ LegalPage }) => ({ default: LegalPage })));
const OrderPage = lazy(() => import('./pages/order/OrderPage').then(({ OrderPage }) => ({ default: OrderPage })));
const ProfilePage = lazy(() => import('./pages/profile/ProfilePage').then(({ ProfilePage }) => ({ default: ProfilePage })));
const SubscriptionGate = lazy(() => import('./pages/gate/SubscriptionGate').then(({ SubscriptionGate }) => ({ default: SubscriptionGate })));

/** Opens `/orders/:id` when the Mini App was launched with ?startapp=<orderId>. */
function StartParamRedirect() {
  const navigate = useNavigate();
  const location = useLocation();
  const isHandled = useRef(false);

  useEffect(() => {
    if (isHandled.current) return;
    isHandled.current = true;
    const startParam = getStartParam();
    if (startParam && /^\d+$/.test(startParam) && location.pathname === '/') {
      navigate(`/orders/${startParam}`);
    }
  }, [navigate, location.pathname]);

  return null;
}

export function AppRoutes() {
  return (
    <>
      <StartParamRedirect />
      <Suspense fallback={<FullScreenLoader />}>
        <Routes>
          <Route path="/" element={<CatalogPage />} />
          <Route path="/digital" element={<DigitalPage />} />
          <Route path="/apps/:appId" element={<AppPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/orders" element={<DownloadsPage />} />
          <Route path="/orders/:orderId" element={<OrderPage />} />
          <Route path="/guide" element={<GuidePage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/legal/:doc" element={<LegalPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}

export function App() {
  const me = useMe();

  if (me.isPending) return <FullScreenLoader />;
  if (me.isError) {
    return (
      <main className="mx-auto flex min-h-[100dvh] max-w-xl flex-col justify-center px-margin">
        <ErrorState message={errorMessage(me.error)} onRetry={() => void me.refetch()} />
      </main>
    );
  }
  if (!me.data.isSubscribed) {
    // The documents stay readable before subscribing: they describe what the shop does with the data.
    return (
      <Suspense fallback={<FullScreenLoader />}>
        <Routes>
          <Route path="/legal/:doc" element={<LegalPage />} />
          <Route path="*" element={<SubscriptionGate me={me.data} />} />
        </Routes>
      </Suspense>
    );
  }
  return <AppRoutes />;
}
