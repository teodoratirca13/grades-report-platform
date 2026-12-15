import { useEffect, useId, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { allPages, api, queryString } from './api.js';
import {
  CursorList,
  Download,
  Fields,
  Filters,
  PageHead,
  QueryState,
  Table,
  select,
  useQuery,
} from './ui.jsx';

const year = select(
  'studyYear',
  'An de studiu',
  [1, 2, 3].map((n) => [n, 'Anul ' + n]),
);
const semester = select('semester', 'Semestru', [
  [1, 'Semestrul 1'],
  [2, 'Semestrul 2'],
]);
const number = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 2 });
const rate = new Intl.NumberFormat('ro-RO', { style: 'percent', maximumFractionDigits: 2 });
const labels = {
  disciplines: 'Situația pe discipline',
  distribution: 'Distribuția notelor',
  groups: 'Situația pe grupe',
};
const ink = { fail: '#c8432c', pass: '#2e8a74', top: '#b4872f' };
// Roșu sub 5 (respins), verde pentru promovat, alamă pentru excelent.
const toneOf = (value, distribution) =>
  value < 5 ? 'fail' : (distribution ? value === 10 : value >= 8.5) ? 'top' : 'pass';

function ChartTip({ active, payload, label, distribution }) {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  return (
    <div className="tip">
      <strong>{distribution ? 'Nota ' + label : label}</strong>
      <span>
        {distribution
          ? 'Număr note: ' + number.format(item.count)
          : 'Medie: ' +
            number.format(item.average) +
            ' · ' +
            number.format(item.gradeCount) +
            ' note'}
      </span>
    </div>
  );
}

function Summary({ items, distribution }) {
  const total = items.reduce((sum, item) => sum + (distribution ? item.count : item.gradeCount), 0);
  if (!total) return null;
  const passed = distribution
    ? items.filter((item) => item.value >= 5).reduce((sum, item) => sum + item.count, 0) / total
    : items.reduce((sum, item) => sum + item.passRate * item.gradeCount, 0) / total;
  const average = distribution
    ? items.reduce((sum, item) => sum + item.value * item.count, 0) / total
    : items.reduce((sum, item) => sum + item.average * item.gradeCount, 0) / total;
  const best = distribution
    ? items.reduce((top, item) => (item.count > top.count ? item : top)).value
    : number.format(Math.max(...items.map((item) => item.average)));
  const facts = [
    ['Medie ponderată', number.format(average)],
    ['Note analizate', number.format(total)],
    ['Rată de promovare', rate.format(passed)],
    [distribution ? 'Nota cea mai frecventă' : 'Cea mai bună medie', best],
  ];
  return (
    <dl className="summary">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const sessionChoices = (sessions) => sessions.map((item) => [item.id, item.code]);
const disciplineChoices = (items) => items.map((item) => [item.id, item.code + ' · ' + item.name]);

function DataOptions({ children }) {
  const request = useQuery('/sessions-and-disciplines', loadOptions);
  return (
    <QueryState request={request}>
      {(options) =>
        options.sessions.length ? children(options) : <p>Nu există sesiuni configurate.</p>
      }
    </QueryState>
  );
}

async function loadOptions(_path, { signal }) {
  const [sessions, disciplines] = await Promise.all([
    api('/sessions', { signal }).then((result) => result.items),
    allPages('/disciplines', {}, signal),
  ]);
  return {
    sessions: [...sessions].sort((a, b) => b.startDate.localeCompare(a.startDate) || b.id - a.id),
    disciplines,
  };
}

export function Reports() {
  const [type, setType] = useState('disciplines');
  return (
    <>
      <PageHead
        eyebrow="Analiză"
        title="Rapoarte"
        lede="Mediile, promovabilitatea și distribuția notelor, pe discipline și pe grupe."
      />
      <label className="report-picker">
        Tip raport
        <select value={type} onChange={(e) => setType(e.target.value)}>
          {Object.entries(labels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <DataOptions>{(options) => <Report key={type} {...options} type={type} />}</DataOptions>
    </>
  );
}

function Report({ sessions, disciplines, type }) {
  const byDiscipline = type === 'disciplines';
  const distribution = type === 'distribution';
  const initial = {
    sessionId: String(sessions[0].id),
    ...(byDiscipline ? {} : { disciplineId: '' }),
  };
  const [filters, setFilters] = useState(initial);
  const fields = [
    select('sessionId', 'Sesiune', sessionChoices(sessions), null),
    ...(byDiscipline
      ? [year, semester]
      : [
          {
            ...select(
              'disciplineId',
              'Disciplină',
              disciplineChoices(disciplines),
              'Alege disciplina',
            ),
            required: true,
          },
        ]),
  ];
  const path = '/reports/' + type;
  const query = queryString(filters);
  const request = useQuery(byDiscipline || filters.disciplineId ? path + query : null);
  const axis = byDiscipline ? 'discipline.code' : distribution ? 'value' : 'groupCode';
  const metric = distribution ? 'count' : 'average';
  const identity = byDiscipline
    ? ['Disciplină', (item) => item.discipline.code + ' · ' + item.discipline.name]
    : ['Grupă', 'groupCode'];
  const columns = distribution
    ? [
        ['Notă', 'value'],
        ['Număr note', 'count'],
      ]
    : [
        identity,
        ['Număr note', 'gradeCount'],
        ['Medie', (item) => number.format(item.average)],
        ...(byDiscipline
          ? [
              ['Minim', 'min'],
              ['Maxim', 'max'],
            ]
          : []),
        ['Promovare', (item) => rate.format(item.passRate)],
      ];
  return (
    <>
      <Filters fields={fields} initial={initial} apply={setFilters} />
      {!byDiscipline && !filters.disciplineId && (
        <p className="empty">Alege o disciplină și aplică filtrele.</p>
      )}
      <QueryState request={request}>
        {({ items }) => (
          <>
            {items.length > 0 && <Summary items={items} distribution={distribution} />}
            <Download path={path + '/export' + query} name="raport.csv" />
            {items.length > 0 && (
              <div className="chart" aria-label={labels[type]}>
                <ResponsiveContainer width="100%" height={340}>
                  <BarChart data={items} margin={{ top: 8, right: 16, bottom: 24 }}>
                    <CartesianGrid strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey={axis} tickLine={false} axisLine={{ stroke: '#cdbf9f' }} />
                    <YAxis
                      allowDecimals={!distribution}
                      domain={distribution ? [0, 'auto'] : [0, 10]}
                      ticks={distribution ? undefined : [0, 2, 4, 6, 8, 10]}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(180, 135, 47, 0.12)' }}
                      content={<ChartTip distribution={distribution} />}
                    />
                    <Bar
                      dataKey={metric}
                      name={distribution ? 'Număr note' : 'Medie'}
                      radius={[6, 6, 0, 0]}
                      maxBarSize={56}
                    >
                      {items.map((item, index) => (
                        <Cell
                          key={index}
                          fill={ink[toneOf(distribution ? item.value : item.average, distribution)]}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
                <p className="chart-legend" aria-hidden="true">
                  <span>
                    <i style={{ background: ink.fail }} />
                    {distribution ? 'Note sub 5' : 'Medie sub 5'}
                  </span>
                  <span>
                    <i style={{ background: ink.pass }} />
                    Promovat
                  </span>
                  <span>
                    <i style={{ background: ink.top }} />
                    {distribution ? 'Nota 10' : 'Medie de cel puțin 8,5'}
                  </span>
                </p>
              </div>
            )}
            <Table
              columns={columns}
              items={items}
              rowKey={(item) =>
                byDiscipline ? item.discipline.id : distribution ? item.value : item.groupCode
              }
            />
          </>
        )}
      </QueryState>
    </>
  );
}

const catalogColumns = [
  ['Matricol', (item) => item.student.matricol],
  ['Student', (item) => item.student.lastName + ' ' + item.student.firstName],
  ['Grupă', (item) => item.student.groupCode],
  ['Disciplină', (item) => item.discipline.name],
  [
    'Notă',
    (item) => (
      <span className={'grade ' + (item.value < 5 ? 'fail' : item.value === 10 ? 'top' : '')}>
        {item.value}
      </span>
    ),
  ],
  ['Data examenului', (item) => <span className="mono">{item.examDate}</span>],
];

function CatalogSuggestion({ label, value = '', options = [], onChange, maxLength }) {
  const id = useId();
  const input = useRef(null);
  const activeOption = useRef(null);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(-1);
  const query = searching ? value.trim().toUpperCase() : '';
  const choices = ['', ...options.filter((option) => option.toUpperCase().startsWith(query))];
  const listId = id + '-list';

  useEffect(() => {
    if (open) activeOption.current?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  function close() {
    setOpen(false);
    setSearching(false);
    setActive(-1);
  }

  function choose(choice) {
    onChange(choice);
    input.current?.focus();
    close();
  }

  function handleKey(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const last = choices.length - 1;
      setActive((index) =>
        !open || index < 0
          ? event.key === 'ArrowDown'
            ? 0
            : last
          : Math.max(0, Math.min(last, index + (event.key === 'ArrowDown' ? 1 : -1))),
      );
    } else if (open && event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (open && event.key === 'Enter' && active >= 0 && active < choices.length) {
      event.preventDefault();
      choose(choices[active]);
    }
  }

  return (
    <div
      className="catalog-suggestion"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="catalog-suggestion-control">
        <input
          id={id}
          ref={input}
          value={value}
          placeholder="Toate"
          maxLength={maxLength}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={
            open && active >= 0 && active < choices.length ? id + '-' + active : undefined
          }
          onClick={() => setOpen(true)}
          onChange={(event) => {
            onChange(event.target.value);
            setSearching(true);
            setActive(-1);
            setOpen(true);
          }}
          onKeyDown={handleKey}
        />
        <button
          type="button"
          className="catalog-suggestion-toggle"
          aria-label={'Opțiuni pentru ' + label}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            input.current?.focus();
            if (open) close();
            else setOpen(true);
          }}
        >
          <span aria-hidden="true" className="catalog-chevron" />
        </button>
        {open && (
          <ul id={listId} role="listbox" aria-label={label} className="catalog-suggestion-menu">
            {choices.map((choice, index) => (
              <li
                key={choice}
                id={id + '-' + index}
                ref={active === index ? activeOption : undefined}
                role="option"
                aria-selected={value === choice}
                data-active={active === index}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(choice)}
              >
                {choice || 'Toate'}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
function GradeList({ sessions, disciplines }) {
  const initial = { sessionId: String(sessions[0].id), sort: 'studentName' };
  const [filters, setFilters] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const options = useQuery(
    '/grades/filter-options' +
      queryString({
        sessionId: draft.sessionId,
        disciplineId: draft.disciplineId,
      }),
  );
  const fields = [
    select('sessionId', 'Sesiune', sessionChoices(sessions), null),
    select('disciplineId', 'Disciplină', disciplineChoices(disciplines)),
  ];
  const gradeFields = [
    { name: 'minValue', label: 'Notă minimă', type: 'number', min: 1, max: 10 },
    { name: 'maxValue', label: 'Notă maximă', type: 'number', min: 1, max: 10 },
    select(
      'sort',
      'Sortare',
      [
        ['studentName', 'Nume A–Z'],
        ['-studentName', 'Nume Z–A'],
        ['value', 'Notă crescător'],
        ['-value', 'Notă descrescător'],
        ['examDate', 'Data crescător'],
        ['-examDate', 'Data descrescător'],
      ],
      null,
    ),
  ];
  return (
    <>
      <form
        className="filters catalog-filters"
        onSubmit={(event) => {
          event.preventDefault();
          const filterValue = (value) => {
            const text = value?.trim() ?? '';
            return text.toLowerCase() === 'toate' ? '' : text;
          };
          setFilters({
            ...draft,
            groupCode: filterValue(draft.groupCode),
            matricol: filterValue(draft.matricol),
          });
        }}
      >
        <Fields
          fields={fields}
          values={draft}
          onChange={(name, value) => {
            const scopeChanged = name === 'sessionId' || name === 'disciplineId';
            setDraft((current) => ({
              ...current,
              ...(scopeChanged ? { groupCode: '', matricol: '' } : {}),
              [name]: value,
            }));
          }}
        />
        <CatalogSuggestion
          label="Grupă"
          value={draft.groupCode}
          options={options.data?.groups}
          onChange={(groupCode) => setDraft((current) => ({ ...current, groupCode }))}
        />
        <CatalogSuggestion
          label="Prefix matricol"
          value={draft.matricol}
          options={options.data?.matricolPrefixes}
          maxLength={7}
          onChange={(matricol) => setDraft((current) => ({ ...current, matricol }))}
        />
        <Fields
          fields={gradeFields}
          values={draft}
          onChange={(name, value) => setDraft((current) => ({ ...current, [name]: value }))}
        />
        <button>Aplică filtrele</button>
      </form>
      <QueryState request={options}>{() => null}</QueryState>
      <CursorList
        key={queryString(filters)}
        path="/grades"
        filters={filters}
        columns={catalogColumns}
        exportName="catalog.csv"
      />
    </>
  );
}

export function Catalog() {
  return (
    <>
      <PageHead
        eyebrow="Registru"
        title="Catalog"
        lede="Caută notele pe sesiune, disciplină, grupă sau matricol și exportă rezultatul în CSV."
      />
      <DataOptions>{(options) => <GradeList {...options} />}</DataOptions>
    </>
  );
}
