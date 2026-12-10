import type { Vector3 } from 'three';
import type { Entity } from '../Entity';
import type { BrawlerDefinition } from './Brawlers';

/** Times do 3v3. O jogador sempre começa no azul. */
export type Team = 'blue' | 'red';

/** Segundos morto antes de voltar ao ponto de origem. */
export const RESPAWN_TIME = 5;

export interface FighterOptions {
  readonly entity: Entity;
  readonly brawler: BrawlerDefinition;
  readonly team: Team;
  /** `true` só para o lutador controlado pelo jogador. */
  readonly isPlayer?: boolean;
}

/**
 * Um lutador do BRIGA: estado de combate em cima de uma `Entity` (que já cuida de corpo,
 * transformação e placeholder).
 *
 * Não emite evento nem desenha nada — quem orquestra é o `Match`. Aqui só vivem vida,
 * munição, recarga, cooldown de tiro, tempo de respawn e placar individual.
 */
export class Fighter {
  readonly entity: Entity;
  readonly brawler: BrawlerDefinition;
  readonly team: Team;
  readonly isPlayer: boolean;

  hp: number;
  ammo: number;
  kills = 0;
  deaths = 0;

  /** Tempo até poder atirar de novo (s). */
  private cooldown = 0;
  /** Acumulador para devolver munição (s). */
  private reloadTimer = 0;
  private respawnTimer = 0;

  constructor(options: FighterOptions) {
    this.entity = options.entity;
    this.brawler = options.brawler;
    this.team = options.team;
    this.isPlayer = options.isPlayer ?? false;
    this.hp = options.brawler.hp;
    this.ammo = options.brawler.weapon.ammo;
  }

  get id(): string {
    return this.entity.id;
  }

  get alive(): boolean {
    return this.hp > 0;
  }

  get position(): Vector3 {
    return this.entity.body.position;
  }

  get maxHp(): number {
    return this.brawler.hp;
  }

  /** Segundos até renascer (0 quando vivo). */
  get respawnIn(): number {
    return this.respawnTimer;
  }

  /** Fração da vida (0..1) — a HUD usa isso direto. */
  get hpRatio(): number {
    return Math.min(Math.max(this.hp / this.brawler.hp, 0), 1);
  }

  /** Vida, recarga e respawn. Chamado uma vez por quadro pelo `Match`. */
  update(dt: number): void {
    if (!this.alive) {
      this.respawnTimer = Math.max(0, this.respawnTimer - dt);
      return;
    }

    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);

    const weapon = this.brawler.weapon;
    if (this.ammo < weapon.ammo) {
      this.reloadTimer += dt;
      while (this.reloadTimer >= weapon.reload && this.ammo < weapon.ammo) {
        this.reloadTimer -= weapon.reload;
        this.ammo += 1;
      }
    } else {
      this.reloadTimer = 0;
    }
  }

  canShoot(): boolean {
    return this.alive && this.ammo > 0 && this.cooldown <= 0;
  }

  /** Consome uma munição e inicia o cooldown. Chame só com `canShoot()`. */
  spendShot(): void {
    this.ammo -= 1;
    this.cooldown = this.brawler.weapon.cooldown;
    if (this.ammo < this.brawler.weapon.ammo) this.reloadTimer = 0;
  }

  /** Aplica dano. Devolve `true` se este dano **matou** o lutador. */
  takeDamage(amount: number): boolean {
    if (!this.alive) return false;
    this.hp = Math.max(0, this.hp - Math.max(0, amount));
    if (this.hp > 0) return false;

    this.deaths += 1;
    this.respawnTimer = RESPAWN_TIME;
    this.ammo = 0;
    this.cooldown = 0;
    this.reloadTimer = 0;
    return true;
  }

  /** Volta à vida no ponto de spawn, com vida e munição cheias. */
  revive(spawn: Vector3): void {
    this.hp = this.brawler.hp;
    this.ammo = this.brawler.weapon.ammo;
    this.cooldown = 0;
    this.reloadTimer = 0;
    this.respawnTimer = 0;
    this.entity.body.velocity.set(0, 0, 0);
    this.entity.body.grounded = false;
    this.entity.root.position.copy(spawn);
  }

  /** Zera tudo para começar uma partida nova. */
  reset(): void {
    this.hp = this.brawler.hp;
    this.ammo = this.brawler.weapon.ammo;
    this.cooldown = 0;
    this.reloadTimer = 0;
    this.respawnTimer = 0;
    this.kills = 0;
    this.deaths = 0;
  }
}
