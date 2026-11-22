import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';


function Login() {
  const [message, setMessage] = useState('');

  function handleSubmit(event) {
    event.preventDefault();
    setMessage('Acesta este un formular de probă.');
  }

  return (
    <main>
      <h1>Catalog de note</h1>
      <h2>Autentificare</h2>

      <form onSubmit={handleSubmit}>
        <p>
          <label htmlFor="email">Adresă de e-mail</label>
          <br />
          <input id="email" type="email" autoComplete="username" required />
        </p>
        <p>
          <label htmlFor="password">Parolă</label>
          <br />
          <input id="password" type="password" autoComplete="current-password" required />
        </p>
        <button type="submit">Conectează-te</button>
        <p role="status">{message}</p>
      </form>
    </main>
  );
}

//createRoot(document.getElementById('root')).render(<Login />);
createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<Login />} />
    </Routes>
  </BrowserRouter>,
);
