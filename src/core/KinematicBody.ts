import { Vector3 } from 'three';

export interface KinematicBodyOptions {
  /** Posição dos pés (referência viva — normalmente `root.position`). */
  position: Vector3;
  /** Altura do chão plano (m). Padrão: 0. */
  groundY?: number;
  /** Meia-largura da área jogável (m). Padrão: sem limite. */
  bounds?: number;
}

/** Pouso detectado em um passo de simulação. */
export interface Landing {
  /** Velocidade vertical no instante do impacto (m/s, positiva). */
  impactSpeed: number;
}

/**
 * Corpo cinemático simples: guarda velocidade, resolve gravidade, chão plano e limites.
 *
 * É a física da Fase 0 (sem colisão entre corpos). Quando o Rapier entrar, ele substitui
 * só o miolo de {@link step} — a API (`steer`/`jump`/`step`/`grounded`) continua igual,
 * então controladores e `WorldSandbox` não mudam.
 *
 * Unidades: metros e segundos; +Y para cima; origem nos pés.
 */
export class KinematicBody {
  /** Posição dos pés (mesma referência do `root`, nunca uma cópia). */
  readonly position: Vector3;
  readonly velocity = new Vector3();
  readonly groundY: number;
  readonly bounds: number;
  grounded = true;

  constructor(options: KinematicBodyOptions) {
    this.position = options.position;
    this.groundY = options.groundY ?? 0;
    this.bounds = options.bounds ?? Number.POSITIVE_INFINITY;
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
   * Aplica gravidade, integra a posição e resolve chão/limites.
   * Retorna os dados do pouso **apenas** no passo em que o corpo toca o chão.
   */
  step(dt: number, gravity: number): Landing | null {
    this.velocity.y -= gravity * dt;
    this.position.addScaledVector(this.velocity, dt);

    let landing: Landing | null = null;
    if (this.position.y <= this.groundY) {
      if (!this.grounded) {
        landing = { impactSpeed: Math.max(0, -this.velocity.y) };
        this.grounded = true;
      }
      this.position.y = this.groundY;
      this.velocity.y = 0;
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
  }
}
