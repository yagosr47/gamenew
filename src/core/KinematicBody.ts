import { Vector3 } from 'three';
import type { CollisionWorld } from './CollisionWorld';

export interface KinematicBodyOptions {
  /** Posição dos pés (referência viva — normalmente `root.position`). */
  position: Vector3;
  /** Altura do chão plano usado quando não há `CollisionWorld` (m). Padrão: 0. */
  groundY?: number;
  /** Meia-largura da área jogável (m). Padrão: sem limite. */
  bounds?: number;
  /** Raio do corpo (m). Padrão: 0.4 (jogador). */
  radius?: number;
  /** Altura do corpo (m). Padrão: 1.6 (jogador). */
  height?: number;
  /**
   * Altura máxima de degrau que o corpo sobe andando (m). Padrão: 0.3.
   * `0` desliga o degrau automático (toda elevação exige pulo).
   */
  stepHeight?: number;
}

/** Pouso detectado em um passo de simulação. */
export interface Landing {
  /** Velocidade vertical no instante do impacto (m/s, positiva). */
  impactSpeed: number;
}

/** Folga para continuar "grudado" ao descer degraus minúsculos (m). */
const GROUND_SNAP = 0.02;
/** Maior deslocamento por sub-passo horizontal (fração do raio). */
const SUBSTEP_FACTOR = 0.5;

/**
 * Corpo cinemático: guarda velocidade, resolve gravidade, apoio e colisão com o
 * `CollisionWorld` (piso + blocos AABB, inclusive móveis). Sem colisão entre corpos e sem
 * inércia angular — a física da Fase 0, suficiente para andar, pular, subir degraus e
 * pegar elevador.
 *
 * **Ponto de troca para o Rapier**: só o miolo de {@link step} (+ `moveHorizontal`).
 * A API (`steer`/`jump`/`step`/`grounded`) e os consumidores (`PlayerController`,
 * `Entity`, graphics) não mudam.
 *
 * Unidades: metros e segundos; +Y para cima; origem nos pés; frente +Z local.
 */
export class KinematicBody {
  /** Posição dos pés (mesma referência do `root`, nunca uma cópia). */
  readonly position: Vector3;
  readonly velocity = new Vector3();
  readonly groundY: number;
  readonly bounds: number;
  readonly radius: number;
  readonly height: number;
  readonly stepHeight: number;
  grounded = true;
  /** Sólido sob os pés no último passo (null = piso). Permite carregar em plataformas. */
  supportId: string | null = null;

  constructor(options: KinematicBodyOptions) {
    this.position = options.position;
    this.groundY = options.groundY ?? 0;
    this.bounds = options.bounds ?? Number.POSITIVE_INFINITY;
    this.radius = options.radius ?? 0.4;
    this.height = options.height ?? 1.6;
    this.stepHeight = options.stepHeight ?? 0.3;
  }

  /** Velocidade no plano XZ (m/s). */
  get horizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  /**
   * Acelera a velocidade horizontal em direção ao alvo, de forma exponencial
   * (independente de FPS). `control` < 1 reduz a resposta no ar.
   */
  steer(targetX: number, targetZ: number, acceleration: number, control: number, dt: number): void {
    const blend = 1 - Math.exp(-acceleration * control * dt);
    this.velocity.x += (targetX - this.velocity.x) * blend;
    this.velocity.z += (targetZ - this.velocity.z) * blend;
  }

  /** Impulso vertical. Quem decide se pode pular é o controlador. */
  jump(speed: number): void {
    this.velocity.y = speed;
    this.grounded = false;
  }

  /**
   * Aplica gravidade, integra o movimento e resolve chão, sólidos e limites.
   * Retorna os dados do pouso **apenas** no passo em que o corpo encosta no apoio.
   *
   * `collision` é opcional: sem ele o corpo usa só o piso plano (`groundY`) e os limites.
   */
  step(dt: number, gravity: number, collision?: CollisionWorld): Landing | null {
    // Plataforma móvel carrega quem está apoiado nela (antes de qualquer integração).
    if (collision) {
      const carried = collision.carriedDelta(this.supportId);
      if (carried) {
        this.position.x += carried.x;
        this.position.y += carried.y;
        this.position.z += carried.z;
      }
    }

    this.velocity.y -= gravity * dt;

    this.moveHorizontal(dt, collision);

    const previousFeet = this.position.y;
    this.position.y += this.velocity.y * dt;

    // Teto: subir a cabeça em um sólido cancela a velocidade vertical.
    if (collision && this.velocity.y > 0) {
      const ceiling = collision.ceilingHeight(this.position.x, this.position.z, this.radius, previousFeet + this.height);
      if (this.position.y + this.height > ceiling) {
        this.position.y = ceiling - this.height;
        this.velocity.y = 0;
      }
    }

    // Apoio: topo mais alto abaixo dos pés (antes de cair) ou o piso do mundo.
    const supportInfo = collision
      ? collision.support(this.position.x, this.position.z, this.radius, previousFeet + GROUND_SNAP)
      : { height: this.groundY, id: null };
    const { height: support } = supportInfo;

    let landing: Landing | null = null;
    if (this.velocity.y <= 0 && this.position.y <= support + GROUND_SNAP) {
      if (!this.grounded) landing = { impactSpeed: Math.max(0, -this.velocity.y) };
      this.position.y = support;
      this.velocity.y = 0;
      this.grounded = true;
      this.supportId = supportInfo.id;
    } else {
      this.grounded = false;
      this.supportId = null;
    }

    if (Number.isFinite(this.bounds)) {
      this.position.x = Math.min(Math.max(this.position.x, -this.bounds), this.bounds);
      this.position.z = Math.min(Math.max(this.position.z, -this.bounds), this.bounds);
    }

    return landing;
  }

  /** Zera a velocidade e apoia o corpo no chão (mantém X/Z). */
  reset(): void {
    this.velocity.set(0, 0, 0);
    this.position.y = this.groundY;
    this.grounded = true;
    this.supportId = null;
  }

  /**
   * Move X/Z em sub-passos (≤ meio raio cada) e desliza nos sólidos.
   * Sem sub-passos, um corpo rápido atravessaria paredes finas.
   */
  /**
   * Movimento **plano**: sem pulo, sem gravidade, sem queda. É o modo dos jogos que não têm
   * física de plataforma (arena 3v3): o corpo desliza nas paredes com a mesma resolução do
   * `step`, mantém os pés na altura atual e fica sempre apoiado.
   *
   * Use `step` quando houver pulo/gravidade; use este quando o chão for o plano do jogo.
   */
  slideOnPlane(dt: number, collision?: CollisionWorld): void {
    this.moveHorizontal(dt, collision);
    this.velocity.y = 0;
    this.grounded = true;
    this.supportId = null;
  }

  private moveHorizontal(dt: number, collision?: CollisionWorld): void {
    const dx = this.velocity.x * dt;
    const dz = this.velocity.z * dt;
    if (dx === 0 && dz === 0) return;

    if (!collision) {
      this.position.x += dx;
      this.position.z += dz;
      return;
    }

    const furthest = Math.max(Math.abs(dx), Math.abs(dz));
    const steps = Math.max(1, Math.ceil(furthest / Math.max(this.radius * SUBSTEP_FACTOR, 0.05)));
    const stepX = dx / steps;
    const stepZ = dz / steps;

    for (let i = 0; i < steps; i++) {
      if (stepX !== 0) this.moveAxis('x', stepX, collision);
      if (stepZ !== 0) this.moveAxis('z', stepZ, collision);
    }
  }

  /** Avança um eixo, desliza na face do sólido e tenta subir degrau baixo. */
  private moveAxis(axis: 'x' | 'z', delta: number, collision: CollisionWorld): void {
    this.position[axis] += delta;
    if (!collision.pushOutOfSolids(this.position, this.radius, this.height, axis)) return;

    if (this.tryStepUp(axis, delta, collision)) return;
    this.velocity[axis] = 0;
  }

  /**
   * Degrau automático: sobe até `stepHeight` quando o corpo está apoiado e o avanço é
   * bloqueado por um bloco baixo. Tenta o mesmo deslocamento elevado; se ainda bater
   * (parede de verdade) ou se não houver piso sob os pés, desfaz tudo.
   */
  private tryStepUp(axis: 'x' | 'z', delta: number, collision: CollisionWorld): boolean {
    if (!this.grounded || this.stepHeight <= 0) return false;

    const pushedX = this.position.x;
    const pushedZ = this.position.z;
    const originalY = this.position.y;

    this.position.y = originalY + this.stepHeight;
    this.position[axis] += delta;

    if (!collision.pushOutOfSolids(this.position, this.radius, this.height, axis)) {
      const support = collision.supportHeight(
        this.position.x,
        this.position.z,
        this.radius,
        this.position.y + GROUND_SNAP,
      );
      if (support > originalY + 1e-4 && support <= this.position.y + GROUND_SNAP) {
        this.position.y = support;
        this.velocity.y = 0;
        this.grounded = true;
        return true;
      }
    }

    this.position.set(pushedX, originalY, pushedZ);
    return false;
  }
}
