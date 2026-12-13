import './style.css';
import { Game } from './Game.js';

import { loadCharacters } from './characters/CharacterLibrary.js';
import { loadVehicles } from './vehicles/VehicleLibrary.js';
import { registerVehicleTypes } from './vehicles/VehicleModel.js';
import { loadTextureSets } from './world/TextureLibrary.js';

// Rigged character models must be loaded before the player is created.
const boot = document.createElement('div');
boot.id = 'boot';
boot.textContent = 'Loading characters and vehicles…';
document.body.appendChild(boot);

// character + vehicle models must be loaded before the world is created
const progress = [0, 0, 0];
const show = () => (boot.textContent = `Loading characters and vehicles… ${Math.round(((progress[0] + progress[1] + progress[2]) / 3) * 100)}%`);
Promise.all([
  loadCharacters((p) => ((progress[0] = p), show())),
  loadVehicles((p) => ((progress[1] = p), show())),
  loadTextureSets((p) => ((progress[2] = p), show())),
])
  .then(() => {
    registerVehicleTypes();
    boot.remove();
    const game = new Game(document.getElementById('app'));
    // handy for debugging from the console
    window.game = game;

    // Compile every shader up front (in parallel where supported) so nothing pops in after load.
    game.menu.setLoading(true);
    const precompile = game.precompile().catch(() => {});
    precompile.finally(() => {
      game.menu.setLoading(false);
      // performance benchmark: ?bench=1 (see utils/Bench.js)
      const qs = new URLSearchParams(location.search);
      if (qs.has('bench')) import('./utils/Bench.js').then((m) => m.runBench(game));
      else if (qs.has('shot')) import('./utils/Bench.js').then((m) => m.runShot(game));
    });
    game.start();
  })
  .catch((err) => {
    console.error(err);
    boot.textContent = `Could not load models: ${err.message}`;
  });
