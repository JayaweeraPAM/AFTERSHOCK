import * as THREE from 'three';

// Short contextual street chatter, shown as small world-projected speech bubbles (DOM pool).

const LINES = {
  general: ['You hear about the new place on 5th?', 'Rent went up again.', 'I swear this city never sleeps.',
    'Did you catch the game?', 'Traffic was insane today.', 'I need a vacation.', 'Ha! No way.',
    'That\'s what I told him!', 'Coffee first. Then talk.', 'My cousin knows a guy.'],
  reply: ['Seriously?', 'Right?', 'No way.', 'Tell me about it.', 'Mm-hm.', 'For real?', 'Classic.', 'Ha!'],
  rain: ['This rain, man...', 'Forgot my umbrella again.', 'Soaked to the bone.', 'Let\'s get inside.'],
  night: ['Late night, huh?', 'Streets get weird after dark.', 'Neon looks nice tonight.'],
  wanted: ['Hear those sirens?', 'Cops everywhere today.', 'Somebody\'s in trouble.', 'Did you see that car?'],
};

const pick = (a) => a[(Math.random() * a.length) | 0];

export function pickLine(game, reply) {
  if (reply) return pick(LINES.reply);
  const r = Math.random();
  if ((game.wanted?.level || 0) > 0 && r < 0.5) return pick(LINES.wanted);
  if ((game.environment?.rain || 0) > 0.3 && r < 0.45) return pick(LINES.rain);
  const h = game.environment?.hour ?? 12;
  if ((h > 20 || h < 5) && r < 0.3) return pick(LINES.night);
  return pick(LINES.general);
}

const POOL = 6;
const _v = new THREE.Vector3();

export class SpeechBubbles {
  constructor() {
    this.root = document.createElement('div');
    this.root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5;overflow:hidden';
    document.body.appendChild(this.root);
    this.items = [];
    for (let i = 0; i < POOL; i++) {
      const el = document.createElement('div');
      el.style.cssText =
        'position:absolute;left:0;top:0;padding:3px 8px;border-radius:9px;background:rgba(10,12,18,.72);' +
        'color:#eef;font:12px system-ui,sans-serif;white-space:nowrap;transform:translate(-50%,-100%);' +
        'display:none;border:1px solid rgba(255,255,255,.15);will-change:transform';
      this.root.appendChild(el);
      this.items.push({ el, ped: null, t: 0, shown: false });
    }
  }

  say(ped, text) {
    let slot = this.items.find((b) => b.ped === ped) || this.items.find((b) => !b.ped);
    if (!slot) slot = this.items.reduce((a, b) => (a.t < b.t ? a : b));
    slot.ped = ped;
    slot.t = 2.6;
    slot.el.textContent = text;
  }

  clear() {
    for (const b of this.items) {
      b.ped = null;
      b.el.style.display = 'none';
      b.shown = false;
    }
  }

  update(dt, camera) {
    const w = innerWidth;
    const h = innerHeight;
    for (const b of this.items) {
      if (!b.ped) continue;
      b.t -= dt;
      const p = b.ped;
      if (b.t <= 0 || !p.active || p.state !== 'chat') {
        b.ped = null;
        b.el.style.display = 'none';
        b.shown = false;
        continue;
      }
      _v.copy(p.pos);
      _v.y += 2.05;
      const d = _v.distanceTo(camera.position);
      _v.project(camera);
      if (_v.z > 1 || d > 34 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) {
        if (b.shown) b.el.style.display = 'none';
        b.shown = false;
        continue;
      }
      if (!b.shown) b.el.style.display = 'block';
      b.shown = true;
      const x = (_v.x * 0.5 + 0.5) * w;
      const y = (-_v.y * 0.5 + 0.5) * h;
      b.el.style.transform = `translate(${x | 0}px,${y | 0}px) translate(-50%,-100%)`;
      b.el.style.opacity = Math.min(1, b.t * 3, (34 - d) / 8).toFixed(2);
    }
  }
}
