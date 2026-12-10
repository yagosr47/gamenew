import { Vector3 } from 'three';
import type { CollisionWorld } from '../CollisionWorld';
import type { Fighter } from './Fighter';

/** O que um lutador quer fazer neste quadro. Reutilizado (sem alocação por frame). */
export interface FighterIntent {
  /** Direção de caminhada no plano XZ, já normalizada (magnitude 0 ou 1). */
  readonly move: Vector3;
  /** Direção do tiro no plano XZ, já normalizada. */
  readonly aim: Vector3;
  shoot: boolean;
}

export function createIntent(): FighterIntent {
  return { move: new Vector3(), aim: new Vector3(0, 0, -1), shoot: false };
}

/** Altura dos olhos para checar linha de tiro (m). */
const EYE_HEIGHT = 0.95;
/** Distância de sondagem para detectar parede à frente (m). */
const PROBE = 1.4;

/**
 * IA de bot do BRIGA — barata e previsível:
 *  1. mira no inimigo vivo mais próximo;
 *  2. mantém distância (~60% do alcance da arma);
 *  3. anda de lado quando está na distância boa (strafe trocando de sinal com timer);
 *  4. atira só com linha de tiro livre;
 *  5. se a frente está bloqueada, testa ±90° e vai para o lado livre.
 *
 * Determinístico: cada bot tem seu próprio gerador com semente (nada de `Math.random`).
 */
export class BotBrain {
  private readonly side: () => number;
  private strafeSign = 1;
  private strafeTimer = 1.5;

  private readonly toTarget = new Vector3();
  private readonly probe = new Vector3();
  private readonly eye = new Vector3();
  private readonly enemyEye = new Vector3();

  constructor(
    private readonly self: Fighter,
    seed: number,
  ) {
    let state = (seed * 2654435761) % 4294967296;
    this.side = () => {
      state = (state * 1664525 + 1013904223) % 4294967296;
      return state / 4294967296;
    };
    this.strafeSign = this.side() < 0.5 ? -1 : 1;
  }

  think(dt: number, fighters: readonly Fighter[], collision: CollisionWorld, intent: FighterIntent): void {
    intent.shoot = false;
    intent.move.set(0, 0, 0);
    intent.aim.set(0, 0, -1);

    const target = this.nearestEnemy(fighters);
    if (!target) {
      // Sem inimigo: volta para o centro da arena.
      const { x, z } = this.self.position;
      if (Math.hypot(x, z) > 2) intent.move.set(-x, 0, -z).normalize();
      return;
    }

    this.toTarget.set(target.position.x - this.self.position.x, 0, target.position.z - this.self.position.z);
    const distance = this.toTarget.length();
    if (distance > 1e-3) this.toTarget.divideScalar(distance);

    intent.aim.copy(this.toTarget);

    const weapon = this.self.brawler.weapon;
    const ideal = weapon.range * 0.62;

    if (distance > ideal * 1.15) {
      intent.move.copy(this.toTarget);
    } else if (distance < ideal * 0.8) {
      intent.move.copy(this.toTarget).multiplyScalar(-1);
    } else {
      // Strafe perpendicular, trocando de lado de tempos em tempos.
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        this.strafeSign = -this.strafeSign;
        this.strafeTimer = 1.4 + this.side() * 1.4;
      }
      intent.move.set(-this.toTarget.z * this.strafeSign, 0, this.toTarget.x * this.strafeSign);
    }

    this.avoidWalls(collision, intent);

    const inRange = distance <= weapon.range * 0.98;
    intent.shoot = inRange && this.hasLineOfSight(target, collision, distance);
  }

  /** Se a frente está bloqueada, gira ±90° e escolhe o lado livre. */
  private avoidWalls(collision: CollisionWorld, intent: FighterIntent): void {
    if (intent.move.lengthSq() < 1e-6) return;

    this.eye.set(this.self.position.x, this.self.position.y + EYE_HEIGHT, this.self.position.z);
    if (collision.raycastDistance(this.eye, intent.move, PROBE, 0.4) >= PROBE) return;

    this.probe.set(-intent.move.z, 0, intent.move.x);
    const leftFree = collision.raycastDistance(this.eye, this.probe, PROBE, 0.4) >= PROBE;
    this.probe.multiplyScalar(-1);
    const rightFree = collision.raycastDistance(this.eye, this.probe, PROBE, 0.4) >= PROBE;

    if (leftFree) intent.move.set(-intent.move.z, 0, intent.move.x);
    else if (rightFree) intent.move.set(intent.move.z, 0, -intent.move.x);
    else intent.move.set(0, 0, 0);
  }

  private hasLineOfSight(target: Fighter, collision: CollisionWorld, distance: number): boolean {
    this.eye.set(this.self.position.x, this.self.position.y + EYE_HEIGHT, this.self.position.z);
    this.enemyEye
      .set(target.position.x, target.position.y + EYE_HEIGHT, target.position.z)
      .sub(this.eye)
      .setY(0);
    const length = this.enemyEye.length();
    if (length < 1e-3) return true;
    this.enemyEye.divideScalar(length);
    return collision.raycastDistance(this.eye, this.enemyEye, Math.max(distance - 0.35, 0), 0.12) >= Math.max(distance - 0.35, 0);
  }

  private nearestEnemy(fighters: readonly Fighter[]): Fighter | null {
    let best: Fighter | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const fighter of fighters) {
      if (!fighter.alive || fighter.team === this.self.team) continue;
      const dx = fighter.position.x - this.self.position.x;
      const dz = fighter.position.z - this.self.position.z;
      const distance = dx * dx + dz * dz;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = fighter;
      }
    }
    return best;
  }
}
