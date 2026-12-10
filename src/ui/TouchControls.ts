import type { EventBus, GameState } from '../core/EventBus';

/**
 * Controles de toque (joystick + pulo) para celular/APK.
 *
 * Zona compartilhada (`src/ui/**`): a **parte visual** do joystick é DOM e pertence à UI,
 * mas a **leitura** de entrada continua sendo do core. Este módulo não guarda estado de
 * jogo: ele apenas traduz gestos em `input:move` / `input:jump-request`, que o
 * `InputManager` consome exatamente como se fossem teclado.
 */

/** Zona morta do joystick (fração do raio) — evita andar sem querer. */
const DEAD_ZONE = 0.18;
/** Casas decimais do eixo publicado (reduz eventos redundantes). */
const AXIS_PRECISION = 3;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  children: Array<Node | string> = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

function round(value: number): number {
  const factor = 10 ** AXIS_PRECISION;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded; // normaliza -0 → 0
}

export class TouchControls {
  /**
   * Dispositivo de toque (ou `?touch` na URL, para depurar no desktop).
   * `force` ignora a detecção e sempre cria os controles.
   */
  static isSupported(force = false): boolean {
    if (force) return true;
    const query = new URLSearchParams(window.location.search);
    if (query.has('touch')) return true;
    const coarsePointer = window.matchMedia('(any-pointer: coarse)').matches;
    return coarsePointer || navigator.maxTouchPoints > 0;
  }

  private readonly root: HTMLElement;
  private readonly stick: HTMLElement;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly jumpButton: HTMLButtonElement;
  private readonly unsubscribers: Array<() => void> = [];

  private stickPointerId: number | null = null;
  private axisX = 0;
  private axisY = 0;

  constructor(container: HTMLElement, private readonly bus: EventBus) {
    this.base = el('div', { class: 'touch-stick__base' });
    this.knob = el('div', { class: 'touch-stick__knob' });
    this.base.append(this.knob);

    this.stick = el('div', { class: 'touch-stick', role: 'presentation' }, [this.base]);
    this.jumpButton = el('button', { class: 'touch-jump', type: 'button', 'aria-label': 'Pular' }, [
      el('span', {}, ['Pular']),
    ]);
    this.root = el('div', { class: 'touch-controls' }, [this.stick, this.jumpButton]);

    this.stick.addEventListener('pointerdown', this.onStickDown);
    this.stick.addEventListener('pointermove', this.onStickMove);
    this.stick.addEventListener('pointerup', this.onStickUp);
    this.stick.addEventListener('pointercancel', this.onStickUp);
    this.stick.addEventListener('lostpointercapture', this.onStickUp);
    this.jumpButton.addEventListener('pointerdown', this.onJumpDown);
    this.jumpButton.addEventListener('pointerup', this.onJumpUp);
    this.jumpButton.addEventListener('pointercancel', this.onJumpUp);
    this.jumpButton.addEventListener('pointerleave', this.onJumpUp);

    // Pausa/menu com o dedo no joystick: solta o eixo para não "andar sozinho" ao voltar.
    this.unsubscribers.push(this.bus.on('game:state', ({ state }) => this.onGameState(state)));

    container.append(this.root);
  }

  dispose(): void {
    for (const off of this.unsubscribers.splice(0)) off();
    this.resetStick();
    this.root.remove();
  }

  /* ------------------------------------------------------------------ */

  private onGameState(state: GameState): void {
    if (state !== 'playing') {
      this.resetStick();
      this.setJumpPressed(false);
    }
  }

  private readonly onStickDown = (event: PointerEvent): void => {
    if (this.stickPointerId !== null) return;
    this.stickPointerId = event.pointerId;
    this.stick.setPointerCapture(event.pointerId);
    this.root.dataset.active = 'true';
    event.preventDefault();
    this.updateFromPointer(event);
  };

  private readonly onStickMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointerId) return;
    event.preventDefault();
    this.updateFromPointer(event);
  };

  private readonly onStickUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointerId) return;
    this.resetStick();
  };

  private readonly onJumpDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.setJumpPressed(true);
    this.bus.emit('input:jump-request');
  };

  private readonly onJumpUp = (): void => {
    this.setJumpPressed(false);
  };

  /** Traduz a posição do dedo em eixo normalizado (-1..1) e desloca o "botão" do stick. */
  private updateFromPointer(event: PointerEvent): void {
    const rect = this.base.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const radius = Math.min(rect.width, rect.height) / 2;
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    const distance = Math.hypot(dx, dy);
    const clamped = distance > radius ? radius / distance : 1;

    this.knob.style.transform = `translate(${dx * clamped}px, ${dy * clamped}px)`;

    // Tela: para cima é "frente" (+y no eixo do jogo).
    const rawX = (dx * clamped) / radius;
    const rawY = -(dy * clamped) / radius;
    const length = Math.hypot(rawX, rawY);

    let x = 0;
    let y = 0;
    if (length > DEAD_ZONE) {
      // Remapeia a zona morta: 0 na borda dela, 1 na borda do stick (curso total).
      const magnitude = Math.min((length - DEAD_ZONE) / (1 - DEAD_ZONE), 1);
      const inverse = magnitude / length;
      x = rawX * inverse;
      y = rawY * inverse;
    }
    this.publishAxis(x, y);
  }

  private publishAxis(x: number, y: number): void {
    const roundedX = round(x);
    const roundedY = round(y);
    if (roundedX === this.axisX && roundedY === this.axisY) return;
    this.axisX = roundedX;
    this.axisY = roundedY;
    this.bus.emit('input:move', { x: roundedX, y: roundedY });
  }

  private resetStick(): void {
    this.stickPointerId = null;
    delete this.root.dataset.active;
    this.knob.style.transform = '';
    this.publishAxis(0, 0);
  }

  private setJumpPressed(pressed: boolean): void {
    if (pressed) this.jumpButton.dataset.pressed = 'true';
    else delete this.jumpButton.dataset.pressed;
  }
}
