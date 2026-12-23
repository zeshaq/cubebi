import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { RETURN_KEY, toRestore } from './components/returnRoute.js';

try {
  const raw = sessionStorage.getItem(RETURN_KEY);
  if (raw) {
    sessionStorage.removeItem(RETURN_KEY);
    const route = toRestore(location.hash, JSON.parse(raw), Date.now());
    if (route) history.replaceState(history.state, '', route);
  }
} catch { /* Continue at the current route when storage is unavailable or malformed. */ }

createRoot(document.getElementById('root')).render(<App />);
