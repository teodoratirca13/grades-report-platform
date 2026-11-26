// Generatorul de fișiere CSV de test (Planul → Etapa 1b). Funcție pură: primește catalogul (citit
// din baza de date de scriptul CLI) și produce textul CSV plus lista erorilor așteptate.
//
// Reguli (Planul → „Detalii de implementare”):
// - cheile rândurilor (student + disciplină + sesiune) NU există în catalog și sunt disjuncte între
//   partiții (--partition k/n), ca fiecare import să aplice exact notele lui (scenariul ASY cu 5
//   importuri simultane);
// - doar sesiuni încheiate, altfel toate rândurile ar fi DATE_IN_FUTURE;
// - un procent exact de rânduri invalide (0%, 3%, 10%…), cu erorile din Contractul CSV.
import { CSV_COLUMNS, ROW_ERROR_CODE } from '@catalog/shared/constants.js';
import { createRandom } from './random.js';

const E = ROW_ERROR_CODE;

/**
 * Tipurile de erori injectate. `needs` spune ce trebuie să existe ca eroarea să poată fi produsă.
 * Fiecare produce exact un rând invalid; codul din `code` e cel pe care workerul trebuie să-l dea
 * (poate da și altele pe același rând, dar rândul rămâne unul singur).
 */
const ERROR_KINDS = Object.freeze([
  { code: E.WRONG_COLUMN_COUNT },
  { code: E.REQUIRED },
  { code: E.INVALID_FORMAT },
  { code: E.OUT_OF_RANGE },
  { code: E.UNKNOWN_STUDENT },
  { code: E.UNKNOWN_DISCIPLINE },
  { code: E.UNKNOWN_SESSION },
  { code: E.DATE_OUTSIDE_SESSION },
  { code: E.DATE_IN_FUTURE },
  { code: E.NOT_DISCIPLINE_OWNER, needs: 'professor' },
  { code: E.DUPLICATE_IN_FILE, needs: 'earlierRow' },
  { code: E.GRADE_CONFLICT, needs: 'existingGrade' },
]);

export function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(startIso, endIso) {
  return Math.round(
    (Date.parse(`${endIso}T00:00:00Z`) - Date.parse(`${startIso}T00:00:00Z`)) / 864e5,
  );
}

/** „Azi” în fusul Europe/Bucharest (capcana C11), ca YYYY-MM-DD. */
export function todayInBucharest(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(now);
}

/** Parsează „k/n” (ex. „2/5”); fără partiție înseamnă „1/1”. */
export function parsePartition(value = '1/1') {
  const match = /^(\d+)\/(\d+)$/.exec(String(value).trim());
  const [k, n] = match ? [Number(match[1]), Number(match[2])] : [NaN, NaN];
  if (!(n >= 1 && k >= 1 && k <= n)) {
    throw new RangeError(`Partiție invalidă „${value}”: folosește k/n, cu 1 ≤ k ≤ n (ex. 2/5).`);
  }
  return { index: k, count: n };
}

/**
 * @param {object} options
 * @param {object} options.catalog
 *   { students: [{ matricol }], disciplines: [{ code, professorEmail }],
 *     sessions: [{ code, startDate, endDate }],
 *     grades: [{ matricol, disciplineCode, sessionCode, value, examDate }] }
 * @param {number} options.rows numărul de rânduri de date
 * @param {number} [options.errorRate] fracțiunea de rânduri invalide (0 … 1)
 * @param {','|';'} [options.delimiter]
 * @param {string} [options.partition] „k/n”
 * @param {string|null} [options.professorEmail] doar disciplinele acestui profesor
 * @param {number} [options.seed]
 * @param {string} options.today YYYY-MM-DD (ziua upload-ului, pentru sesiunile încheiate)
 * @param {boolean} [options.bom] @param {boolean} [options.crlf]
 * @returns {{ text: string, expected: object }}
 */
export function generateCsv({
  catalog,
  rows,
  errorRate = 0,
  delimiter = ',',
  partition = '1/1',
  professorEmail = null,
  seed = 42,
  today,
  bom = false,
  crlf = false,
}) {
  if (!Number.isInteger(rows) || rows < 1) throw new RangeError('--rows trebuie să fie ≥ 1.');
  if (!(errorRate >= 0 && errorRate <= 1)) {
    throw new RangeError('--error-rate trebuie să fie între 0 și 1 (ex. 0.03).');
  }
  if (![',', ';'].includes(delimiter)) throw new RangeError('Separatorul e „,” sau „;”.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today ?? ''))
    throw new RangeError('today trebuie să fie YYYY-MM-DD.');
  const part = parsePartition(partition);

  // --- Ce intră în fișier: discipline, sesiuni încheiate, cheile libere ---
  const allowedDisciplines = professorEmail
    ? catalog.disciplines.filter((d) => d.professorEmail === professorEmail)
    : catalog.disciplines;
  if (allowedDisciplines.length === 0) {
    throw new RangeError(`Profesorul ${professorEmail} nu are nicio disciplină.`);
  }
  const foreignDisciplines = professorEmail
    ? catalog.disciplines.filter((d) => d.professorEmail !== professorEmail)
    : [];
  const endedSessions = catalog.sessions.filter((s) => s.endDate < today);
  if (endedSessions.length === 0) throw new RangeError('Nu există nicio sesiune încheiată.');

  const keyOf = (matricol, disciplineCode, sessionCode) =>
    `${matricol}|${disciplineCode}|${sessionCode}`;
  const existing = new Set(
    catalog.grades.map((g) => keyOf(g.matricol, g.disciplineCode, g.sessionCode)),
  );

  // Mulțimea cheilor libere, ca indici (student, disciplină, sesiune), amestecată cu o sămânță FIXĂ
  // a fișierului: așa partițiile k/n ale aceleiași sămânțe sunt disjuncte.
  //
  // Lista se construiește pe TOATE disciplinele, și pentru fișierul unui profesor: așa are aceeași
  // ordine după amestecare ca a celorlalte fișiere, iar partiția lui e disjunctă de ale lor.
  // Filtrarea la disciplinele profesorului se face DUPĂ ce se ia partiția.
  const S = catalog.students.length;
  const D = catalog.disciplines.length;
  const T = endedSessions.length;
  const free = [];
  for (let s = 0; s < S; s += 1) {
    for (let d = 0; d < D; d += 1) {
      for (let t = 0; t < T; t += 1) {
        const key = keyOf(
          catalog.students[s].matricol,
          catalog.disciplines[d].code,
          endedSessions[t].code,
        );
        if (!existing.has(key)) free.push((s * D + d) * T + t);
      }
    }
  }
  createRandom(seed).shuffle(free);
  const chunkSize = Math.floor(free.length / part.count);
  const partitionKeys = free.slice((part.index - 1) * chunkSize, part.index * chunkSize);
  const allowedIndexes = new Set(
    catalog.disciplines.flatMap((discipline, d) =>
      allowedDisciplines.includes(discipline) ? [d] : [],
    ),
  );
  const chunk = professorEmail
    ? partitionKeys.filter((index) => allowedIndexes.has(Math.floor(index / T) % D))
    : partitionKeys;

  const invalidCount = Math.round(rows * errorRate);
  const freshKeysNeeded = rows; // fiecare rând primește o cheie nouă (cele reutilizate o ignoră)
  if (freshKeysNeeded > chunk.length) {
    throw new RangeError(
      `Prea multe rânduri: partiția ${part.index}/${part.count} are ${chunk.length} chei libere.`,
    );
  }

  // Generatorul pentru valori folosește altă secvență decât amestecarea: depinde și de partiție
  // și de parametrii fișierului, ca fișierele diferite să nu aibă aceleași valori.
  const random = createRandom(
    (seed * 31 + part.index * 7 + Math.round(errorRate * 1000) + rows) >>> 0,
  );

  const existingAllowed = professorEmail
    ? catalog.grades.filter((g) => allowedDisciplines.some((d) => d.code === g.disciplineCode))
    : catalog.grades;
  const knownMatricols = new Set(catalog.students.map((s) => s.matricol));
  const knownDisciplines = new Set(catalog.disciplines.map((d) => d.code));
  const knownSessions = new Set(catalog.sessions.map((s) => s.code));

  const unknownCode = (prefix, known, width) => {
    for (;;) {
      const candidate = `${prefix}${String(random.int(0, 10 ** width - 1)).padStart(width, '0')}`;
      if (!known.has(candidate)) return candidate;
    }
  };

  const validValue = () =>
    String(random.weighted([4, 5, 6, 7, 8, 9, 10], [1, 6, 10, 14, 16, 14, 10]));
  const dateIn = (session) =>
    addDays(session.startDate, random.int(0, daysBetween(session.startDate, session.endDate)));

  // Pozițiile rândurilor invalide, alese determinist.
  const invalidPositions = new Set(
    random.shuffle(Array.from({ length: rows }, (_, i) => i)).slice(0, invalidCount),
  );

  const lines = [];
  const expectedErrors = [];
  const validKeys = []; // pentru DUPLICATE_IN_FILE: { matricol, disciplineCode, sessionCode, rowNumber }

  for (let i = 0; i < rows; i += 1) {
    const rowNumber = i + 2; // antetul e pe linia 1
    const index = chunk[i];
    const t = index % T;
    const d = Math.floor(index / T) % D;
    const s = Math.floor(index / (T * D));
    const session = endedSessions[t];
    const row = {
      matricol: catalog.students[s].matricol,
      cod_disciplina: catalog.disciplines[d].code,
      sesiune: session.code,
      nota: validValue(),
      data_examen: dateIn(session),
    };

    if (!invalidPositions.has(i)) {
      validKeys.push({ ...row, rowNumber });
      lines.push(CSV_COLUMNS.map((c) => row[c]));
      continue;
    }

    const available = ERROR_KINDS.filter(
      (kind) =>
        !kind.needs ||
        (kind.needs === 'professor' && foreignDisciplines.length > 0) ||
        (kind.needs === 'earlierRow' && validKeys.length > 0) ||
        (kind.needs === 'existingGrade' && existingAllowed.length > 0),
    );
    const { code } = random.pick(available);
    let fields = null;

    switch (code) {
      case E.WRONG_COLUMN_COUNT:
        fields = CSV_COLUMNS.slice(0, 4).map((c) => row[c]);
        break;
      case E.REQUIRED:
        row[random.pick(['nota', 'data_examen'])] = '';
        break;
      case E.INVALID_FORMAT: {
        const variant = random.int(0, 2);
        if (variant === 0) row.nota = random.pick(['9.5', 'nouă', '8a']);
        else if (variant === 1) row.data_examen = `${session.startDate.slice(0, 4)}-02-30`;
        else row.matricol = 'IE1234';
        break;
      }
      case E.OUT_OF_RANGE:
        row.nota = random.pick(['0', '11', '12']);
        break;
      case E.UNKNOWN_STUDENT:
        row.matricol = unknownCode('ZZ', knownMatricols, 5);
        break;
      case E.UNKNOWN_DISCIPLINE:
        row.cod_disciplina = unknownCode('NEX-', knownDisciplines, 3);
        break;
      case E.UNKNOWN_SESSION:
        row.sesiune = ['2019-2020-IARNA', '2018-2019-VARA', '2017-2018-RESTANTE'].find(
          (code) => !knownSessions.has(code),
        );
        break;
      case E.DATE_OUTSIDE_SESSION:
        row.data_examen = addDays(session.startDate, -random.int(1, 20));
        break;
      case E.DATE_IN_FUTURE:
        row.data_examen = addDays(today, random.int(1, 60));
        break;
      case E.NOT_DISCIPLINE_OWNER:
        row.cod_disciplina = random.pick(foreignDisciplines).code;
        break;
      case E.DUPLICATE_IN_FILE: {
        const original = random.pick(validKeys);
        row.matricol = original.matricol;
        row.cod_disciplina = original.cod_disciplina;
        row.sesiune = original.sesiune;
        break;
      }
      case E.GRADE_CONFLICT: {
        const grade = random.pick(existingAllowed);
        const session2 = catalog.sessions.find((x) => x.code === grade.sessionCode);
        row.matricol = grade.matricol;
        row.cod_disciplina = grade.disciplineCode;
        row.sesiune = grade.sessionCode;
        row.nota = String(grade.value === 10 ? 9 : grade.value + 1); // altă valoare
        row.data_examen = session2 ? dateIn(session2) : grade.examDate;
        break;
      }
      /* c8 ignore next 2 */
      default:
        throw new Error(`Tip de eroare netratat: ${code}`);
    }

    expectedErrors.push({ rowNumber, code });
    lines.push(fields ?? CSV_COLUMNS.map((c) => row[c]));
  }

  const eol = crlf ? '\r\n' : '\n';
  const text =
    (bom ? '﻿' : '') +
    [CSV_COLUMNS, ...lines].map((fields) => fields.join(delimiter)).join(eol) +
    eol;

  const byCode = {};
  for (const { code } of expectedErrors) byCode[code] = (byCode[code] ?? 0) + 1;

  return {
    text,
    expected: {
      seed,
      partition: `${part.index}/${part.count}`,
      professorEmail,
      delimiter,
      totalRows: rows,
      validRows: rows - expectedErrors.length,
      invalidRows: expectedErrors.length,
      invalidRate: expectedErrors.length / rows,
      errorsByCode: byCode,
      errors: expectedErrors,
    },
  };
}
