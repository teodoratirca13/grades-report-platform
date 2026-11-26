// Migrarea de indecși (009) și planurile pe care le garantează. Testul pică dacă un index dispare
// sau dacă o interogare a aplicației nu-l mai poate folosi (de exemplu, o sortare schimbată care ar
// readuce TEMP B-TREE în catalog). Planificatorul SQLite nu depinde aici de volum: fără ANALYZE,
// alegerea indexului e aceeași pe 10 note și pe 200.000 (vezi docs/packages/dbp/).
import { QueryTypes } from 'sequelize';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMigrator } from '../../src/db/migrate.js';
import { QUERY_INDEX_NAMES } from '../../src/db/migrations/009-add-query-indexes.js';
import { createGradeQueryService } from '../../src/services/grade-query-service.js';
import {
  DISCIPLINES_REPORT_SQL,
  DISTRIBUTION_REPORT_SQL,
  GROUPS_REPORT_SQL,
} from '../../src/services/report-service.js';
import { createTestDatabase } from '../helpers/test-db.js';

let db;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

const select = (sql, replacements) =>
  db.sequelize.query(sql, { type: QueryTypes.SELECT, replacements });

async function plan(sql, replacements) {
  const rows = await select(`EXPLAIN QUERY PLAN ${sql}`, replacements);
  return rows.map((row) => row.detail).join('\n');
}

async function gradeIndexes() {
  const rows = await select(
    `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'grades' AND sql IS NOT NULL`,
  );
  return rows.map((row) => row.name).sort();
}

/** SQL-ul generat de serviciul catalogului pentru o pagină (prima și una cu cursor). */
async function catalogSql(query) {
  const statements = [];
  db.sequelize.options.logging = (sql) =>
    statements.push(sql.replace(/^Executing \([^)]*\): /, '').replace(/;$/, ''));
  try {
    await createGradeQueryService({ models: db.models }).list(
      { id: 1, role: 'ADMIN' },
      { ...query, limit: 50 },
    );
  } finally {
    db.sequelize.options.logging = false;
  }
  return statements[0];
}

describe('migrarea 009 (indecșii de rapoarte și catalog)', () => {
  it('creează cei 3 indecși pe grades și îi poate anula', async () => {
    expect(await gradeIndexes()).toEqual([...QUERY_INDEX_NAMES].sort());

    const migrator = createMigrator(db.sequelize);
    await migrator.down({ to: '009-add-query-indexes.js' });
    expect(await gradeIndexes()).toEqual([]);
    await migrator.up();
    expect(await gradeIndexes()).toEqual([...QUERY_INDEX_NAMES].sort());
  });
});

describe('planurile garantate de indecși', () => {
  const ids = { sessionId: 1, disciplineId: 1, professorId: 1, passingGrade: 5 };

  it('R1 și R2 citesc doar indexul acoperitor (fără tabelul grades)', async () => {
    expect(await plan(DISCIPLINES_REPORT_SQL({}), ids)).toContain(
      'SEARCH g USING COVERING INDEX grades_session_discipline_value_idx (session_id=?)',
    );
    expect(await plan(DISCIPLINES_REPORT_SQL({ professorId: 1 }), ids)).toContain(
      'USING COVERING INDEX grades_session_discipline_value_idx',
    );
    const r2 = await plan(DISTRIBUTION_REPORT_SQL, ids);
    expect(r2).toContain(
      'SEARCH g USING COVERING INDEX grades_session_discipline_value_idx (session_id=? AND discipline_id=?)',
    );
    expect(r2).not.toContain('TEMP B-TREE');
  });

  it('R3 caută notele pe (sesiune, disciplină), nu scanează tabelul', async () => {
    const r3 = await plan(GROUPS_REPORT_SQL, ids);
    expect(r3).toContain('grades_session_discipline_value_idx (session_id=? AND discipline_id=?)');
    expect(r3).not.toMatch(/SCAN g\b/);
  });

  it.each([
    [{ field: 'value', direction: 'ASC' }, 'grades_session_value_idx'],
    [{ field: 'value', direction: 'DESC' }, 'grades_session_value_idx'],
    [{ field: 'examDate', direction: 'ASC' }, 'grades_session_exam_date_idx'],
    [{ field: 'examDate', direction: 'DESC' }, 'grades_session_exam_date_idx'],
  ])('catalogul sortat după %o folosește %s, fără TEMP B-TREE', async (sort, index) => {
    const sql = await catalogSql({ sessionId: 1, sort });
    const catalogPlan = await plan(sql);
    expect(catalogPlan).toContain(`SEARCH Grade USING INDEX ${index} (session_id=?)`);
    expect(catalogPlan).not.toContain('TEMP B-TREE');
  });

  it('catalogul pe o disciplină, sortat după notă, folosește indexul (sesiune, disciplină, notă)', async () => {
    const sql = await catalogSql({
      sessionId: 1,
      disciplineId: 1,
      sort: { field: 'value', direction: 'ASC' },
    });
    const catalogPlan = await plan(sql);
    expect(catalogPlan).toContain(
      'grades_session_discipline_value_idx (session_id=? AND discipline_id=?)',
    );
    expect(catalogPlan).not.toContain('TEMP B-TREE');
  });

  it('catalogul sortat după nume (fără disciplină) parcurge indexul unic, nu grades_session_value_idx', async () => {
    for (const direction of ['ASC', 'DESC']) {
      const sql = await catalogSql({ sessionId: 1, sort: { field: 'studentName', direction } });
      expect(sql).toContain('+`Grade`.`session_id` = 1');
      const catalogPlan = await plan(sql);
      expect(catalogPlan).toContain('SCAN Grade USING INDEX sqlite_autoindex_grades_1');
      expect(catalogPlan).not.toContain('grades_session_value_idx');
    }
    // Cu disciplină aleasă, indiciul nu se aplică: indexul (sesiune, disciplină, notă) e mai bun.
    const withDiscipline = await catalogSql({
      sessionId: 1,
      disciplineId: 1,
      sort: { field: 'studentName', direction: 'ASC' },
    });
    expect(withDiscipline).not.toContain('+`Grade`');
    expect(await plan(withDiscipline)).toContain(
      'grades_session_discipline_value_idx (session_id=? AND discipline_id=?)',
    );
  });

  it('căutarea workerului după cheile existente folosește în continuare UNIQUE(student, disciplină, sesiune)', async () => {
    const workerPlan = await plan(
      `SELECT student_id FROM grades
        WHERE (student_id, discipline_id, session_id) IN (VALUES (?, ?, ?), (?, ?, ?))`,
      [1, 1, 1, 2, 1, 1],
    );
    expect(workerPlan).toContain('sqlite_autoindex_grades_1');
  });
});
