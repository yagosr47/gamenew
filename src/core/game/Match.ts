import { PerspectiveCamera, Vector3 } from 'three';
import type { Scene } from 'three';
import type { Updatable } from '../GameLoop';
import type { EventBus, LocomotionState, MatchScoreRow, TeamId } from '../EventBus';
import type { InputManager, MoveAxis } from '../InputManager';
import { Entity } from '../Entity';
import { EntityManager } from '../EntityManager';
import { ARENA_HALF_DEPTH, ARENA_HALF_WIDTH, ArenaScene } from './ArenaScene';
import { BRAWLERS, resolveBrawler } from './Brawlers';
import { BotBrain, createIntent } from './Bots';
import type { FighterIntent } from './Bots';
import { Fighter } from './Fighter';
import { ProjectileField } from './Projectiles';

/** Fase da partida. `idle` existe entre a construção e o `start()`. */
export type MatchPhase = 'idle' | 'running' | 'ended';

/** Id do jogador dentro da partida (separado do `player` do hub para não colidir no graphics). */
export const MATCH_PLAYER_ID = 'briga:player';

export interface MatchOptions {
  readonly bus: EventBus;
  readonly input: InputManager;
  /** Brigão escolhido no seletor. */
  readonly brawlerId?: string;
  /** Abates para vencer. Padrão: 15. */
  readonly targetKills?: number;
  /** Duração máxima (s). Padrão: 180. */
  readonly duration?: number;
}

const TEAM_SIZE = 3;
const TURN_SPEED = 16;
/** Meia-largura usada como limite duro do corpo (as paredes ficam antes). */
const BODY_BOUNDS = Math.max(ARENA_HALF_WIDTH, ARENA_HALF_DEPTH) + 2;
/** Altura da câmera acima do jogador e recuo (m) — câmera fixa atrás do azul. */
const CAMERA_HEIGHT = 12.5;
const CAMERA_BACK = 13.5;

const ZERO_AXIS: MoveAxis = { x: 0, y: 0 };

/**
 * Partida 3v3 do BRIGA ("Briga"): jogador + 2 bots contra 3 bots.
 *
 * Responsabilidades: montar os lutadores, traduzir intenção (jogador/bot) em movimento,
 * simular projéteis, aplicar dano/morte/respawn, contar o placar e encerrar a partida.
 * A UI só escuta os eventos `match:*` / `combat:*` — nenhuma regra mora nela.
 */
export class Match implements Updatable {
  readonly arena = new ArenaScene();
  readonly camera = new PerspectiveCamera(52, 1, 0.1, 220);
  readonly manager: EntityManager;
  readonly fighters: Fighter[] = [];

  private readonly bus: EventBus;
  private readonly input: InputManager;
  private readonly projectiles: ProjectileField;
  private readonly bots = new Map<string, BotBrain>();
  private readonly intents = new Map<string, FighterIntent>();
  private readonly targetKills: number;
  private readonly duration: number;
  private blueKills = 0;
  private redKills = 0;

  private phase: MatchPhase = 'idle';
  private timeLeft = 0;
  private elapsed = 0;
  /** Último estado de locomoção publicado por lutador (evita evento repetido). */
  private readonly lastState = new Map<string, LocomotionState>();
  private lastVitals = '';
  /** Último segundo inteiro publicado no `match:clock` (-1 = nada ainda). */
  private lastClock = -1;

  private readonly cameraTarget = new Vector3();
  private readonly moveDirection = new Vector3();
  private readonly aimDirection = new Vector3();
  private player: Fighter;

  constructor(options: MatchOptions) {
    this.bus = options.bus;
    this.input = options.input;
    this.targetKills = options.targetKills ?? 15;
    this.duration = options.duration ?? 180;

    this.manager = new EntityManager(this.bus);
    this.projectiles = new ProjectileField(this.arena.scene);

    this.player = this.spawnFighter({
      id: MATCH_PLAYER_ID,
      team: 'blue',
      brawlerId: options.brawlerId,
      isPlayer: true,
    });

    let botSeed = 7;
    let brawlerIndex = 1;
    let botIndex = 0;
    for (const team of ['blue', 'red'] as const) {
      for (let slot = 0; slot < TEAM_SIZE; slot++) {
        if (team === 'blue' && slot === 0) continue; // slot 0 do azul é o jogador
        const brawler = BRAWLERS[brawlerIndex++ % BRAWLERS.length] ?? BRAWLERS[0];
        const id = `briga:${team}-${slot}`;
        // Modelos da plataforma: metade dos bots usa a variante feminina (chega antes do spawn).
        this.bus.emit('avatar:changed', { id, variant: botIndex++ % 2 === 0 ? 'female' : 'male' });
        const fighter = this.spawnFighter({ id, team, brawlerId: brawler?.id });
        this.bots.set(id, new BotBrain(fighter, botSeed++));
      }
    }

    this.manager.add(this.player.entity);
    this.snapCamera();
  }

  get scene(): Scene {
    return this.arena.scene;
  }

  get currentPhase(): MatchPhase {
    return this.phase;
  }

  get blueScore(): number {
    return this.blueKills;
  }

  get redScore(): number {
    return this.redKills;
  }

  get secondsLeft(): number {
    return Math.max(0, this.timeLeft);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = Math.max(aspect, 0.2);
    this.camera.updateProjectionMatrix();
  }

  /** Começa a contar o tempo e a simular. */
  start(): void {
    if (this.phase !== 'idle') return;
    this.phase = 'running';
    this.timeLeft = this.duration;
    for (const fighter of this.fighters) {
      if (fighter.isPlayer) continue;
      this.manager.add(fighter.entity);
    }
    this.bus.emit('match:started', { mode: 'briga', duration: this.duration, targetKills: this.targetKills });
    this.bus.emit('match:score', { blue: 0, red: 0 });
    this.bus.emit('match:clock', { secondsLeft: Math.ceil(this.timeLeft), duration: this.duration });
    this.publishVitals(true);
  }

  update(dt: number, elapsed = 0): void {
    this.followCamera(dt);
    if (this.phase !== 'running') return;

    this.elapsed = elapsed;
    this.timeLeft = Math.max(0, this.timeLeft - dt);

    for (const fighter of this.fighters) {
      fighter.update(dt);
      if (!fighter.alive) {
        fighter.entity.root.visible = false;
        if (fighter.respawnIn <= 0) this.revive(fighter);
      }
    }

    for (const fighter of this.fighters) {
      if (!fighter.alive) continue;
      const intent = this.intentFor(fighter, dt);
      this.driveBody(fighter, intent, dt);
      if (intent.shoot && fighter.canShoot()) {
        fighter.spendShot();
        this.projectiles.spawn(fighter.position, intent.aim, fighter.brawler.weapon, fighter);
      }
      this.manager.notifyMoved(fighter.entity);
      this.publishState(fighter);
    }

    this.projectiles.update(dt, this.arena.collision, this.fighters, (target, damage, owner) =>
      this.applyHit(target, damage, owner),
    );

    this.publishVitals();

    const clock = Math.ceil(this.timeLeft);
    if (clock !== this.lastClock) {
      this.lastClock = clock;
      this.bus.emit('match:clock', { secondsLeft: clock, duration: this.duration });
    }

    if (this.timeLeft <= 0) this.finishByTime();
  }

  dispose(): void {
    for (const fighter of this.fighters) this.manager.remove(fighter.id);
    this.projectiles.dispose();
    this.arena.dispose();
    this.bots.clear();
    this.intents.clear();
    this.fighters.length = 0;
  }

  /* ---------------------------------------------------------------- */

  private spawnFighter(options: { id: string; team: TeamId; brawlerId?: string; isPlayer?: boolean }): Fighter {
    const brawler = resolveBrawler(options.brawlerId);
    const entity = new Entity({
      id: options.id,
      // Todos usam os **avatares da plataforma**: o `VisualRegistry` carrega o modelo por
      // `avatar:changed` (variante male/female); o placeholder do core é só fallback.
      kind: 'player',
      dimensions: { radius: brawler.radius, height: brawler.height },
      bounds: BODY_BOUNDS,
      groundY: 0,
    });
    const spawn = this.spawnFor(options.team, this.fighters.filter((f) => f.team === options.team).length);
    entity.root.position.copy(spawn);

    const fighter = new Fighter({ entity, brawler, team: options.team, isPlayer: options.isPlayer });
    entity.root.add(this.arena.createTeamRing(options.team));
    entity.root.add(this.arena.createTeamMarker(options.team));
    if (!options.isPlayer) this.arena.tintPlaceholder(fighter);

    this.fighters.push(fighter);
    this.intents.set(fighter.id, createIntent());
    this.lastState.set(fighter.id, 'idle');
    return fighter;
  }

  private spawnFor(team: TeamId, slot: number): Vector3 {
    const list = team === 'blue' ? this.arena.spawns.blue : this.arena.spawns.red;
    return (list[Math.min(slot, list.length - 1)] ?? new Vector3()).clone();
  }

  private revive(fighter: Fighter): void {
    const slot = this.fighters.filter((f) => f.team === fighter.team && !f.isPlayer).indexOf(fighter);
    fighter.revive(this.spawnFor(fighter.team, Math.max(slot, 0)));
    fighter.entity.root.visible = true;
  }

  private intentFor(fighter: Fighter, dt: number): FighterIntent {
    const intent = this.intents.get(fighter.id) ?? createIntent();
    if (fighter.isPlayer) {
      const axis = this.input.isEnabled ? this.input.getMoveAxis() : ZERO_AXIS;
      intent.move.set(axis.x, 0, -axis.y);
      if (intent.move.lengthSq() > 1) intent.move.normalize();
      this.aimForPlayer(intent);
      intent.shoot = this.input.isEnabled && this.input.consumeAttack();
      return intent;
    }
    const brain = this.bots.get(fighter.id);
    if (brain) brain.think(dt, this.fighters, this.arena.collision, intent);
    return intent;
  }

  /** Mira automática: inimigo vivo mais próximo com linha de tiro; senão, para frente. */
  private aimForPlayer(intent: FighterIntent): void {
    intent.aim.set(0, 0, -1);
    let best: Fighter | null = null;
    let bestDistance = this.player.brawler.weapon.range * 1.1;
    for (const other of this.fighters) {
      if (!other.alive || other.team === this.player.team) continue;
      const dx = other.position.x - this.player.position.x;
      const dz = other.position.z - this.player.position.z;
      const flat = Math.hypot(dx, dz);
      if (flat > bestDistance) continue;
      bestDistance = flat;
      best = other;
    }
    if (!best) return;
    this.aimDirection
      .set(best.position.x - this.player.position.x, 0, best.position.z - this.player.position.z)
      .normalize();
    intent.aim.copy(this.aimDirection);
  }

  /**
   * Arena é um plano: **não** há pulo, gravidade nem queda (ver ARCHITECTURE §12.3).
   * O corpo só desliza no XZ e mantém os pés no chão.
   */
  private driveBody(fighter: Fighter, intent: FighterIntent, dt: number): void {
    const speed = fighter.brawler.moveSpeed;
    const body = fighter.entity.body;
    this.moveDirection.copy(intent.move);
    if (this.moveDirection.lengthSq() > 1e-6) this.moveDirection.normalize();
    body.velocity.x = this.moveDirection.x * speed;
    body.velocity.z = this.moveDirection.z * speed;
    body.slideOnPlane(dt, this.arena.collision);
    fighter.entity.faceMovement(dt, TURN_SPEED);
  }

  private applyHit(target: Fighter, damage: number, owner: Fighter): void {
    if (target.team === owner.team) return;
    const killed = target.takeDamage(damage);
    this.bus.emit('combat:hit', {
      target: target.id,
      by: owner.id,
      damage,
      hp: target.hp,
      maxHp: target.maxHp,
    });
    if (!killed) return;

    owner.kills += 1;
    if (owner.team === 'blue') this.blueKills += 1;
    else this.redKills += 1;
    this.bus.emit('combat:kill', {
      victim: target.id,
      victimName: target.brawler.name,
      killer: owner.id,
      killerName: owner.brawler.name,
      blue: this.blueKills,
      red: this.redKills,
    });
    this.bus.emit('match:score', { blue: this.blueKills, red: this.redKills });
    if ((owner.team === 'blue' ? this.blueKills : this.redKills) >= this.targetKills) this.finish(owner.team);
  }

  private finishByTime(): void {
    if (this.blueKills === this.redKills) this.finish('draw');
    else this.finish(this.blueKills > this.redKills ? 'blue' : 'red');
  }

  private finish(winner: TeamId | 'draw'): void {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    const scoreboard: MatchScoreRow[] = this.fighters
      .map((fighter) => ({
        id: fighter.id,
        name: fighter.brawler.name,
        team: fighter.team,
        kills: fighter.kills,
        deaths: fighter.deaths,
        isPlayer: fighter.isPlayer,
      }))
      .sort((a, b) => b.kills - a.kills);
    this.bus.emit('match:ended', {
      winner,
      blue: this.blueKills,
      red: this.redKills,
      seconds: this.elapsed,
      scoreboard,
    });
  }

  private publishState(fighter: Fighter): void {
    const body = fighter.entity.body;
    const speed = Math.hypot(body.velocity.x, body.velocity.z);
    // Sem pulo/queda no modo arena: só idle e walk.
    const next: LocomotionState = speed > 0.4 ? 'walk' : 'idle';
    if (this.lastState.get(fighter.id) === next) return;
    this.lastState.set(fighter.id, next);
    this.manager.setState(fighter.entity, next);
  }

  /** Publica vida/munição do jogador só quando algo muda (histerese de inteiros). */
  private publishVitals(force = false): void {
    const fighter = this.player;
    const key = `${Math.ceil(fighter.hp)}|${fighter.ammo}|${Math.ceil(fighter.respawnIn)}|${fighter.kills}|${fighter.deaths}`;
    if (!force && key === this.lastVitals) return;
    this.lastVitals = key;
    this.bus.emit('player:vitals', {
      hp: fighter.hp,
      maxHp: fighter.maxHp,
      ammo: fighter.ammo,
      maxAmmo: fighter.brawler.weapon.ammo,
      respawnIn: fighter.respawnIn,
      kills: fighter.kills,
      deaths: fighter.deaths,
    });
  }

  private snapCamera(): void {
    this.cameraTarget.copy(this.player.position);
    this.camera.position.set(
      this.cameraTarget.x,
      this.cameraTarget.y + CAMERA_HEIGHT,
      this.cameraTarget.z + CAMERA_BACK,
    );
    this.camera.lookAt(this.cameraTarget.x, this.cameraTarget.y + 0.9, this.cameraTarget.z);
  }

  /** Câmera fixa atrás do time azul, seguindo o jogador com suavização independente de FPS. */
  private followCamera(dt: number): void {
    const target = this.player.position;
    this.cameraTarget.lerp(target, 1 - Math.exp(-8 * dt));
    this.camera.position.set(this.cameraTarget.x, this.cameraTarget.y + CAMERA_HEIGHT, this.cameraTarget.z + CAMERA_BACK);
    this.camera.lookAt(this.cameraTarget.x, this.cameraTarget.y + 0.9, this.cameraTarget.z);
  }
}
