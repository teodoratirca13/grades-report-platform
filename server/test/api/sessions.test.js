// /api/sessions: lista pentru ambele roluri, crearea (codul calculat pe server, SESSION_CODE_TAKEN)
// și modificarea datelor (SESSION_HAS_GRADES).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detailCodes, loginAs } from '../helpers/agents.js';
import { createFactories } from '../helpers/factories.js';
import { createTestApp } from '../helpers/test-app.js';

let ctx;
let make;
let agent;

beforeEach(async () => {
  ctx = await createTestApp();
  make = createFactories(ctx.db);
  agent = await loginAs(ctx.app, await make.admin());
});

afterEach(async () => {
  await ctx.db.destroy();
});

const body = {
  academicYear: '2027-2028',
  type: 'IARNA',
  startDate: '2028-01-10',
  endDate: '2028-02-10',
};

describe('GET /api/sessions', () => {
  it('ambele roluri primesc toate sesiunile, cele mai recente primele, fără paginare', async () => {
    const older = await make.session({
      academicYear: '2025-2026',
      startDate: '2026-01-10',
      endDate: '2026-02-10',
    });
    const newer = await make.session({
      academicYear: '2025-2026',
      type: 'VARA',
      startDate: '2026-06-10',
      endDate: '2026-07-10',
    });
    const profAgent = await loginAs(ctx.app, await make.professor());

    for (const client of [agent, profAgent]) {
      const res = await client.get('/api/sessions').expect(200);
      expect(Object.keys(res.body)).toEqual(['items']);
      expect(res.body.items).toEqual([
        {
          id: newer.id,
          code: '2025-2026-VARA',
          academicYear: '2025-2026',
          type: 'VARA',
          startDate: '2026-06-10',
          endDate: '2026-07-10',
        },
        expect.objectContaining({ id: older.id, code: '2025-2026-IARNA' }),
      ]);
    }
    await agent.get('/api/sessions?page=1').expect(400);
  });
});

describe('POST /api/sessions', () => {
  it('creează sesiunea (201), cu codul calculat pe server', async () => {
    const res = await agent.post('/api/sessions').send(body).expect(201);
    expect(res.body).toMatchObject({ code: '2027-2028-IARNA', type: 'IARNA' });
  });

  it('nu acceptă codul trimis de client', async () => {
    const res = await agent
      .post('/api/sessions')
      .send({ ...body, code: 'ALT-COD' })
      .expect(400);
    expect(detailCodes(res)).toEqual(['code:UNKNOWN_FIELD']);
  });

  it('409 SESSION_CODE_TAKEN pentru același an și tip', async () => {
    await agent.post('/api/sessions').send(body).expect(201);
    const res = await agent
      .post('/api/sessions')
      .send({ ...body, startDate: '2028-01-15' })
      .expect(409);
    expect(res.body.error.code).toBe('SESSION_CODE_TAKEN');
    // Alt tip în același an: altă sesiune.
    await agent
      .post('/api/sessions')
      .send({ ...body, type: 'RESTANTE', startDate: '2028-02-15', endDate: '2028-02-25' })
      .expect(201);
  });

  it('validează anul universitar, tipul și intervalul', async () => {
    const cases = [
      [{ academicYear: '2027-2029' }, 'academicYear:INVALID_VALUE'],
      [{ academicYear: '27-28' }, 'academicYear:INVALID_FORMAT'],
      [{ type: 'TOAMNA' }, 'type:INVALID_VALUE'],
      [{ startDate: '2028-02-30' }, 'startDate:INVALID_FORMAT'],
      [{ endDate: '2028-01-09' }, 'endDate:INVALID_RANGE'],
    ];
    for (const [change, detail] of cases) {
      const res = await agent
        .post('/api/sessions')
        .send({ ...body, ...change })
        .expect(400);
      expect(detailCodes(res)).toEqual([detail]);
    }
    // O sesiune de o zi e validă.
    await agent
      .post('/api/sessions')
      .send({ ...body, endDate: body.startDate })
      .expect(201);
  });
});

describe('PATCH /api/sessions/:id', () => {
  it('schimbă datele unei sesiuni fără note', async () => {
    const session = await make.session({ startDate: '2026-01-10', endDate: '2026-02-10' });
    const res = await agent
      .patch(`/api/sessions/${session.id}`)
      .send({ endDate: '2026-02-15' })
      .expect(200);
    expect(res.body).toMatchObject({ startDate: '2026-01-10', endDate: '2026-02-15' });
  });

  it('409 SESSION_HAS_GRADES după ce sesiunea are note', async () => {
    const session = await make.session({ startDate: '2026-01-10', endDate: '2026-02-10' });
    await make.grade({ sessionId: session.id });

    const res = await agent
      .patch(`/api/sessions/${session.id}`)
      .send({ startDate: '2026-01-05' })
      .expect(409);
    expect(res.body.error.code).toBe('SESSION_HAS_GRADES');
    expect((await ctx.db.models.Session.findByPk(session.id)).startDate).toBe('2026-01-10');

    // Aceleași date nu schimbă nimic, deci nu e conflict.
    await agent
      .patch(`/api/sessions/${session.id}`)
      .send({ startDate: '2026-01-10', endDate: '2026-02-10' })
      .expect(200);
  });

  it('400 dacă intervalul rezultat se inversează; anul și tipul nu se modifică', async () => {
    const session = await make.session({ startDate: '2026-01-10', endDate: '2026-02-10' });
    const inverted = await agent
      .patch(`/api/sessions/${session.id}`)
      .send({ startDate: '2026-03-01' })
      .expect(400);
    expect(detailCodes(inverted)).toEqual(['endDate:INVALID_RANGE']);

    const res = await agent.patch(`/api/sessions/${session.id}`).send({ type: 'VARA' }).expect(400);
    expect(detailCodes(res)).toContain('type:UNKNOWN_FIELD');
  });

  it('404 pentru o sesiune inexistentă', async () => {
    await agent.patch('/api/sessions/9999').send({ endDate: '2026-02-15' }).expect(404);
  });
});
