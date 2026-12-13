// Multiplayer text chat. Only active while connected to a room.
//   Enter  -> open the chat box (releases the mouse; the game keeps running, player input is held)
//   Enter  -> send the line and close     Esc -> close without sending
// Messages fade out after a while; opening the box shows the recent history again.

const MAX_LINES = 40;
const FADE_AFTER = 10000; // ms a line stays visible while the box is closed

export class Chat {
  constructor(game, mp) {
    this.game = game;
    this.mp = mp;
    this.open = false;

    const el = (this.el = document.createElement('div'));
    el.id = 'chat';
    el.innerHTML = '<div class="chat-log"></div><div class="chat-hint"><b>Enter</b> to chat</div><input class="chat-input" maxlength="160" placeholder="Say something… (Enter to send, Esc to close)" autocomplete="off" spellcheck="false">';
    document.body.appendChild(el);
    this.log = el.querySelector('.chat-log');
    this.input = el.querySelector('.chat-input');
    this.hint = el.querySelector('.chat-hint');
    el.style.display = 'none';

    // capture phase: while the box is open, no key reaches the game, the menu or the phone panel
    window.addEventListener('keydown', (e) => this._onKey(e), true);
    // clicking back into the game closes the box
    game.renderer.domElement.addEventListener('mousedown', () => this.open && this.close(), true);
  }

  get available() {
    const g = this.game;
    return this.mp.online && !g.paused && !g.menu?.visible && !g.bigmap?.open && !g.player?.dead;
  }

  _onKey(e) {
    if (this.open) {
      e.stopImmediatePropagation();
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        this.send(this.input.value);
        this.close();
      } else if (e.code === 'Escape') {
        e.preventDefault();
        this.close();
      }
      return;
    }
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat && this.available) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.openBox();
    }
  }

  openBox() {
    this.open = true;
    this.el.style.display = '';
    this.el.classList.add('open');
    const inp = this.game.input;
    inp.down.clear(); // stop running / shooting while typing
    inp.mouseDown.clear();
    this.game.chatOpen = true; // Game's pointer-unlock handler must not pause for this
    if (document.pointerLockElement) document.exitPointerLock?.();
    this.input.value = '';
    this.input.focus();
    this._refresh();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.el.classList.remove('open');
    this.input.blur();
    this.game.chatOpen = false;
    // Enter/Esc is a user gesture, so the mouse can be captured again right away
    if (!this.game.paused) {
      const p = this.game.renderer.domElement.requestPointerLock?.();
      if (p && p.catch) p.catch(() => {});
    }
    this._refresh();
  }

  send(raw) {
    const text = String(raw || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160);
    if (!text) return;
    this.mp._send({ t: 'chat', text });
    this.add(this.mp.myName || 'You', text, true);
  }

  add(name, text, self = false) {
    const line = document.createElement('div');
    line.className = 'chat-line' + (self ? ' self' : '');
    const n = document.createElement('b');
    n.textContent = name + ': ';
    line.append(n, document.createTextNode(text)); // textContent only: never HTML from other players
    line.dataset.t = Date.now();
    this.log.appendChild(line);
    while (this.log.children.length > MAX_LINES) this.log.firstChild.remove();
    this.log.scrollTop = this.log.scrollHeight;
    this._refresh();
  }

  system(text) {
    const line = document.createElement('div');
    line.className = 'chat-line sys';
    line.textContent = text;
    line.dataset.t = Date.now();
    this.log.appendChild(line);
    while (this.log.children.length > MAX_LINES) this.log.firstChild.remove();
    this._refresh();
  }

  // called every frame by Multiplayer.update and on changes: fades old lines, hides when offline
  _refresh() {
    if (!this.mp.online) {
      if (this.open) this.close();
      this.el.style.display = 'none';
      return;
    }
    const now = Date.now();
    let any = false;
    for (const l of this.log.children) {
      const vis = this.open || now - l.dataset.t < FADE_AFTER;
      l.classList.toggle('hidden', !vis);
      any ||= vis;
    }
    // the 'Enter to chat' hint stays up while connected (hidden while typing or when the box can't open)
    const hint = !this.open && this.available;
    this.hint.style.display = hint ? '' : 'none';
    this.el.style.display = this.open || any || hint ? '' : 'none';
    if (this.open) this.log.scrollTop = this.log.scrollHeight;
  }

  update() {
    if (this.open && !this.available) this.close();
    this._refresh();
  }

  clear() {
    this.log.textContent = '';
    this._refresh();
  }
}
