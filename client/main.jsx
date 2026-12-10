import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BrowserRouter,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { api, sessionExpired } from './api.js';
import { ErrorMessage } from './ui.jsx';
import { ImportDetail, ImportHistory, Upload } from './imports.jsx';
import { Administration } from './admin.jsx';
import './style.css';

const Reports = lazy(() => import('./reports.jsx').then((module) => ({ default: module.Reports })));
const Catalog = lazy(() => import('./reports.jsx').then((module) => ({ default: module.Catalog })));

function Login({ onLogin }) {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const { user } = await api('/auth/login', {
        method: 'POST',
        body: { email: form.get('email').trim(), password: form.get('password') },
      });
      onLogin(user);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <h1>Catalog de note</h1>
      <h2>Autentificare</h2>
      <form onSubmit={submit}>
        <label>
          Adresă de e-mail
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <div className="password-field">
          <label htmlFor="login-password">Parolă</label>
          <div className="password-control">
            <input
              id="login-password"
              name="password"
              type={passwordVisible ? 'text' : 'password'}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="password-toggle"
              aria-controls="login-password"
              aria-label={passwordVisible ? 'Ascunde parola' : 'Afișează parola'}
              onClick={() => setPasswordVisible((visible) => !visible)}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" />
                <circle cx="12" cy="12" r="2.5" />
                {passwordVisible && <path d="m3 3 18 18" />}
              </svg>
            </button>
          </div>
        </div>
        <button disabled={busy}>{busy ? 'Se conectează…' : 'Conectează-te'}</button>
        <ErrorMessage error={error} />
      </form>
    </main>
  );
}

function Shell({ user, onLogout }) {
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const admin = user.role === 'ADMIN';
  return (
    <>
      <a className="skip" href="#content">
        Deschide conținutul
      </a>
      <header>
        <div className="identity">
          <strong>Catalog de note</strong>
          <span>
            {user.name} · {admin ? 'Administrator' : 'Profesor'}
          </span>
        </div>
        <nav aria-label="Navigare principală">
          <NavLink to="/imports/new">Importă note</NavLink>
          <NavLink to="/imports" end>
            Istoric
          </NavLink>
          <NavLink to="/reports">Rapoarte</NavLink>
          <NavLink to="/catalog">Catalog</NavLink>
          {admin && <NavLink to="/admin">Administrare</NavLink>}
        </nav>
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await api('/auth/logout', { method: 'POST' });
              onLogout();
            } catch (failure) {
              if (failure.status !== 401) setError(failure);
            } finally {
              setBusy(false);
            }
          }}
        >
          Deconectează-te
        </button>
      </header>
      <main id="content">
        <ErrorMessage error={error} />
        <Suspense fallback={<p role="status">Se încarcă pagina…</p>}>
          <Outlet />
        </Suspense>
      </main>
    </>
  );
}

function App() {
  const [session, setSession] = useState({ loading: true });
  const [attempt, setAttempt] = useState(0);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const controller = new AbortController();
    const reset = () => setSession({});
    window.addEventListener(sessionExpired, reset);
    api('/auth/me', { signal: controller.signal }).then(
      ({ user }) => {
        if (!controller.signal.aborted) setSession({ user });
      },
      (error) => {
        if (!controller.signal.aborted) setSession(error.status === 401 ? {} : { error });
      },
    );
    return () => {
      controller.abort();
      window.removeEventListener(sessionExpired, reset);
    };
  }, [attempt]);

  if (session.loading)
    return (
      <main>
        <p role="status">Se verifică sesiunea…</p>
      </main>
    );
  if (session.error)
    return (
      <main>
        <ErrorMessage error={session.error} />
        <button
          onClick={() => {
            setSession({ loading: true });
            setAttempt((n) => n + 1);
          }}
        >
          Încearcă din nou
        </button>
      </main>
    );

  const { user } = session;
  const admin = user?.role === 'ADMIN';
  return (
    <Routes>
      <Route
        path="/login"
        element={
          user ? (
            <Navigate to="/imports/new" replace />
          ) : (
            <Login
              onLogin={(nextUser) => {
                setSession({ user: nextUser });
                navigate(location.state?.from ?? '/imports/new', { replace: true });
              }}
            />
          )
        }
      />
      {user ? (
        <Route
          element={
            <Shell
              user={user}
              onLogout={() => {
                setSession({});
                navigate('/login', { replace: true });
              }}
            />
          }
        >
          <Route index element={<Navigate to="/imports/new" replace />} />
          <Route path="/imports/new" element={<Upload />} />
          <Route path="/imports" element={<ImportHistory admin={admin} />} />
          <Route path="/imports/:id" element={<ImportDetail />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/catalog" element={<Catalog />} />
          <Route
            path="/admin/*"
            element={admin ? <Administration /> : <p role="alert">Nu ai acces la administrare.</p>}
          />
          <Route path="*" element={<h1>Pagina nu există</h1>} />
        </Route>
      ) : (
        <Route
          path="*"
          element={
            <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />
          }
        />
      )}
    </Routes>
  );
}

createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
