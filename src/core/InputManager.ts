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
/** Delta de roda do mouse que equivale a um "passo" de zoom. */
const WHEEL_DELTA = 100;
/** Pixels de abertura/fechamento dos dedos que equivalem a um "passo" de zoom. */
const PINCH_PIXELS_PER_STEP = 80;
/** Teto do impulso de zoom acumulado por leitura (evita saltos após travadas). */
const MAX_ZOOM_IMPULSE = 4;

const GAMEPLAY_CODES: ReadonlySet<string> = new Set(
  (Object.keys(KEY_BINDINGS) as InputAction[])
    .filter((action) => action !== 'pause')
    .flatMap((action) => [...KEY_BINDINGS[action]]),
);

const PAUSE_CODES: ReadonlySet<string> = new Set(KEY_BINDINGS.pause);
const JUMP_CODES: ReadonlySet<string> = new Set(KEY_BINDINGS.jump);
/** Teclas que também disparam tiro no jogo de arena (além do clique/toque). */
const ATTACK_CODES: ReadonlySet<string> = new Set(['KeyF', 'Enter']);
/** Movimento máximo (px) que ainda conta como clique e não como arraste de câmera. */
const CLICK_SLOP = 8;

/**
 * Fonte única de entrada do gameplay.
 *
 * - **Teclado**: WASD / Setas para mover, Espaço para pular, ESC/P para pausar.
 * - **Toque**: a UI (`src/ui/TouchControls.ts`) não implementa movimento — ela emite
 *   `input:move` / `input:jump-request` e o eixo virtual entra exatamente no mesmo
 *   `getMoveAxis()` / `consumeJump()` usado pelo teclado. Nenhuma lógica é duplicada.
 * - **Câmera**: arraste com mouse/dedo sobre `lookSurface` acumula um delta lido por
 *   `consumeLook()` (quem gira a câmera é o `WorldSandbox`). Roda do mouse e pinça de
 *   dois dedos acumulam zoom em `consumeZoom()`.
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
  /** Dedos/botões ativos sobre a superfície da câmera, por `pointerId`. */
  private readonly lookPointers = new Map<number, { x: number; y: number }>();
  /** Abertura atual entre os dois primeiros dedos (px); 0 = sem pinça. */
  private pinchDistance = 0;
  private zoomImpulse = 0;

  private enabled = false;
  private jumpQueued = false;
  /** Tiro enfileirado (edge-triggered) — consumido pelo jogo de arena. */
  private attackQueued = false;
  /** Onde e quando o ponteiro desceu, para separar clique (tiro) de arraste (câmera). */
  private pressStart: { x: number; y: number } | null = null;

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
    surface?.addEventListener('wheel', this.onWheel, { passive: false });

    // Toque → mesma lógica. A UI só publica intenção; o estado vive aqui.
    this.unsubscribers.push(
      bus.on('input:move', (axis) => this.setVirtualMove(axis.x, axis.y)),
      bus.on('input:jump-request', () => this.requestJump()),
      bus.on('input:attack-request', () => this.requestAttack()),
    );
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.reset();
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** true quando a superfície de câmera está sendo tocada/arrastada. */
  get isLooking(): boolean {
    return this.lookPointers.size > 0;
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
   * Tiro: `true` uma única vez por pedido (clique/toque curto, tecla F/Enter ou botão
   * de toque da HUD). Vale só para o jogo de arena; o mundo livre ignora.
   */
  consumeAttack(): boolean {
    const queued = this.attackQueued;
    this.attackQueued = false;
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

  /**
   * Consome o impulso de zoom acumulado (roda do mouse e pinça de dois dedos).
   * Positivo = aproximar, negativo = afastar. Zera após a leitura.
   */
  consumeZoom(): number {
    const impulse = Math.min(Math.max(this.zoomImpulse, -MAX_ZOOM_IMPULSE), MAX_ZOOM_IMPULSE);
    this.zoomImpulse = 0;
    return impulse;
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
    surface?.removeEventListener('wheel', this.onWheel);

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
    else if (ATTACK_CODES.has(event.code) && !event.repeat) this.queueAttack();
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

  private requestAttack(): void {
    if (!this.enabled) return;
    this.queueAttack();
  }

  /** Ponto único de disparo do tiro (clique, tecla e toque passam por aqui). */
  private queueAttack(): void {
    this.attackQueued = true;
  }

  /** Ponto único de disparo do pulo (teclado e toque passam por aqui). */
  private queueJump(): void {
    this.jumpQueued = true;
    this.bus.emit('input:jump');
  }

  /* ------------------------------- câmera -------------------------------- */

  private readonly onPointerDown = (event: PointerEvent): void => {
    const surface = this.lookSurface;
    if (!this.enabled || !surface) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (this.lookPointers.has(event.pointerId)) return;

    this.lookPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.lookPointers.size === 1) this.pressStart = { x: event.clientX, y: event.clientY };
    surface.setPointerCapture(event.pointerId);

    // Dois dedos = pinça (zoom); a órbita fica pausada enquanto durar.
    if (this.lookPointers.size === 2) this.pinchDistance = this.currentPinchDistance();

    event.preventDefault();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const previous = this.lookPointers.get(event.pointerId);
    if (!previous) return;

    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    this.lookPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (this.lookPointers.size >= 2) {
      // Pinça: abrir os dedos aproxima a câmera, fechar afasta.
      const distance = this.currentPinchDistance();
      if (this.pinchDistance > 0 && distance > 0) {
        this.zoomImpulse += (distance - this.pinchDistance) / PINCH_PIXELS_PER_STEP;
      }
      this.pinchDistance = distance;
      return;
    }

    // Um dedo/mouse: arrastar para a direita gira o olhar para a direita;
    // arrastar para cima sobe a câmera.
    this.lookDelta.yaw -= dx * this.lookSensitivity;
    this.lookDelta.pitch -= dy * this.lookSensitivity;
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const start = this.pressStart;
    this.pressStart = null;
    if (!this.lookPointers.delete(event.pointerId)) return;

    // Clique/toque praticamente sem arraste = tiro (arraste continua sendo câmera).
    if (this.enabled && start && this.lookPointers.size === 0) {
      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
      if (moved <= CLICK_SLOP) this.queueAttack();
    }
    const surface = this.lookSurface;
    if (surface?.hasPointerCapture(event.pointerId)) surface.releasePointerCapture(event.pointerId);

    // Volta de pinça para um dedo: reinicia a órbita sem "salto" (a posição já é a atual).
    this.pinchDistance = this.lookPointers.size >= 2 ? this.currentPinchDistance() : 0;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.enabled) return;
    event.preventDefault();
    // Roda para cima (deltaY negativo) aproxima.
    const steps = -event.deltaY / (event.deltaMode === 1 ? 3 : WHEEL_DELTA);
    this.zoomImpulse += Math.min(Math.max(steps, -3), 3);
  };

  /** Abertura entre os dois primeiros dedos na superfície (px); 0 se não houver par. */
  private currentPinchDistance(): number {
    const positions = [...this.lookPointers.values()];
    const first = positions[0];
    const second = positions[1];
    if (!first || !second) return 0;
    return Math.hypot(first.x - second.x, first.y - second.y);
  }

  private releaseLook(): void {
    const surface = this.lookSurface;
    for (const pointerId of this.lookPointers.keys()) {
      if (surface?.hasPointerCapture(pointerId)) surface.releasePointerCapture(pointerId);
    }
    this.lookPointers.clear();
    this.pinchDistance = 0;
  }

  /* -------------------------------- reset -------------------------------- */

  private readonly reset = (): void => {
    this.pressed.clear();
    this.jumpQueued = false;
    this.attackQueued = false;
    this.pressStart = null;
    this.virtualAxis = { x: 0, y: 0 };
    this.lookDelta.yaw = 0;
    this.lookDelta.pitch = 0;
    this.zoomImpulse = 0;
    this.pinchDistance = 0;
    this.releaseLook();
  };
}
