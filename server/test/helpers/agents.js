// Agenți supertest autentificați (cookie-ul `token` păstrat între cereri).
import request from 'supertest';
import { TEST_PASSWORD } from './factories.js';

/** Un agent logat ca `user` (creat cu factories, deci cu parola TEST_PASSWORD). */
export async function loginAs(app, user, password = TEST_PASSWORD) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
  return agent;
}

/** `details` dintr-un răspuns de eroare, ca perechi `field:code` (ușor de comparat în teste). */
export const detailCodes = (res) =>
  (res.body.error?.details ?? []).map((detail) => `${detail.field}:${detail.code}`);
