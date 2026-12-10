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

/** Eixo de movimento normalizado. x: +direita, y: +frente. Magnitude ≤ 1. */
export interface MoveAxis {
  x: number;
  y: number;
}

/** Delta de câmera acumulado desde a última leitura (`consumeLook`). Radianos. */
export interface LookDelta {
  yaw: number;
  pitch: number;
}

export interface InputManagerOptions {
  /** Alvo dos eventos de teclado. Padrão: `window`. */
  keyboardTarget?: Window;
  /**
   * Superfície que recebe o arraste para girar a câmera (normalmente o canvas do jogo).
   * Sem ela, só a câmera automática do menu funciona.
   */
  lookSurface?: HTMLElement | null;
  /** Sensibilidade do arraste, em radianos por pixel. Padrão: 0.005. */
  lookSensitivity?: number;
}

const DEFAULT_LOOK_SENSITIVITY = 0.005;

const GAMEPLAY_CODES: ReadonlySet<string> = new Set(
  (Object.keys(KEY_BINDINGS) as InputAction[])
    .filter((action) => action !== 'pause')
    .flatMap((action) => [...KEY_BINDINGS[action]]),
);

const PAUSE_CODES: ReadonlySet<string> = new Set(KEY_BINDINGS.pause);
const JUMP_CODES: ReadonlySet<string> = new Set(KEY_BINDINGS.jump);

/**
 * Fonte única de entrada do gameplay.
 *
 * - **Teclado**: WASD / Setas para mover, Espaço para pular, ESC/P para pausar.
 * - **Toque**: a UI (`src/ui/TouchControls.ts`) não implementa movimento — ela emite
 *   `input:move` / `input:jump-request` e o eixo virtual entra exatamente no mesmo
 *   `getMoveAxis()` / `consumeJump()` usado pelo teclado. Nenhuma lógica é duplicada.
 * - **Câmera**: arraste com mouse/dedo sobre `lookSurface` acumula um delta lido por
 *   `consumeLook()` (quem gira a câmera é o `WorldSandbox`).
 *
 * - Enquanto desabilitado (menu/pausa), ignora entradas de gameplay e não bloqueia a página.
 * - O pulo é "edge-triggered": `consumeJump()` devolve true uma única vez por toque.
 * - Ao perder o foco da janela, tudo é liberado (evita personagem "preso" andando).
 */
export class InputManager {
  private readonly pressed = new Set<string>();
  private readonly keyboardTarget: Window;
  private readonly lookSurface: HTMLElement | null;
  private readonly lookSensitivity: number;
  private readonly unsubscribers: Array<() => void> = [];

  private virtualAxis: MoveAxis = { x: 0, y: 0 };
  private readonly lookDelta: LookDelta = { yaw: 0, pitch: 0 };
  private lookPointerId: number | null = null;
  private lookPointerX = 0;
  private lookPointerY = 0;

  private enabled = false;
  private jumpQueued = false;

  constructor(
    private readonly bus: EventBus,
    options: InputManagerOptions = {},
  ) {
    this.keyboardTarget = options.keyboardTarget ?? window;
    this.lookSurface = options.lookSurface ?? null;
    this.lookSensitivity = options.lookSensitivity ?? DEFAULT_LOOK_SENSITIVITY;

    this.keyboardTarget.addEventListener('keydown', this.onKeyDown);
    this.keyboardTarget.addEventListener('keyup', this.onKeyUp);
    this.keyboardTarget.addEventListener('blur', this.reset);

    const surface = this.lookSurface;
    surface?.addEventListener('pointerdown', this.onPointerDown);
    surface?.addEventListener('pointermove', this.onPointerMove);
    surface?.addEventListener('pointerup', this.onPointerUp);
    surface?.addEventListener('pointercancel', this.onPointerUp);
    surface?.addEventListener('lostpointercapture', this.onPointerUp);

    // Toque → mesma lógica. A UI só publica intenção; o estado vive aqui.
    this.unsubscribers.push(
      bus.on('input:move', (axis) => this.setVirtualMove(axis.x, axis.y)),
      bus.on('input:jump-request', () => this.requestJump()),
    );
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.reset();
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** true quando a superfície de câmera está sendo arrastada. */
  get isLooking(): boolean {
    return this.lookPointerId !== null;
  }

  isDown(action: InputAction): boolean {
    return KEY_BINDINGS[action].some((code) => this.pressed.has(code));
  }

  /**
   * Eixo de movimento combinado (teclado OU joystick virtual), com magnitude ≤ 1.
   * Teclado tem prioridade quando há tecla pressionada.
   */
  getMoveAxis(): MoveAxis {
    const x = Number(this.isDown('right')) - Number(this.isDown('left'));
    const y = Number(this.isDown('forward')) - Number(this.isDown('backward'));
    const length = Math.hypot(x, y);
    if (length > 0) return { x: x / length, y: y / length };

    const { x: vx, y: vy } = this.virtualAxis;
    const virtualLength = Math.hypot(vx, vy);
    return virtualLength > 0 ? { x: vx, y: vy } : { x: 0, y: 0 };
  }

  /** Retorna true se houve um toque de pulo desde a última chamada. */
  consumeJump(): boolean {
    const queued = this.jumpQueued;
    this.jumpQueued = false;
    return queued;
  }

  /**
   * Consome o arraste acumulado desde a última chamada (radianos) e zera o acumulador.
   * Recebe um objeto de saída para não alocar a cada quadro.
   */
  consumeLook(out: LookDelta): LookDelta {
    out.yaw = this.lookDelta.yaw;
    out.pitch = this.lookDelta.pitch;
    this.lookDelta.yaw = 0;
    this.lookDelta.pitch = 0;
    return out;
  }

  dispose(): void {
    this.keyboardTarget.removeEventListener('keydown', this.onKeyDown);
    this.keyboardTarget.removeEventListener('keyup', this.onKeyUp);
    this.keyboardTarget.removeEventListener('blur', this.reset);

    const surface = this.lookSurface;
    surface?.removeEventListener('pointerdown', this.onPointerDown);
    surface?.removeEventListener('pointermove', this.onPointerMove);
    surface?.removeEventListener('pointerup', this.onPointerUp);
    surface?.removeEventListener('pointercancel', this.onPointerUp);
    surface?.removeEventListener('lostpointercapture', this.onPointerUp);

    for (const off of this.unsubscribers.splice(0)) off();
    this.releaseLook();
    this.reset();
  }

  /* ------------------------------- teclado ------------------------------- */

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (PAUSE_CODES.has(event.code)) {
      if (!event.repeat) this.bus.emit('input:pause-toggle');
      return;
    }
    if (!this.enabled || !GAMEPLAY_CODES.has(event.code)) return;

    event.preventDefault(); // impede rolagem da página com Espaço/Setas
    this.pressed.add(event.code);

    if (JUMP_CODES.has(event.code) && !event.repeat) this.queueJump();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.pressed.delete(event.code);
  };

  /* -------------------------- toque / joystick --------------------------- */

  private setVirtualMove(x: number, y: number): void {
    if (!this.enabled) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;

    const length = Math.hypot(x, y);
    if (length > 1) {
      this.virtualAxis = { x: x / length, y: y / length };
      return;
    }
    this.virtualAxis = length > 0 ? { x, y } : { x: 0, y: 0 };
  }

  private requestJump(): void {
    if (!this.enabled) return;
    this.queueJump();
  }

  /** Ponto único de disparo do pulo (teclado e toque passam por aqui). */
  private queueJump(): void {
    this.jumpQueued = true;
    this.bus.emit('input:jump');
  }

  /* ------------------------------- câmera -------------------------------- */

  private readonly onPointerDown = (event: PointerEvent): void => {
    const surface = this.lookSurface;
    if (!this.enabled || !surface || this.lookPointerId !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    this.lookPointerId = event.pointerId;
    this.lookPointerX = event.clientX;
    this.lookPointerY = event.clientY;
    surface.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.lookPointerId) return;

    const dx = event.clientX - this.lookPointerX;
    const dy = event.clientY - this.lookPointerY;
    this.lookPointerX = event.clientX;
    this.lookPointerY = event.clientY;

    // Arrastar para a direita gira o olhar para a direita; arrastar para cima sobe a câmera.
    this.lookDelta.yaw -= dx * this.lookSensitivity;
    this.lookDelta.pitch -= dy * this.lookSensitivity;
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.lookPointerId) return;
    this.lookPointerId = null;
    const surface = this.lookSurface;
    if (surface?.hasPointerCapture(event.pointerId)) surface.releasePointerCapture(event.pointerId);
  };

  private releaseLook(): void {
    const id = this.lookPointerId;
    this.lookPointerId = null;
    if (id === null) return;
    const surface = this.lookSurface;
    if (surface?.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }

  /* -------------------------------- reset -------------------------------- */

  private readonly reset = (): void => {
    this.pressed.clear();
    this.jumpQueued = false;
    this.virtualAxis = { x: 0, y: 0 };
    this.lookDelta.yaw = 0;
    this.lookDelta.pitch = 0;
    this.releaseLook();
  };
}
