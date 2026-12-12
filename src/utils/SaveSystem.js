// Save/load game progress in localStorage.
const KEY = 'streetline.save.v1';

export function hasSave() {
  try {
    return !!localStorage.getItem(KEY);
  } catch {
    return false;
  }
}

export function readSave() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function writeSave(game) {
  const p = game.player;
  // save where the player stands (or next to their car)
  const pos = p.position;
  const data = {
    version: 1,
    savedAt: Date.now(),
    money: game.money,
    health: Math.max(1, Math.round(p.health)),
    armor: Math.round(p.armor),
    weapon: game.weapons.current,
    ammo: JSON.parse(JSON.stringify(game.weapons.ammo)),
    pos: [pos.x, Math.max(0.4, pos.y + 0.3), pos.z],
    facing: p.facing,
    hour: game.environment.hour,
    missions: [...game.missions.completed],
    stats: game.stats,
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function applySave(game, data) {
  if (!data) return false;
  const p = game.player;
  game.missions.fail('');
  if (p.vehicle) p.exitVehicle();
  game.wanted.clear();
  game.money = data.money ?? 500;
  p.revive({ x: data.pos[0], y: data.pos[1], z: data.pos[2] }, data.facing || 0);
  p.health = Math.min(p.maxHealth, data.health ?? 100);
  p.armor = data.armor ?? 0;
  if (data.ammo) for (const [k, v] of Object.entries(data.ammo)) if (game.weapons.ammo[k]) Object.assign(game.weapons.ammo[k], v);
  if (data.weapon) game.weapons.select(data.weapon);
  if (typeof data.hour === 'number') game.environment.hour = data.hour;
  game.missions.completed = new Set(data.missions || []);
  game.stats = { ...game.stats, ...(data.stats || {}) };
  game.cameraController.yaw = (data.facing || 0) + Math.PI;
  game.cameraController.smoothTarget = null;
  game.environment.refreshEnvironment();
  return true;
}
