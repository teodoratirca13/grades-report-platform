export const sessionExpired = 'catalog:session-expired';

const messages = {
  INVALID_CREDENTIALS: 'Adresa de e-mail sau parola este incorectă.',
  UNAUTHENTICATED: 'Sesiunea a expirat. Autentifică-te din nou.',
  FORBIDDEN: 'Nu ai permisiunea pentru această operație.',
  NOT_FOUND: 'Resursa nu există sau nu îți este accesibilă.',
  INVALID_CSV_HEADER: 'Antetul CSV este invalid. Folosește șablonul de import.',
  EMPTY_FILE: 'Fișierul nu conține rânduri de date.',
  MALFORMED_CSV: 'Fișierul CSV nu poate fi citit.',
  FILE_TOO_LARGE: 'Fișierul depășește limita permisă.',
  UNSUPPORTED_FILE_TYPE: 'Alege un fișier CSV.',
  MISSING_IDEMPOTENCY_KEY: 'Cheia de import lipsește. Selectează din nou fișierul.',
  IDEMPOTENCY_KEY_REUSED: 'Cheia aparține altui fișier. Selectează din nou fișierul.',
  INVALID_TRANSITION: 'Starea importului s-a schimbat. Verifică din nou detaliile.',
  NOT_RETRYABLE: 'Acest import nu poate fi reluat.',
  EMAIL_TAKEN: 'Adresa de e-mail este deja folosită.',
  MATRICOL_TAKEN: 'Numărul matricol este deja folosit.',
  DISCIPLINE_CODE_TAKEN: 'Codul disciplinei este deja folosit.',
  SESSION_CODE_TAKEN: 'Sesiunea există deja.',
  CANNOT_MODIFY_SELF: 'Nu îți poți schimba propriul rol sau dezactiva contul.',
  USER_HAS_DISCIPLINES: 'Contul are discipline alocate.',
  SESSION_HAS_GRADES: 'Sesiunea are deja note înregistrate.',
  RATE_LIMITED: 'Prea multe încercări. Încearcă din nou peste un minut.',
  VALIDATION_ERROR: 'Verifică valorile introduse.',
};

export function queryString(filters) {
  const params = new URLSearchParams(
    Object.entries(filters).filter(
      ([, value]) => value !== null && value !== undefined && value !== '',
    ),
  );
  const search = params.toString();
  return search ? '?' + search : '';
}

export async function api(path, { method = 'GET', body, headers = {}, signal, csv } = {}) {
  const isJson = body !== undefined && !(body instanceof FormData);
  let response;
  try {
    response = await fetch('/api' + path, {
      method,
      signal,
      credentials: 'same-origin',
      headers: isJson ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: isJson ? JSON.stringify(body) : body,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Nu se poate stabili conexiunea cu serverul. Încearcă din nou.', {
      cause: error,
    });
  }
  if (!response.ok) {
    const { error } = (await response.json().catch(() => null)) ?? {};
    if (response.status === 401 && path !== '/auth/login') {
      window.dispatchEvent(new Event(sessionExpired));
    }
    const failure = new Error(
      messages[error?.code] ?? 'Cererea nu a putut fi finalizată. Încearcă din nou.',
    );
    failure.code = error?.code;
    failure.status = response.status;
    failure.details = error?.code === 'VALIDATION_ERROR' ? error.details : [];
    throw failure;
  }
  if (csv) {
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download =
      response.headers.get('Content-Disposition')?.match(/filename="?([^";]+)/i)?.[1] ?? csv;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  if (response.status !== 204) return response.json();
}

export async function allPages(path, filters, signal) {
  const items = [];
  let page = 1;
  let result;
  do {
    result = await api(path + queryString({ ...filters, page, pageSize: 100 }), { signal });
    items.push(...result.items);
    page += 1;
  } while (result.items.length && items.length < result.total);
  return items;
}
