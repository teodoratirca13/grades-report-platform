import { createServer } from './server.js';
import { loadConfigOrExit } from '../server/src/config/index.js';

const config = loadConfigOrExit();
createServer().listen(config.notify.mockPort, () => {
  console.log(`Simulatorul de notificări ascultă pe portul ${config.notify.mockPort}.`);
});
