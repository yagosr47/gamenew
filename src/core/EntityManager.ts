import type { Entity } from './Entity';
import type { EventBus, LocomotionState } from './EventBus';

/**
 * Registro de entidades e **único ponto** que emite eventos `entity:*`.
 *
 * Responsabilidades:
 *  - ciclo de vida (`add` → `entity:spawned`, `remove` → `entity:despawned`);
 *  - publicar mudanças de locomoção (`setState`);
 *  - repassar fatos físicos do corpo (`notifyMoved`/`notifyJumped`/`notifyLanded`).
 *
 * Não simula nada: quem move o corpo é o controlador da entidade (ex.: `PlayerController`).
 * Posição/velocidade publicadas são as `Vector3` vivas do corpo — listeners **não mutam**.
 */
export class EntityManager {
  private readonly entities = new Map<string, Entity>();

  constructor(private readonly bus: EventBus) {}

  get count(): number {
    return this.entities.size;
  }

  get(id: string): Entity | undefined {
    return this.entities.get(id);
  }

  /** Entidades registradas (ordem de criação). */
  all(): Entity[] {
    return [...this.entities.values()];
  }

  /** Registra a entidade e anuncia `entity:spawned`. */
  add(entity: Entity): void {
    if (this.entities.has(entity.id)) {
      throw new Error(`[EntityManager] Já existe uma entidade com id "${entity.id}".`);
    }
    this.entities.set(entity.id, entity);
    this.bus.emit('entity:spawned', {
      id: entity.id,
      kind: entity.kind,
      root: entity.root,
      placeholder: entity.placeholder,
    });
  }

  /** Remove a entidade e anuncia `entity:despawned`. */
  remove(id: string): boolean {
    if (!this.entities.delete(id)) return false;
    this.bus.emit('entity:despawned', { id });
    return true;
  }

  /** Emite `entity:state` quando o estado de locomoção muda. */
  setState(entity: Entity, next: LocomotionState): void {
    const previous = entity.state;
    if (previous === next) return;
    entity.state = next;
    this.bus.emit('entity:state', { id: entity.id, state: next, previous });
  }

  /**
   * Devolve a entidade ao ponto inicial (usado quando ela cai fora do mundo) e anuncia
   * `entity:respawned`. O corpo zera velocidade, apoio e estado de locomoção no `reset()`.
   */
  respawn(entity: Entity): void {
    entity.reset();
    this.setState(entity, 'fall'); // sai de idle/landed; o próximo passo resolve o resto
    this.bus.emit('entity:respawned', { id: entity.id });
  }

  /** Emite `entity:jumped`. */
  notifyJumped(entity: Entity): void {
    this.bus.emit('entity:jumped', { id: entity.id });
  }

  /** Emite `entity:landed` com a velocidade de impacto (m/s). */
  notifyLanded(entity: Entity, impactSpeed: number): void {
    this.bus.emit('entity:landed', { id: entity.id, impactSpeed });
  }

  /** Emite `entity:moved` (chamado todo quadro pelo controlador). */
  notifyMoved(entity: Entity): void {
    this.bus.emit('entity:moved', {
      id: entity.id,
      position: entity.body.position,
      velocity: entity.body.velocity,
      grounded: entity.body.grounded,
    });
  }

  /** Remove todas as entidades (encerramento do mundo). */
  dispose(): void {
    for (const id of [...this.entities.keys()]) this.remove(id);
  }
}
