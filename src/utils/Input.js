// Keyboard + mouse state. Call endFrame() once per frame after all systems read input.

const BLOCK_DEFAULT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']);

export class Input {
  constructor(dom) {
    this.dom = dom;
    this.down = new Set();
    this.pressed = new Set();
    this.mouseDown = new Set();
    this.mousePressed = new Set();
    // phone controller (RemoteControl): held keys / mouse buttons and analog axes
    this.remoteDown = new Set();
    this.remoteMouse = new Set();
    this.analog = null;
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
    this.locked = false;

    window.addEventListener('keydown', (e) => {
      if (!this.down.has(e.code)) this.pressed.add(e.code);
      this.down.add(e.code);
      if (BLOCK_DEFAULT.has(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => {
      this.down.clear();
      this.mouseDown.clear();
    });

    dom.addEventListener('mousedown', (e) => {
      if (!this.locked) {
        // first click only captures the mouse (doesn't fire a weapon)
        const p = dom.requestPointerLock?.();
        if (p && p.catch) p.catch(() => {});
        if (e.button !== 0 || !this.allowUnlockedClicks) return;
      }
      if (!this.mouseDown.has(e.button)) this.mousePressed.add(e.button);
      this.mouseDown.add(e.button);
    });
    window.addEventListener('mouseup', (e) => this.mouseDown.delete(e.button));
    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === dom;
      if (was && !this.locked) this.onUnlock?.();
    });

    window.addEventListener('mousemove', (e) => {
      // Look with captured mouse, or by dragging when not captured.
      if (this.locked || e.buttons & 1) {
        this.mouseDX += e.movementX || 0;
        this.mouseDY += e.movementY || 0;
      }
    });
    dom.addEventListener('wheel', (e) => { this.wheel += e.deltaY; }, { passive: true });
  }

  isDown(code) { return this.down.has(code) || this.remoteDown.has(code); }
  wasPressed(code) { return this.pressed.has(code); }
  isMouseDown(btn = 0) { return this.mouseDown.has(btn) || this.remoteMouse.has(btn); }
  wasMousePressed(btn = 0) { return this.mousePressed.has(btn); }

  axis(neg, pos) {
    return (this.isDown(pos) ? 1 : 0) - (this.isDown(neg) ? 1 : 0);
  }

  endFrame() {
    this.pressed.clear();
    this.mousePressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
  }
}
