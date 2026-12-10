import { Vector3 } from 'three';
import type { CollisionWorld } from './CollisionWorld';
import type { Entity } from './Entity';
import type { EntityManager } from './EntityManager';
import type { LocomotionState } from './EventBus';
import type { Updatable } from './GameLoop';
import type { InputManager } from './InputManager';
import type { OrbitCamera } from './OrbitCamera';

/** Parâmetros de movimento do jogador. Unidades: metros e segundos. */
export const PLAYER_TUNING = {
  moveSpeed: 6,
  /** Quão rápido a velocidade converge para o alvo (1/s). */
  acceleration: 14,
  airControl: 0.35,
  jumpSpeed: 8,
  gravity: 24,
  turnSpeed: 12,
  walkThreshold: 0.4,
  /**
   * Perdão de tempo (s) para pular depois de sair do chão.
   * Torna o pulo confiável perto de bordas e no toque (onde o dedo chega tarde).
   */
  coyoteTime: 0.12,
  /** Tempo (s) que um toque de pulo fica guardado esperando o jogador pousar. */
  jumpBuffer: 0.12,
} as const;

export type PlayerTuning = typeof PLAYER_TUNING;

export interface PlayerControllerOptions {
  readonly input: InputManager;
  /** Base de movimento relativa à câmera (`resolveMoveDirection`). */
  readonly camera: OrbitCamera;
  readonly manager: EntityManager;
  readonly entity: Entity;
  /** Geometria estática do mundo (piso + blocos). Sem ele, só piso plano. */
  readonly collision?: CollisionWorld;
  /** Sobrescreve parte de `PLAYER_TUNING` (ex.: velocidade em um modo especial). */
  readonly tuning?: Partial<PlayerTuning>;
}

const ZERO_AXIS = { x: 0, y: 0 } as const;

/**
 * Traduz entrada (teclado/toque, já unificada pelo `InputManager`) em movimento do corpo
 * e publica os eventos `entity:*` pelo `EntityManager`.
 *
 * - Movimento **relativo à câmera** (`OrbitCamera.resolveMoveDirection`).
 * - Pulo com `coyoteTime` + `jumpBuffer` (contadores em segundos de `dt`, nunca relógio).
 * - Estado de locomoção derivado do corpo (idle/walk/jump/fall) — o graphics só anima.
 */
export class PlayerController implements Updatable {
  private readonly input: InputManager;
  private readonly camera: OrbitCamera;
  private readonly manager: EntityManager;
  private readonly entity: Entity;
  private readonly tuning: PlayerTuning;
  private readonly collision: CollisionWorld | undefined;
  /** Reutilizado a cada quadro (sem alocação por frame). */
  private readonly moveDirection = new Vector3();

  private enabled = false;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;

  constructor(options: PlayerControllerOptions) {
    this.input = options.input;
    this.camera = options.camera;
    this.manager = options.manager;
    this.entity = options.entity;
    this.tuning = { ...PLAYER_TUNING, ...options.tuning };
    this.collision = options.collision;
  }

  /** Ligado pelo `WorldSandbox` (true apenas no modo `play`). */
  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** Volta ao centro, parado e em `idle`. Usado ao voltar ao menu. */
  reset(): void {
    this.entity.reset();
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.manager.setState(this.entity, 'idle');
  }

  update(dt: number): void {
    const { entity, input, tuning, manager } = this;
    const body = entity.body;
    const playing = this.enabled && input.isEnabled;

    // Entrada → direção de mundo no plano XZ, relativa à câmera.
    const axis = playing ? input.getMoveAxis() : ZERO_AXIS;
    this.camera.resolveMoveDirection(axis.x, axis.y, this.moveDirection);
    body.steer(
      this.moveDirection.x * tuning.moveSpeed,
      this.moveDirection.z * tuning.moveSpeed,
      tuning.acceleration,
      body.grounded ? 1 : tuning.airControl,
      dt,
    );

    // Pulo: guarda o toque (`jumpBuffer`) e tolera alguns ms fora do chão (`coyoteTime`).
    if (playing && input.consumeJump()) this.jumpBufferTimer = tuning.jumpBuffer;
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    this.coyoteTimer = body.grounded ? tuning.coyoteTime : Math.max(0, this.coyoteTimer - dt);

    if (playing && this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      body.jump(tuning.jumpSpeed);
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      manager.notifyJumped(entity);
    }

    const landing = body.step(dt, tuning.gravity, this.collision);
    if (landing) manager.notifyLanded(entity, landing.impactSpeed);

    entity.faceMovement(dt, tuning.turnSpeed);

    const next: LocomotionState = !body.grounded
      ? body.velocity.y > 0
        ? 'jump'
        : 'fall'
      : body.horizontalSpeed > tuning.walkThreshold
        ? 'walk'
        : 'idle';
    manager.setState(entity, next);
    manager.notifyMoved(entity);
  }
}
