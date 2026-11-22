import { describe, expect, it } from 'vitest';
import { MATRICOL_PATTERN } from '@catalog/shared/constants.js';
import { GRADED_ACADEMIC_YEAR, generateSeedData } from './seed-data.js';

const small = { seed: 42, students: 300, grades: 5000 };

describe('generateSeedData', () => {
  it('e determinist: aceeași sămânță dă exact aceleași date', () => {
    expect(generateSeedData(small)).toEqual(generateSeedData(small));
  });

  it('dă alte note pentru altă sămânță', () => {
    expect(generateSeedData({ ...small, seed: 43 }).grades).not.toEqual(
      generateSeedData(small).grades,
    );
  });

  it('creează 1 admin, profesori titulari pe toate disciplinele și 60 de discipline', () => {
    const data = generateSeedData(small);
    expect(data.users.filter((u) => u.role === 'ADMIN')).toHaveLength(1);
    const professors = new Set(
      data.users.filter((u) => u.role === 'PROFESSOR').map((u) => u.email),
    );
    expect(professors.size).toBeGreaterThan(1);
    expect(data.disciplines).toHaveLength(60);
    expect(new Set(data.disciplines.map((d) => d.code)).size).toBe(60);
    expect(data.disciplines.every((d) => professors.has(d.professorEmail))).toBe(true);
  });

  it('creează studenți cu matricol valid și unic, pe toți cei 3 ani', () => {
    const { students } = generateSeedData(small);
    expect(students).toHaveLength(300);
    expect(students.every((s) => MATRICOL_PATTERN.test(s.matricol))).toBe(true);
    expect(new Set(students.map((s) => s.matricol)).size).toBe(300);
    expect(new Set(students.map((s) => s.studyYear))).toEqual(new Set([1, 2, 3]));
  });

  it('creează sesiunile trecute și viitoare', () => {
    const codes = generateSeedData(small).sessions.map((s) => s.code);
    expect(codes).toContain('2025-2026-IARNA');
    expect(codes).toContain('2026-2027-IARNA');
  });

  it('dă note unice pe (student, disciplină, sesiune) — invariantul I4', () => {
    const { grades } = generateSeedData(small);
    const keys = new Set(
      grades.map((g) => `${g.studentIndex}-${g.disciplineIndex}-${g.sessionIndex}`),
    );
    expect(keys.size).toBe(grades.length);
  });

  it('dă note 1–10, cu data în intervalul sesiunii, doar în anul încheiat', () => {
    const { grades, sessions } = generateSeedData(small);
    for (const g of grades) {
      const session = sessions[g.sessionIndex];
      expect(session.academicYear).toBe(GRADED_ACADEMIC_YEAR);
      expect(g.value).toBeGreaterThanOrEqual(1);
      expect(g.value).toBeLessThanOrEqual(10);
      expect(g.examDate >= session.startDate && g.examDate <= session.endDate).toBe(true);
    }
  });

  it('numerotează rândurile importului sintetic de la 2 la N + 1', () => {
    const { grades, syntheticImport } = generateSeedData(small);
    expect(grades.map((g) => g.rowNumber)).toEqual(
      Array.from({ length: small.grades }, (_, i) => i + 2),
    );
    expect(syntheticImport.totalRows).toBe(small.grades);
  });

  it('refuză mai multe note decât permit cheile disponibile', () => {
    expect(() => generateSeedData({ seed: 1, students: 3, grades: 1000 })).toThrow(RangeError);
  });
});
