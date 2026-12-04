import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App.js';
import './styles.css';

const token = new URLSearchParams(location.hash.slice(1)).get('login');
if (token !== null) history.replaceState(null, '', location.pathname + location.search);

const root = document.getElementById('root');
if (!root) throw new Error('Admin root missing');
const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(root).render(<QueryClientProvider client={query}>
  <BrowserRouter basename="/admin" future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><App loginToken={token} /></BrowserRouter>
</QueryClientProvider>);
