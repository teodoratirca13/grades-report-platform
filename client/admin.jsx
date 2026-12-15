import { useState } from 'react';
import { Navigate, NavLink, Route, Routes, useParams } from 'react-router-dom';
import { allPages, api, queryString } from './api.js';
import { ImportHistory } from './imports.jsx';
import { Icon } from './icons.jsx';
import {
  Badge,
  ErrorMessage,
  PageHead,
  Fields,
  Filters,
  OffsetList,
  QueryState,
  Table,
  select,
  useQuery,
} from './ui.jsx';

const textField = (name, label) => ({ name, label, required: true });
const int = (name, label, max) => ({ ...textField(name, label), type: 'number', min: 1, max });
const role = select(
  'role',
  'Rol',
  [
    ['PROFESSOR', 'Profesor'],
    ['ADMIN', 'Administrator'],
  ],
  null,
);
const active = select(
  'isActive',
  'Stare',
  [
    ['true', 'Activ'],
    ['false', 'Inactiv'],
  ],
  null,
);
const password = {
  name: 'password',
  label: 'Parolă',
  type: 'password',
  minLength: 8,
  autoComplete: 'new-password',
};
const dates = [
  { ...textField('startDate', 'Data de început'), type: 'date' },
  { ...textField('endDate', 'Data de sfârșit'), type: 'date' },
];
const search = { name: 'search', label: 'Caută' };
const simpleColumns = (names) => names.map(([key, label]) => [label, key]);
const yearField = int('studyYear', 'An de studiu', 3);
const configs = {
  users: {
    title: 'Utilizatori',
    fields: [
      { ...textField('email', 'Adresă de e-mail'), type: 'email', createOnly: true },
      textField('name', 'Nume'),
      role,
      { ...password, required: true, createOnly: true },
      { ...password, editOnly: true },
      { ...active, editOnly: true },
    ],
    initial: { role: 'PROFESSOR' },
    columns: [
      ...simpleColumns([
        ['name', 'Nume'],
        ['email', 'E-mail'],
        ['role', 'Rol'],
      ]),
      [
        'Stare',
        (item) =>
          item.isActive ? (
            <Badge status="COMPLETED">Activ</Badge>
          ) : (
            <Badge status="CANCELLED">Inactiv</Badge>
          ),
      ],
    ],
    filters: [
      search,
      select('role', 'Rol', role.options),
      select('isActive', 'Stare', active.options),
    ],
  },
  students: {
    title: 'Studenți',
    fields: [
      textField('matricol', 'Matricol'),
      textField('lastName', 'Nume'),
      textField('firstName', 'Prenume'),
      textField('groupCode', 'Grupă'),
      yearField,
    ],
    initial: { studyYear: 1 },
    columns: simpleColumns([
      ['matricol', 'Matricol'],
      ['lastName', 'Nume'],
      ['firstName', 'Prenume'],
      ['groupCode', 'Grupă'],
      ['studyYear', 'An'],
    ]),
    filters: [search, { name: 'groupCode', label: 'Grupă' }, { ...yearField, required: false }],
  },
  disciplines: {
    title: 'Discipline',
    fields: [
      textField('code', 'Cod'),
      textField('name', 'Denumire'),
      yearField,
      int('semester', 'Semestru', 2),
      int('credits', 'Credite', 30),
    ],
    initial: { studyYear: 1, semester: 1, credits: 5 },
    columns: [
      ...simpleColumns([
        ['code', 'Cod'],
        ['name', 'Denumire'],
        ['studyYear', 'An'],
        ['semester', 'Semestru'],
        ['credits', 'Credite'],
      ]),
      ['Titular', (item) => item.professor.name],
    ],
    filters: [
      search,
      { ...yearField, required: false },
      { ...int('semester', 'Semestru', 2), required: false },
    ],
  },
  sessions: {
    title: 'Sesiuni',
    fields: [
      {
        ...textField('academicYear', 'An universitar'),
        placeholder: '2026-2027',
        createOnly: true,
      },
      {
        ...select(
          'type',
          'Tip',
          ['IARNA', 'VARA', 'RESTANTE'].map((value) => [value, value]),
          null,
        ),
        createOnly: true,
      },
      ...dates,
    ],
    initial: { type: 'IARNA' },
    columns: simpleColumns([
      ['code', 'Cod'],
      ['startDate', 'Început'],
      ['endDate', 'Sfârșit'],
    ]),
  },
};

function EditForm({ resource, config, item, professors = [], onSaved, onClose }) {
  const [values, setValues] = useState(
    item ? { ...item, professorId: item.professor?.id } : config.initial,
  );
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const fields = config.fields.filter((field) => (item ? !field.createOnly : !field.editOnly));
  if (resource === 'disciplines') {
    const choices = professors.map(({ id, name }) => [id, name]);
    if (item?.professor && !professors.some(({ id }) => id === item.professor.id)) {
      choices.unshift([item.professor.id, item.professor.name + ' (titular curent)']);
    }
    fields.push({
      ...select('professorId', 'Profesor titular', choices, 'Alege titularul'),
      required: true,
    });
  }
  async function submit(event) {
    event.preventDefault();
    const body = {};
    for (const { name, type } of fields) {
      const value = values[name];
      if (
        item &&
        (name === 'password'
          ? !value
          : String(value) === String(name === 'professorId' ? item.professor?.id : item[name]))
      )
        continue;
      body[name] =
        name === 'isActive'
          ? String(value) === 'true'
          : type === 'number' || name === 'professorId'
            ? Number(value)
            : value;
    }
    if (Object.keys(body).length === 0) {
      setError(new Error('Modifică cel puțin un câmp înainte de salvare.'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await api('/' + resource + (item ? '/' + item.id : ''), {
        method: item ? 'PATCH' : 'POST',
        body,
      });
      onSaved();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="panel" onSubmit={submit}>
      <h2>{item ? 'Editează înregistrarea' : 'Adaugă o înregistrare'}</h2>
      <Fields
        fields={fields.map((field) => {
          const input = { ...field };
          delete input.editOnly;
          delete input.createOnly;
          return input;
        })}
        values={values}
        onChange={(name, value) => setValues((v) => ({ ...v, [name]: value }))}
      />
      <div className="actions">
        <button disabled={busy}>{busy ? 'Se salvează…' : 'Salvează'}</button>
        <button type="button" disabled={busy} onClick={onClose}>
          Renunță
        </button>
      </div>
      <ErrorMessage error={error} />
    </form>
  );
}

const activeProfessors = (_path, { signal }) =>
  allPages('/users', { role: 'PROFESSOR', isActive: true }, signal);

function AdminList({ resource }) {
  const config = configs[resource];
  const [editor, setEditor] = useState(null);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({});
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const sessions = useQuery(resource === 'sessions' ? '/sessions' : null);
  const professors = useQuery(
    resource === 'disciplines' && editor ? '/users' : null,
    activeProfessors,
  );
  const columns = [
    ...config.columns,
    [
      'Acțiuni',
      (item) => (
        <button
          className="ghost small"
          onClick={() => {
            setNotice('');
            setEditor({ item });
          }}
        >
          Editează
        </button>
      ),
    ],
  ];
  const editorForm = (choices) => (
    <EditForm
      key={editor.item?.id ?? 'new'}
      resource={resource}
      item={editor.item}
      config={config}
      professors={choices}
      onClose={() => setEditor(null)}
      onSaved={() => {
        setNotice('Înregistrarea a fost salvată.');
        setEditor(null);
        setVersion((n) => n + 1);
        if (resource === 'sessions') sessions.reload();
      }}
    />
  );
  return (
    <>
      <div className="section-head">
        <h2>{config.title}</h2>
        <button
          onClick={() => {
            setNotice('');
            setEditor({});
          }}
        >
          <Icon name="plus" size={17} />
          Adaugă
        </button>
      </div>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {editor &&
        (resource === 'disciplines' ? (
          <QueryState request={professors}>{editorForm}</QueryState>
        ) : (
          editorForm([])
        ))}
      {config.filters && (
        <Filters
          fields={config.filters}
          initial={{}}
          apply={(values) => {
            setFilters(values);
            setPage(1);
          }}
        />
      )}
      {resource === 'sessions' ? (
        <QueryState request={sessions}>
          {({ items }) => <Table columns={columns} items={items} />}
        </QueryState>
      ) : (
        <OffsetList
          key={version}
          path={'/' + resource + queryString(filters)}
          page={page}
          setPage={setPage}
          columns={columns}
        />
      )}
    </>
  );
}

function Resource() {
  const { resource } = useParams();
  if (!Object.hasOwn(configs, resource)) return <p className="empty">Secțiunea nu există.</p>;
  return <AdminList key={resource} resource={resource} />;
}

const tabIcons = { users: 'users', students: 'users', disciplines: 'book', sessions: 'calendar' };

export function Administration() {
  return (
    <>
      <PageHead
        eyebrow="Panou de control"
        title="Administrare"
        lede="Conturi, studenți, discipline și sesiuni, plus monitorizarea tuturor importurilor."
      />
      <nav aria-label="Secțiuni administrare" className="tabs">
        {Object.entries(configs).map(([key, config]) => (
          <NavLink key={key} to={'/admin/' + key}>
            <Icon name={tabIcons[key]} size={16} />
            {config.title}
          </NavLink>
        ))}
        <NavLink to="/admin/imports">
          <Icon name="pulse" size={16} />
          Monitorizare importuri
        </NavLink>
      </nav>
      <Routes>
        <Route index element={<Navigate to="users" replace />} />
        <Route path="imports" element={<ImportHistory admin />} />
        <Route path=":resource" element={<Resource />} />
      </Routes>
    </>
  );
}
