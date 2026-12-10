import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { CSV_COLUMNS, FINAL_IMPORT_STATUSES, ROW_ERROR_CODES } from '@catalog/shared/constants.js';
import { api, queryString } from './api.js';
import {
  CursorList,
  Download,
  ErrorMessage,
  Filters,
  OffsetList,
  formatTime,
  select,
  useQuery,
  QueryState,
} from './ui.jsx';

const statuses = {
  QUEUED: 'În așteptare',
  VALIDATING: 'Validare',
  APPLYING: 'Aplicare',
  COMPLETED: 'Finalizat',
  FAILED: 'Eșuat',
  CANCELLED: 'Anulat',
};

export function Upload() {
  const [selection, setSelection] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const navigate = useNavigate();

  async function submit(event) {
    event.preventDefault();
    if (!selection || busy) return;
    setError(null);
    setBusy(true);
    try {
      const body = new FormData();
      body.set('file', selection.file);
      const result = await api('/imports', {
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': selection.key },
      });
      navigate('/imports/' + result.id, { state: { duplicate: result.duplicate } });
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Importă note</h1>
      <Download path="/imports/template" name="sablon-import-note.csv">
        Descarcă șablonul CSV
      </Download>
      <form className="panel" onSubmit={submit}>
        <label>
          Fișier CSV
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            required
            onChange={(e) => {
              const file = e.target.files[0];
              setSelection(file ? { file, key: crypto.randomUUID() } : null);
              setError(null);
            }}
          />
        </label>
        <button disabled={!selection || busy}>
          {busy ? 'Se încarcă fișierul…' : 'Încarcă fișierul'}
        </button>
        <ErrorMessage error={error} />
      </form>
    </>
  );
}

export function ImportHistory({ admin }) {
  const [filters, setFilters] = useState({});
  const [page, setPage] = useState(1);
  const fields = [
    select('status', 'Stare', Object.entries(statuses), 'Toate stările'),
    { name: 'from', label: 'De la', type: 'date' },
    { name: 'to', label: 'Până la', type: 'date' },
    ...(admin ? [{ name: 'uploaderId', label: 'ID utilizator', type: 'number', min: 1 }] : []),
    select(
      'sort',
      'Sortare',
      [
        ['-createdAt', 'Cele mai recente'],
        ['createdAt', 'Cele mai vechi'],
        ['-invalidRows', 'Cele mai multe rânduri invalide'],
        ['invalidRows', 'Cele mai puține rânduri invalide'],
      ],
      null,
    ),
  ];
  const initial = { sort: '-createdAt' };
  const columns = [
    ['Fișier', (item) => <Link to={'/imports/' + item.id}>{item.originalFilename}</Link>],
    ['Stare', (item) => statuses[item.status]],
    ['Încărcat de', (item) => item.uploader.name],
    ['Data încărcării', (item) => formatTime(item.createdAt)],
    ['Rânduri invalide', 'invalidRows'],
  ];
  return (
    <>
      <h1>{admin ? 'Toate importurile' : 'Istoricul importurilor'}</h1>
      <Filters
        fields={fields}
        initial={initial}
        apply={(values) => {
          setFilters(values);
          setPage(1);
        }}
      />
      <OffsetList
        path={'/imports' + queryString(filters)}
        page={page}
        setPage={setPage}
        columns={columns}
      />
    </>
  );
}

const terminal = new Set(FINAL_IMPORT_STATUSES);
const errorFields = [
  select(
    'code',
    'Codul erorii',
    ROW_ERROR_CODES.map((value) => [value, value]),
    'Toate codurile',
  ),
  select(
    'column',
    'Coloană',
    CSV_COLUMNS.map((value) => [value, value]),
    'Toate coloanele',
  ),
];
const columns = [
  ['Rând', 'rowNumber'],
  ['Coloană', (item) => item.column ?? 'Rând întreg'],
  ['Cod', 'code'],
  ['Mesaj', 'message'],
  ['Valoare', 'rawValue'],
  ['Fază', 'phase'],
];

export function ImportDetail() {
  const { id } = useParams();
  return <ImportJob key={id} id={id} />;
}

function ImportJob({ id }) {
  const path = '/imports/' + id;
  const request = useQuery(path);
  return (
    <>
      <Link to="/imports">Înapoi la istoric</Link>
      <QueryState request={request}>
        {(initial) => <JobStatus initial={initial} path={path} />}
      </QueryState>
    </>
  );
}

function JobStatus({ initial, path }) {
  const [job, setJob] = useState(initial);
  const [pollError, setPollError] = useState(null);
  const [revision, setRevision] = useState(0);
  const [action, setAction] = useState(null);
  const [filters, setFilters] = useState({});
  const { state } = useLocation();
  const finished = terminal.has(job.status);

  useEffect(() => {
    if (finished || action) return;
    const controller = new AbortController();
    let timer;
    function schedule() {
      timer = setTimeout(poll, document.hidden ? 10000 : 2000);
    }
    async function poll() {
      try {
        const next = await api(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setPollError(null);
        setJob(next);
        if (!terminal.has(next.status)) schedule();
      } catch (error) {
        if (controller.signal.aborted) return;
        setPollError(error);
        if (error.status !== 404 && error.status !== 401) schedule();
      }
    }
    schedule();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, finished, action, revision]);

  async function transition(nextAction) {
    setPollError(null);
    setAction(nextAction);
    try {
      setJob(await api(path + '/' + nextAction, { method: 'POST' }));
    } catch (error) {
      setPollError(error);
    } finally {
      setAction(null);
    }
  }

  const progress = job.progress;
  return (
    <>
      <h1>{job.originalFilename}</h1>
      {state?.duplicate && <p>Acest fișier a mai fost încărcat. Se afișează importul existent.</p>}
      <section className="panel" aria-label="Stare import">
        <p role="status">
          Stare: <strong>{statuses[job.status]}</strong>
        </p>
        {progress && (
          <label>
            {statuses[progress.phase]} · {progress.done} / {progress.total}
            <progress value={progress.done} max={Math.max(progress.total, 1)} />
          </label>
        )}
        <p>
          Rânduri totale: {job.totalRows} · Note aplicate: {job.appliedRows} · Rânduri invalide:{' '}
          {job.invalidRows} · Deja prezente: {job.skippedRows}
        </p>
        {job.status === 'FAILED' && <p role="alert">{job.failureMessage ?? job.failureCode}</p>}
        <ErrorMessage error={pollError} />
        {pollError && !finished && (
          <button onClick={() => setRevision((n) => n + 1)}>Reverifică starea</button>
        )}
        {job.canCancel && (
          <button disabled={Boolean(action)} onClick={() => transition('cancel')}>
            Anulează importul
          </button>
        )}
        {job.canRetry && (
          <button disabled={Boolean(action)} onClick={() => transition('retry')}>
            Reîncearcă
          </button>
        )}
      </section>
      <h2>Erori pe rând</h2>
      <Filters fields={errorFields} initial={{}} apply={setFilters} />
      <CursorList
        key={job.runNumber + ':' + job.errorCount + ':' + queryString(filters)}
        path={path + '/errors'}
        filters={filters}
        columns={columns}
        exportName="erori-import.csv"
      />
    </>
  );
}
