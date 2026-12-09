import type { EventBus } from './EventBus';

/** Qualquer sistema que avança no tempo. `dt` em segundos. */
export interface Updatable {
  update(dt: number, elapsed: number): void;
}

export type RenderCallback = (dt: number) => void;

export interface GameLoopOptions {
  /** Teto de `deltaTime` (s). Evita "teleportes" após troca de aba ou travadas. */
  maxDelta?: number;
}

/**
 * Loop principal baseado em requestAnimationFrame com deltaTime variável (limitado).
 *
 * Ordem por quadro:
 *  1. sistemas registrados (`addSystem`) — somente se não pausado
 *  2. evento `loop:tick`                  — somente se não pausado
 *  3. callback de render                  — sempre (a cena continua visível na pausa)
 */
export class GameLoop {
  private readonly systems: Updatable[] = [];
  private readonly maxDelta: number;
  private renderCallback: RenderCallback | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private elapsedTime = 0;
  private paused = false;

  constructor(
    private readonly bus: EventBus,
    options: GameLoopOptions = {},
  ) {
    this.maxDelta = options.maxDelta ?? 0.1;
  }

  /** Registra um sistema. Retorna função para removê-lo. */
  addSystem(system: Updatable): () => void {
    this.systems.push(system);
    return () => {
      const index = this.systems.indexOf(system);
      if (index >= 0) this.systems.splice(index, 1);
    };
  }

  setRenderer(callback: RenderCallback): void {
    this.renderCallback = callback;
  }

  start(): void {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  stop(): void {
    if (this.rafId === null) return;
    cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get isRunning(): boolean {
    return this.rafId !== null;
  }

  /** Tempo de simulação acumulado (s); não avança durante a pausa. */
  get elapsed(): number {
    return this.elapsedTime;
  }

  private readonly frame = (now: number): void => {
    this.rafId = requestAnimationFrame(this.frame);

    const rawDelta = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDelta, 0), this.maxDelta);

    if (!this.paused) {
      this.elapsedTime += dt;
      for (const system of this.systems) {
        system.update(dt, this.elapsedTime);
      }
      this.bus.emit('loop:tick', { dt, elapsed: this.elapsedTime });
    }

    this.renderCallback?.(this.paused ? 0 : dt);
  };
}
