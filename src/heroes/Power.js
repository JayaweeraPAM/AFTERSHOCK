// Base for a hero's power set: cooldown bookkeeping shared by Flyer / Swinger / Storm.
export class Power {
  constructor(hero) {
    this.h = hero;
    this.cd = {};
    this.maxCd = {};
  }

  cool(dt) {
    for (const k in this.cd) this.cd[k] = Math.max(0, this.cd[k] - dt);
  }

  // true (and starts the cooldown) when the ability is ready
  use(name, seconds) {
    if ((this.cd[name] || 0) > 0) return false;
    this.cd[name] = seconds;
    this.maxCd[name] = seconds;
    return true;
  }

  // 0 = ready … 1 = just used (for the HUD rings)
  cooldown(name) {
    const m = this.maxCd[name];
    return m ? (this.cd[name] || 0) / m : 0;
  }

  reset() {}

  // HUD ability list: [{ key, label, cd }]
  abilities() {
    return [];
  }
}
