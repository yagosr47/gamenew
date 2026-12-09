import type { EventBus } from './EventBus';

/** Mapeamento ação → teclas (KeyboardEvent.code, independe do layout do teclado). */
export const KEY_BINDINGS = {
  forward: ['KeyW', 'ArrowUp'],
  backward: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  pause: ['Escape', 'KeyP'],
} as const satisfies Record<string, readonly string[]>;

export type InputAction = keyof typeof KEY_BINDINGS;

/** Eixo de movimento normalizado. x: +direita, y: +frente. */
export interface MoveAxis {
  x: number;
  y: number;
}

const GAMEPLAY_CODES: ReadonlySet<string> = new Set(
  (Object.keys(KEY_BINDINGS) as InputAction[])
    .filter((action) => action !== 'pause')
    .flatMap((action) => [...KEY_BINDINGS[action]]),
);

const PAUSE_CODES: ReadonlySet<string> = new Set(KEY_BINDINGS.pause);
const JUMP_CODES: ReadonlySet<string> = new Set(KEY_BINDINGS.jump);

/**
 * Teclado: WASD / Setas para mover, Espaço para pular, ESC/P para pausar.
 *
 * - Enquanto desabilitado (menu/pausa), ignora teclas de gameplay e não bloqueia a página.
 * - O pulo é "edge-triggered": `consumeJump()` devolve true uma única vez por toque.
 * - Ao perder o foco da janela, todas as teclas são liberadas (evita personagem "preso" andando).
 */
export class InputManager {
  private readonly pressed = new Set<string>();
  private enabled = false;
  private jumpQueued = false;

  constructor(
    private readonly bus: EventBus,
    private readonly target: Window = window,
  ) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.reset);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.reset();
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  isDown(action: InputAction): boolean {
    return KEY_BINDINGS[action].some((code) => this.pressed.has(code));
  }

  getMoveAxis(): MoveAxis {
    const x = Number(this.isDown('right')) - Number(this.isDown('left'));
    const y = Number(this.isDown('forward')) - Number(this.isDown('backward'));
    const length = Math.hypot(x, y);
    return length > 0 ? { x: x / length, y: y / length } : { x: 0, y: 0 };
  }

  /** Retorna true se houve um toque de pulo desde a última chamada. */
  consumeJump(): boolean {
    const queued = this.jumpQueued;
    this.jumpQueued = false;
    return queued;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.reset);
    this.reset();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (PAUSE_CODES.has(event.code)) {
      if (!event.repeat) this.bus.emit('input:pause-toggle');
      return;
    }
    if (!this.enabled || !GAMEPLAY_CODES.has(event.code)) return;

    event.preventDefault(); // impede rolagem da página com Espaço/Setas
    this.pressed.add(event.code);

    if (JUMP_CODES.has(event.code) && !event.repeat) {
      this.jumpQueued = true;
      this.bus.emit('input:jump');
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.pressed.delete(event.code);
  };

  private readonly reset = (): void => {
    this.pressed.clear();
    this.jumpQueued = false;
  };
}
