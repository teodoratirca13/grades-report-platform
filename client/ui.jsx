import { useEffect, useId, useRef, useState } from 'react';
import { api, queryString } from './api.js';
import { Icon } from './icons.jsx';

export function PageHead({ eyebrow, title, lede, children }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {children && <div className="head-actions">{children}</div>}
    </div>
  );
}

export function Badge({ status, children }) {
  return (
    <span className="badge" data-status={status}>
      {children}
    </span>
  );
}

export function useQuery(path, load = api) {
  const [result, setResult] = useState({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    load(path, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setResult({ path, revision, data });
      },
      (error) => {
        if (!controller.signal.aborted) setResult({ path, revision, error });
      },
    );
    return () => controller.abort();
  }, [path, revision, load]);
  const current = result.path === path && result.revision === revision ? result : {};
  return {
    ...current,
    loading: Boolean(path && !current.data && !current.error),
    reload: () => setRevision((n) => n + 1),
  };
}

export function ErrorMessage({ error }) {
  if (!error) return null;
  return (
    <div role="alert" className="error">
      {error.message}
      {Array.isArray(error.details) && error.details.length > 0 && (
        <ul>
          {error.details.map((item, index) => (
            <li key={index}>
              {item.field && item.field + ' · '}
              {item.message ?? item.code}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function QueryState({ request, children }) {
  return (
    <>
      {request.loading && (
        <p role="status" className="loading">
          Se încarcă…
        </p>
      )}
      <ErrorMessage error={request.error} />
      {request.error && (
        <button className="ghost" onClick={request.reload}>
          Încearcă din nou
        </button>
      )}
      {request.data && children(request.data)}
    </>
  );
}

export function Fields({ fields, values, onChange }) {
  const id = useId();
  return fields.map(({ name, label, options, type = 'text', ...constraints }) => (
    <label key={name}>
      <span id={id + name}>{label}</span>
      {options ? (
        <select
          {...constraints}
          aria-labelledby={id + name}
          value={values[name] ?? ''}
          onChange={(e) => onChange(name, e.target.value)}
        >
          {options.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      ) : (
        <input
          {...constraints}
          aria-labelledby={id + name}
          type={type}
          value={values[name] ?? ''}
          onChange={(e) => onChange(name, e.target.value)}
        />
      )}
    </label>
  ));
}

export function Filters({ fields, initial, apply }) {
  const [values, setValues] = useState(initial);
  return (
    <form
      className="filters"
      onSubmit={(e) => {
        e.preventDefault();
        apply(values);
      }}
    >
      <Fields
        fields={fields}
        values={values}
        onChange={(name, value) => setValues((v) => ({ ...v, [name]: value }))}
      />
      <button>
        <Icon name="filter" size={16} />
        Aplică filtrele
      </button>
    </form>
  );
}

export function Table({ columns, items, rowKey = (item) => item.id }) {
  return items.length === 0 ? (
    <p className="empty">Nu sunt rezultate.</p>
  ) : (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {columns.map(([label]) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={rowKey(item)}>
              {columns.map(([label, value]) => (
                <td key={label}>{typeof value === 'function' ? value(item) : item[value]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Download({ path, name, children = 'Exportă CSV' }) {
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button
        className="ghost"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await api(path, { csv: name });
          } catch (failure) {
            setError(failure);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Icon name="download" size={17} />
        {busy ? 'Se descarcă…' : children}
      </button>
      <ErrorMessage error={error} />
    </>
  );
}

export function OffsetList({ path, page, setPage, columns }) {
  const request = useQuery(path + (path.includes('?') ? '&' : '?') + 'page=' + page);
  return (
    <QueryState request={request}>
      {(result) => (
        <>
          <Table columns={columns} items={result.items} />
          <nav className="pager" aria-label="Paginare">
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>
              Pagina anterioară
            </button>
            <span>
              Pagina {page} · {result.total} rezultate
            </span>
            <button
              disabled={page * result.pageSize >= result.total}
              onClick={() => setPage(page + 1)}
            >
              Pagina următoare
            </button>
          </nav>
        </>
      )}
    </QueryState>
  );
}

export function CursorList({ path, filters, columns, exportName }) {
  const query = queryString(filters);
  const request = useQuery(path + query);
  const { data } = request;
  const [more, setMore] = useState(null);
  const active = useRef(null);
  useEffect(() => () => active.current?.abort(), []);
  const current = more?.origin === data ? more : null;
  const cursor = current ? current.cursor : data?.nextCursor;
  async function loadMore() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setMore({ ...current, origin: data, cursor, busy: true, error: null });
    try {
      const result = await api(path + queryString({ ...filters, cursor }), {
        signal: controller.signal,
      });
      if (!controller.signal.aborted)
        setMore({
          origin: data,
          items: [...(current?.items ?? []), ...result.items],
          cursor: result.nextCursor,
        });
    } catch (error) {
      if (!controller.signal.aborted) setMore({ ...current, origin: data, cursor, error });
    }
  }
  return (
    <QueryState request={request}>
      {(result) => (
        <>
          <Download path={path + '/export' + query} name={exportName} />
          <Table columns={columns} items={[...result.items, ...(current?.items ?? [])]} />
          <ErrorMessage error={current?.error} />
          {cursor && (
            <button className="ghost" disabled={current?.busy} onClick={loadMore}>
              Încarcă mai multe
            </button>
          )}
        </>
      )}
    </QueryState>
  );
}

export const select = (name, label, options, empty = 'Toate') => ({
  name,
  label,
  options: empty === null ? options : [['', empty], ...options],
});

export const formatTime = (time) =>
  time
    ? new Intl.DateTimeFormat('ro-RO', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Europe/Bucharest',
      }).format(new Date(time))
    : '—';
