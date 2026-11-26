// Punctele de intrare (server, worker, scripturi) folosesc loadConfigOrExit: cu o configurație
// invalidă, procesul se oprește cu cod 1 și cu lista problemelor, nu cu o eroare ciudată mai târziu
// (capcana C20).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfigOrExit } from '../../src/config/index.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

class ExitCalled extends Error {}

describe('loadConfigOrExit', () => {
  it('cu o configurație validă întoarce configurația', () => {
    vi.stubEnv('JWT_SECRET', 'y'.repeat(32));
    expect(loadConfigOrExit().auth.jwtSecret).toBe('y'.repeat(32));
  });

  it('cu o configurație invalidă afișează problemele și oprește procesul cu cod 1', () => {
    vi.stubEnv('JWT_SECRET', 'scurt');
    vi.stubEnv('PORT', 'abc');
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new ExitCalled(String(code));
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => loadConfigOrExit()).toThrow(ExitCalled);
    expect(exit).toHaveBeenCalledWith(1);
    const message = error.mock.calls[0][0];
    expect(message).toMatch(/JWT_SECRET: .*32/);
    expect(message).toMatch(/PORT:/);
    expect(message).toContain('.env.example');
  });
});
