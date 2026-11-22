// Datele seed-ului, generate determinist dintr-o sămânță (fără bază de date: funcție pură).
//
// Ce produce (Planul → Etapa 1b și „Detalii de implementare”):
// - conturile de dezvoltare: 1 admin și câțiva profesori (parolele sunt și în README.md);
// - ~8.000 de studenți, 60 de discipline (3 ani × 2 semestre × 10);
// - sesiunile 2025-2026 (încheiate) și 2026-2027 (viitoare);
// - notele, toate în sesiunile 2025-2026, ca fișierele CSV de test să poată folosi sesiuni
//   încheiate fără DATE_IN_FUTURE; sesiunile 2026-2027 rămân fără note;
// - un import sintetic COMPLETED care „deține” notele (grades.import_id e NOT NULL), cu
//   row_number 2 … N + 1.
import { createRandom } from './random.js';

export const DEV_PASSWORDS = Object.freeze({
  admin: 'admin-dev-123',
  professor: 'profesor-dev-123',
});

export const DEFAULTS = Object.freeze({ seed: 42, students: 8000, grades: 200_000 });

/** Anul universitar care primește note: fix, ca datele să nu depindă de ziua rulării. */
export const GRADED_ACADEMIC_YEAR = '2025-2026';

export const SESSIONS = Object.freeze([
  { academicYear: '2025-2026', type: 'IARNA', startDate: '2026-01-12', endDate: '2026-02-08' },
  { academicYear: '2025-2026', type: 'VARA', startDate: '2026-06-08', endDate: '2026-07-05' },
  { academicYear: '2025-2026', type: 'RESTANTE', startDate: '2026-08-24', endDate: '2026-09-13' },
  { academicYear: '2026-2027', type: 'IARNA', startDate: '2027-01-11', endDate: '2027-02-07' },
  { academicYear: '2026-2027', type: 'VARA', startDate: '2027-06-07', endDate: '2027-07-04' },
  { academicYear: '2026-2027', type: 'RESTANTE', startDate: '2027-08-23', endDate: '2027-09-12' },
]);

const PROFESSORS = Object.freeze([
  'Popescu Ana',
  'Ionescu Mihai',
  'Georgescu Elena',
  'Dumitrescu Radu',
  'Stan Ioana',
  'Marin Andrei',
]);

// [cod, nume] pe an și semestru: 10 discipline pentru fiecare combinație.
const DISCIPLINES = Object.freeze({
  '1-1': [
    ['ALG-1', 'Algebră liniară'],
    ['ANM-1', 'Analiză matematică'],
    ['PRG-1', 'Programarea calculatoarelor'],
    ['ECO-1', 'Microeconomie'],
    ['CTB-1', 'Bazele contabilității'],
    ['MGT-1', 'Management'],
    ['DRP-1', 'Drept economic'],
    ['ENG-1', 'Limba engleză I'],
    ['TIC-1', 'Tehnologia informației'],
    ['STA-1', 'Statistică descriptivă'],
  ],
  '1-2': [
    ['MAD-1', 'Matematici discrete'],
    ['POO-1', 'Programare orientată pe obiecte'],
    ['MAC-1', 'Macroeconomie'],
    ['FIN-1', 'Finanțe'],
    ['MKT-1', 'Marketing'],
    ['ENG-2', 'Limba engleză II'],
    ['SOP-1', 'Sisteme de operare'],
    ['ARC-1', 'Arhitectura calculatoarelor'],
    ['PRB-1', 'Probabilități'],
    ['EPS-1', 'Educație fizică'],
  ],
  '2-1': [
    ['BDD-2', 'Baze de date'],
    ['SDA-2', 'Structuri de date'],
    ['RTC-2', 'Rețele de calculatoare'],
    ['ECM-2', 'Econometrie'],
    ['CER-2', 'Cercetări operaționale'],
    ['JAV-2', 'Programare Java'],
    ['SIE-2', 'Sisteme informaționale'],
    ['ENG-3', 'Limba engleză III'],
    ['FIC-2', 'Finanțe corporative'],
    ['AMO-2', 'Analiză și modelare'],
  ],
  '2-2': [
    ['TW-2', 'Tehnologii web'],
    ['ISW-2', 'Ingineria software'],
    ['ALC-2', 'Algoritmi'],
    ['SGB-2', 'Sisteme de gestiune a bazelor de date'],
    ['MUL-2', 'Multimedia'],
    ['PAW-2', 'Programarea aplicațiilor Windows'],
    ['ENG-4', 'Limba engleză IV'],
    ['ECD-2', 'Economie digitală'],
    ['ACS-2', 'Analiza costurilor'],
    ['SEC-2', 'Securitate informatică'],
  ],
  '3-1': [
    ['TW-3', 'Tehnologii web avansate'],
    ['CLD-3', 'Cloud computing'],
    ['IA-3', 'Inteligență artificială'],
    ['DMN-3', 'Data mining'],
    ['PMP-3', 'Managementul proiectelor'],
    ['DIS-3', 'Sisteme distribuite'],
    ['MOB-3', 'Dezvoltare mobilă'],
    ['ERP-3', 'Sisteme ERP'],
    ['AUD-3', 'Audit informatic'],
    ['ETI-3', 'Etică profesională'],
  ],
  '3-2': [
    ['BIG-3', 'Big data'],
    ['BLK-3', 'Blockchain'],
    ['DVO-3', 'DevOps'],
    ['UXD-3', 'Proiectarea interfețelor'],
    ['CRP-3', 'Criptografie'],
    ['BIN-3', 'Business intelligence'],
    ['ANT-3', 'Antreprenoriat'],
    ['PRC-3', 'Practică de specialitate'],
    ['LIC-3', 'Elaborarea lucrării de licență'],
    ['ECE-3', 'Comerț electronic'],
  ],
});

const LAST_NAMES = Object.freeze([
  'Popescu',
  'Ionescu',
  'Popa',
  'Pop',
  'Radu',
  'Dumitru',
  'Stan',
  'Stoica',
  'Gheorghe',
  'Matei',
  'Ciobanu',
  'Rusu',
  'Mihai',
  'Constantin',
  'Marin',
  'Dinu',
  'Florea',
  'Tudor',
  'Ene',
  'Ilie',
  'Toma',
  'Lazăr',
  'Barbu',
  'Nistor',
  'Munteanu',
  'Moldovan',
  'Șerban',
  'Cristea',
  'Oprea',
  'Tănase',
  'Neagu',
  'Voicu',
  'Dobre',
  'Preda',
  'Avram',
  'Sandu',
  'Manole',
  'Diaconu',
  'Iordache',
  'Vasile',
]);

const FIRST_NAMES = Object.freeze([
  'Andrei',
  'Alexandru',
  'Mihai',
  'Ion',
  'Ștefan',
  'Gabriel',
  'David',
  'Matei',
  'Radu',
  'Vlad',
  'Bogdan',
  'Cristian',
  'Darius',
  'Tudor',
  'Luca',
  'Maria',
  'Ioana',
  'Elena',
  'Andreea',
  'Ana',
  'Alexandra',
  'Daria',
  'Sofia',
  'Bianca',
  'Irina',
  'Teodora',
  'Diana',
  'Raluca',
  'Larisa',
  'Iulia',
]);

const STUDENTS_PER_GROUP = 30;
const MAX_STUDENTS = 89_999; // IE10000 … IE99999

// Distribuția notelor 1–10: puține note mici, vârf la 8.
const GRADE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const NORMAL_WEIGHTS = [1, 1, 2, 4, 9, 13, 17, 20, 18, 15];
const RESTANTE_WEIGHTS = [2, 2, 4, 8, 20, 22, 18, 12, 8, 4];

function disciplineList() {
  const list = [];
  for (const [key, entries] of Object.entries(DISCIPLINES)) {
    const [studyYear, semester] = key.split('-').map(Number);
    for (const [code, name] of entries) list.push({ code, name, studyYear, semester });
  }
  return list;
}

function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(startIso, endIso) {
  return Math.round(
    (Date.parse(`${endIso}T00:00:00Z`) - Date.parse(`${startIso}T00:00:00Z`)) / 864e5,
  );
}

/**
 * @param {{ seed?: number, students?: number, grades?: number }} options
 */
export function generateSeedData(options = {}) {
  const { seed, students: studentCount, grades: gradeCount } = { ...DEFAULTS, ...options };
  if (!Number.isInteger(studentCount) || studentCount < 1 || studentCount > MAX_STUDENTS) {
    throw new RangeError(`Numărul de studenți trebuie să fie între 1 și ${MAX_STUDENTS}.`);
  }
  if (!Number.isInteger(gradeCount) || gradeCount < 1) {
    throw new RangeError('Numărul de note trebuie să fie un întreg pozitiv.');
  }
  const random = createRandom(seed);

  // --- Utilizatori ---
  const users = [
    {
      email: 'admin@catalog.test',
      name: 'Administrator Catalog',
      role: 'ADMIN',
      password: DEV_PASSWORDS.admin,
    },
    ...PROFESSORS.map((name, i) => ({
      email: `profesor${i + 1}@catalog.test`,
      name,
      role: 'PROFESSOR',
      password: DEV_PASSWORDS.professor,
    })),
  ];
  const professorEmails = users.filter((u) => u.role === 'PROFESSOR').map((u) => u.email);

  // --- Discipline: titularii se împart prin rotație ---
  const disciplines = disciplineList().map((discipline, i) => ({
    ...discipline,
    credits: random.int(3, 6),
    professorEmail: professorEmails[i % professorEmails.length],
  }));

  // --- Studenți: împărțiți egal pe ani, grupe de 30 ---
  const students = [];
  const perYear = Math.ceil(studentCount / 3);
  for (let i = 0; i < studentCount; i += 1) {
    const studyYear = Math.min(3, Math.floor(i / perYear) + 1);
    const indexInYear = i - (studyYear - 1) * perYear;
    students.push({
      matricol: `IE${10_000 + i}`,
      lastName: random.pick(LAST_NAMES),
      firstName: random.pick(FIRST_NAMES),
      groupCode: String(1000 + studyYear * 100 + Math.floor(indexInYear / STUDENTS_PER_GROUP) + 1),
      studyYear,
    });
  }

  const sessions = SESSIONS.map((s) => ({ ...s, code: `${s.academicYear}-${s.type}` }));

  // --- Note ---
  // Cheile posibile (student, disciplină, sesiune), unice prin construcție (invariantul I4):
  // - sesiunile normale: disciplinele din anul studentului, semestrul 1 în IARNA, 2 în VARA;
  // - restanțele: orice disciplină din anul studentului sau din anii anteriori.
  // Întâi se folosesc cheile normale (amestecate), apoi restanțele, până la numărul cerut.
  const sessionIndex = (type) =>
    sessions.findIndex((s) => s.academicYear === GRADED_ACADEMIC_YEAR && s.type === type);
  const iarna = sessionIndex('IARNA');
  const vara = sessionIndex('VARA');
  const restante = sessionIndex('RESTANTE');

  const normalKeys = [];
  const restanteKeys = [];
  students.forEach((student, s) => {
    disciplines.forEach((discipline, d) => {
      if (discipline.studyYear === student.studyYear) {
        normalKeys.push([s, d, discipline.semester === 1 ? iarna : vara]);
      }
      if (discipline.studyYear <= student.studyYear) restanteKeys.push([s, d, restante]);
    });
  });

  const capacity = normalKeys.length + restanteKeys.length;
  if (gradeCount > capacity) {
    throw new RangeError(
      `Prea multe note: maximum ${capacity} pentru ${studentCount} studenți (cerut ${gradeCount}).`,
    );
  }
  const keys = [...random.shuffle(normalKeys), ...random.shuffle(restanteKeys)].slice(
    0,
    gradeCount,
  );
  random.shuffle(keys); // ordinea rândurilor din importul sintetic

  const grades = keys.map(([studentIndex, disciplineIndex, sessionIdx], i) => {
    const session = sessions[sessionIdx];
    const weights = session.type === 'RESTANTE' ? RESTANTE_WEIGHTS : NORMAL_WEIGHTS;
    return {
      studentIndex,
      disciplineIndex,
      sessionIndex: sessionIdx,
      value: random.weighted(GRADE_VALUES, weights),
      examDate: addDays(
        session.startDate,
        random.int(0, daysBetween(session.startDate, session.endDate)),
      ),
      rowNumber: i + 2, // antetul e pe linia 1
    };
  });

  const syntheticImport = {
    uploaderEmail: 'admin@catalog.test',
    originalFilename: `seed-${seed}-${gradeCount}.csv`,
    idempotencyKey: random.uuid(),
    totalRows: gradeCount,
  };

  return { seed, users, disciplines, students, sessions, grades, syntheticImport };
}
