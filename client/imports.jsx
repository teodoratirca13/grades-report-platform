import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { CSV_COLUMNS, FINAL_IMPORT_STATUSES, ROW_ERROR_CODES } from '@catalog/shared/constants.js';
import { api, queryString } from './api.js';
import { Icon } from './icons.jsx';
import {
  Badge,
  CursorList,
  Download,
  ErrorMessage,
  PageHead,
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

const count = new Intl.NumberFormat('ro-RO');

function fileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1).replace('.', ',') + ' KB';
  return (bytes / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
}

export function Upload() {
  const [selection, setSelection] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [dragging, setDragging] = useState(false);
  const input = useRef(null);
  const navigate = useNavigate();

  function choose(file) {
    setSelection(file ? { file, key: crypto.randomUUID() } : null);
    setError(null);
  }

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
      <PageHead
        eyebrow="Pasul 1 · Încărcare"
        title="Importă note"
        lede="Adaugă un fișier CSV cu notele unei sesiuni. Validarea și aplicarea rulează în fundal, iar progresul se vede în timp real."
      >
        <Download path="/imports/template" name="sablon-import-note.csv">
          Descarcă șablonul CSV
        </Download>
      </PageHead>
      <div className="upload-layout">
        <form className="panel upload-form" onSubmit={submit}>
          <label
            className={'dropzone' + (dragging ? ' dragging' : '') + (selection ? ' has-file' : '')}
            onDragOver={(event) => {
              event.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const file = event.dataTransfer.files[0];
              if (busy || !file) return;
              const transfer = new DataTransfer();
              transfer.items.add(file);
              input.current.files = transfer.files;
              choose(file);
            }}
          >
            <span className="visually-hidden">Fișier CSV</span>
            <span className="drop-icon" aria-hidden="true">
              <Icon name={selection ? 'file' : 'upload'} size={30} />
            </span>
            <span className="drop-title" aria-hidden="true">
              {dragging
                ? 'Lasă fișierul aici'
                : selection
                  ? 'Fișier pregătit'
                  : 'Trage fișierul CSV aici'}
            </span>
            <span className="drop-hint" aria-hidden="true">
              sau <u>alege-l din calculator</u> · maximum 50 MB
            </span>
            {selection && (
              <span className="file-pill">
                <Icon name="file" size={16} />
                {selection.file.name} · {fileSize(selection.file.size)}
              </span>
            )}
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              required
              onChange={(e) => choose(e.target.files[0])}
            />
          </label>
          <button disabled={!selection || busy}>
            <Icon name="upload" size={18} />
            {busy ? 'Se încarcă fișierul…' : 'Încarcă fișierul'}
          </button>
          <ErrorMessage error={error} />
        </form>
        <aside className="panel how">
          <h2>Cum funcționează</h2>
          <ol>
            <li>
              <strong>Validare</strong>
              Fiecare rând e verificat: student, disciplină, sesiune, notă între 1 și 10, dată
              validă.
            </li>
            <li>
              <strong>Prag de 5%</strong>
              Dacă peste 5% din rânduri sunt invalide, importul se oprește fără să schimbe nimic.
            </li>
            <li>
              <strong>Aplicare pe loturi</strong>
              Notele se scriu în loturi de câte 1.000, iar un import întrerupt se reia de unde a
              rămas.
            </li>
          </ol>
          <pre className="csv-sample" title="Model de rânduri pentru import">
            <b>{CSV_COLUMNS.join(',')}</b>
            {'\nIE17600,ECM-2,2025-2026-IARNA,8,2026-01-31'}
          </pre>
        </aside>
      </div>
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
    ['Stare', (item) => <Badge status={item.status}>{statuses[item.status]}</Badge>],
    ['Încărcat de', (item) => item.uploader.name],
    ['Data încărcării', (item) => formatTime(item.createdAt)],
    [
      'Rânduri invalide',
      (item) =>
        item.invalidRows > 0 ? (
          <span className="chip">{count.format(item.invalidRows)}</span>
        ) : (
          <span className="chip neutral">0</span>
        ),
    ],
  ];
  return (
    <>
      {admin ? (
        <h2>Toate importurile</h2>
      ) : (
        <PageHead
          eyebrow="Arhivă"
          title="Istoricul importurilor"
          lede="Toate fișierele încărcate, cu starea lor și rândurile respinse."
        />
      )}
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
  ['Cod', (item) => <span className="chip">{item.code}</span>],
  ['Mesaj', 'message'],
  ['Valoare', (item) => <code>{item.rawValue}</code>],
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
      <Link className="back" to="/imports">
        <Icon name="arrowLeft" size={16} />
        Înapoi la istoric
      </Link>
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
  const order = ['QUEUED', 'VALIDATING', 'APPLYING'];
  const reached = finished ? order.length : order.indexOf(job.status);
  const steps = [
    ['QUEUED', 'În așteptare'],
    ['VALIDATING', 'Validare'],
    ['APPLYING', 'Aplicare'],
    [job.status, finished ? statuses[job.status] : 'Finalizare'],
  ];
  const stats = [
    ['Rânduri totale', job.totalRows, 'gold'],
    ['Note aplicate', job.appliedRows, 'good'],
    ['Rânduri invalide', job.invalidRows, job.invalidRows > 0 ? 'bad' : ''],
    ['Deja prezente', job.skippedRows, ''],
  ];
  return (
    <>
      <PageHead eyebrow={'Import #' + job.id} title={job.originalFilename}>
        <Badge status={job.status}>{statuses[job.status]}</Badge>
      </PageHead>
      {state?.duplicate && (
        <p className="duplicate-note">
          <Icon name="copy" size={18} />
          Acest fișier a mai fost încărcat. Se afișează importul existent.
        </p>
      )}
      <section className="panel job-hero" aria-label="Stare import">
        <p role="status">
          Stare: <strong>{statuses[job.status]}</strong>
        </p>
        <ol className="stepper" aria-hidden="true">
          {steps.map(([key, label], index) => (
            <li
              key={index}
              className={
                index === 3 && finished
                  ? job.status === 'COMPLETED'
                    ? 'done'
                    : 'failed'
                  : index < reached || (finished && index < 3)
                    ? 'done'
                    : index === reached
                      ? 'current'
                      : undefined
              }
              data-key={key}
            >
              {label}
            </li>
          ))}
        </ol>
        {progress && (
          <label className="progress-block">
            <span>
              {statuses[progress.phase]} · {count.format(progress.done)} /{' '}
              {count.format(progress.total)}
              {progress.total > 0 &&
                ' · ' + Math.floor((progress.done / progress.total) * 100) + '%'}
            </span>
            <progress value={progress.done} max={Math.max(progress.total, 1)} />
          </label>
        )}
        <div className="stats">
          {stats.map(([label, value, tone]) => (
            <p key={label} className={'stat ' + tone}>
              <span className="stat-label">
                {label}
                <span className="visually-hidden">:</span>
              </span>{' '}
              <span className="stat-value">{count.format(value ?? 0)}</span>
            </p>
          ))}
        </div>
        {job.status === 'FAILED' && <p role="alert">{job.failureMessage ?? job.failureCode}</p>}
        <ErrorMessage error={pollError} />
        {pollError && !finished && (
          <button onClick={() => setRevision((n) => n + 1)}>Reverifică starea</button>
        )}
        {job.canCancel && (
          <button
            className="danger"
            disabled={Boolean(action)}
            onClick={() => transition('cancel')}
          >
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
