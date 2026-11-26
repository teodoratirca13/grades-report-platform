// Ține sistemul treaz cât rulează o măsurătoare lungă (benchmark-ul DBP, verificări de încărcare).
//
// De ce: pe un laptop macOS pe baterie, „Idle Sleep” suspendă toate procesele după câteva minute
// fără activitate de la tastatură sau trackpad. O măsurătoare lăsată nesupravegheată primește
// atunci o pauză de minute întregi în mijlocul ei: în verificarea de încărcare din etapa 8, toate
// cele patru „blocaje” ale API-ului au fost exact astfel de pauze (vezi docs/testing.md).
//
// Pe macOS pornește `caffeinate -i -w <pid>`: împiedică Idle Sleep cât trăiește procesul curent și
// se oprește singur când procesul se termină. Pe alte sisteme nu face nimic.
import { spawn } from 'node:child_process';

/** @returns {{ active: boolean, stop: () => void }} */
export function keepAwake({ platform = process.platform, spawnFn = spawn } = {}) {
  if (platform !== 'darwin') return { active: false, stop: () => {} };
  try {
    const child = spawnFn('caffeinate', ['-i', '-w', String(process.pid)], {
      stdio: 'ignore',
    });
    child.on('error', () => {}); // caffeinate lipsă: măsurătoarea continuă, doar fără protecție
    child.unref();
    return { active: true, stop: () => child.kill() };
  } catch {
    return { active: false, stop: () => {} };
  }
}
