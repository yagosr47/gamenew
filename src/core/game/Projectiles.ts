import { Color, Group, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three';
import type { Scene } from 'three';
import type { CollisionWorld } from '../CollisionWorld';
import type { Fighter, Team } from './Fighter';
import type { WeaponSpec } from './Brawlers';

/** Altura de saída do tiro (m, acima dos pés). */
const MUZZLE_HEIGHT = 0.95;
/** Folga horizontal somada ao raio do lutador no teste de acerto (m). */
const HIT_PADDING = 0.05;

interface Slot {
  readonly mesh: Mesh;
  active: boolean;
  readonly direction: Vector3;
  readonly origin: Vector3;
  damage: number;
  owner: Fighter | null;
  radius: number;
  speed: number;
  travelled: number;
  range: number;
}

/**
 * Projéteis do BRIGA: pool fixo de esferas reutilizadas (sem alocar por tiro).
 *
 * Movimento em segmento: cada quadro o projétil anda `speed * dt` e o segmento é testado
 * contra paredes (`CollisionWorld.raycastDistance`, não atravessa parede com `dt` alto) e
 * contra os lutadores do time adversário.
 */
export class ProjectileField {
  readonly group = new Group();
  private readonly slots: Slot[] = [];
  private readonly geometry = new SphereGeometry(1, 8, 6);
  private readonly materials: Record<Team, MeshBasicMaterial>;
  private readonly step = new Vector3();
  private readonly closest = new Vector3();

  constructor(scene: Scene, capacity = 96) {
    this.geometry.name = 'projectile';
    this.materials = {
      blue: new MeshBasicMaterial({ color: new Color(0x6fb2ff) }),
      red: new MeshBasicMaterial({ color: new Color(0xff7b6b) }),
    };
    this.group.name = 'projectiles';
    for (let i = 0; i < capacity; i++) {
      const mesh = new Mesh(this.geometry, this.materials.blue);
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.name = `projectile:${i}`;
      this.group.add(mesh);
      this.slots.push({
        mesh,
        active: false,
        direction: new Vector3(),
        origin: new Vector3(),
        damage: 0,
        owner: null,
        radius: 0.08,
        speed: 20,
        travelled: 0,
        range: 10,
      });
    }
    scene.add(this.group);
  }

  /** Projéteis em voo (para HUD/debug e para os testes). */
  get activeCount(): number {
    return this.slots.reduce((total, slot) => total + (slot.active ? 1 : 0), 0);
  }

  /**
   * Dispara um leque a partir de `origin` na direção `direction` (já normalizada).
   * Ignora silenciosamente se o pool estiver cheio — nunca trava o jogo.
   */
  spawn(origin: Vector3, direction: Vector3, spec: WeaponSpec, owner: Fighter): void {
    const count = Math.max(1, Math.floor(spec.projectiles));
    const spread = spec.spread;
    for (let i = 0; i < count; i++) {
      const slot = this.slots.find((candidate) => !candidate.active);
      if (!slot) return;

      const t = count === 1 ? 0 : i / (count - 1) - 0.5;
      const angle = t * spread;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      // Gira a direção no plano XZ (y pequeno já vem zerado pelo Match).
      const dx = direction.x * cos - direction.z * sin;
      const dz = direction.x * sin + direction.z * cos;

      slot.active = true;
      slot.origin.set(origin.x, origin.y + MUZZLE_HEIGHT, origin.z);
      slot.direction.set(dx, direction.y, dz).normalize();
      slot.damage = spec.damage;
      slot.owner = owner;
      slot.radius = spec.radius;
      slot.speed = spec.speed;
      slot.range = spec.range;
      slot.travelled = 0;
      slot.mesh.material = this.materials[owner.team] ?? this.materials.blue;
      slot.mesh.scale.setScalar(Math.max(spec.radius, 0.05) * 2);
      slot.mesh.position.copy(slot.origin);
      slot.mesh.visible = true;
    }
  }

  /**
   * Avança todos os projéteis. `onHit` recebe cada lutador atingido (o dano é aplicado
   * por quem chamou, que também decide o que fazer com a morte).
   */
  update(
    dt: number,
    collision: CollisionWorld,
    fighters: readonly Fighter[],
    onHit: (target: Fighter, damage: number, owner: Fighter) => void,
  ): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;

      const remaining = slot.range - slot.travelled;
      if (remaining <= 0) {
        this.retire(slot);
        continue;
      }

      const stepLength = Math.min(slot.speed * dt, remaining);
      const wall = collision.raycastDistance(slot.origin, slot.direction, stepLength, slot.radius);
      if (wall < stepLength) {
        this.retire(slot);
        continue;
      }

      this.step.copy(slot.direction).multiplyScalar(stepLength);
      slot.origin.add(this.step);
      slot.travelled += stepLength;

      const hit = slot.owner ? this.findHit(slot, fighters) : null;
      if (hit && slot.owner) {
        onHit(hit, slot.damage, slot.owner);
        this.retire(slot);
        continue;
      }

      slot.mesh.position.copy(slot.origin);
      if (slot.travelled >= slot.range) this.retire(slot);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.geometry.dispose();
    this.materials.blue.dispose();
    this.materials.red.dispose();
  }

  private retire(slot: Slot): void {
    slot.active = false;
    slot.mesh.visible = false;
  }

  /** Primeiro lutador vivo do outro time dentro do raio, ao longo do último passo. */
  private findHit(slot: Slot, fighters: readonly Fighter[]): Fighter | null {
    for (const fighter of fighters) {
      if (!fighter.alive || fighter === slot.owner || fighter.team === slot.owner?.team) continue;
      const feet = fighter.position;
      const top = feet.y + fighter.brawler.height;
      if (slot.origin.y < feet.y - 0.2 || slot.origin.y > top + 0.2) continue;

      this.closest.set(feet.x, slot.origin.y, feet.z);
      const limit = slot.radius + fighter.brawler.radius + HIT_PADDING;
      if (this.closest.distanceToSquared(slot.origin) <= limit * limit) return fighter;
    }
    return null;
  }
}
