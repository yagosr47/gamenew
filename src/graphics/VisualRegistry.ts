import {
  AnimationClip,
  AnimationMixer,
  LoopOnce,
  LoopRepeat,
  type AnimationAction,
  type Object3D,
} from 'three';
// Fronteira de arquitetura: graphics importa do core SOMENTE tipos.
import type { EntityKind, EventBus, GameEvents, LocomotionState } from '../core/EventBus';
import type { AssetLoader } from './AssetLoader';

/** Como desenhar um tipo de entidade. Modelos em `public/models/`. */
export interface VisualDefinition {
  /** Arquivo relativo a `public/models/` (ex.: `'player.glb'`). */
  model: string;
  /** Escala uniforme aplicada ao modelo. Padrão: 1. */
  scale?: number;
  /** Deslocamento local [x, y, z] em metros. Padrão: [0, 0, 0]. */
  offset?: readonly [number, number, number];
  /** Rotação extra no eixo Y (rad) caso o modelo não olhe para +Z. */
  rotationY?: number;
  /** Estado de locomoção → nome do clipe dentro do GLB. */
  animations?: Partial<Record<LocomotionState, string>>;
  /** Duração do crossfade entre clipes (s). Padrão: 0.2. */
  crossFade?: number;
  /**
   * Velocidade horizontal (m/s) em que o clipe de `walk` toca na velocidade normal.
   * Se definido, o clipe acelera/desacelera conforme a velocidade real (pés não "patinam").
   */
  walkReferenceSpeed?: number;
}

/**
 * MANIFESTO VISUAL — ponto único para plugar modelos.
 * Enquanto uma entrada estiver ausente, o placeholder do core continua visível.
 * Fontes .blend em `art/`; exportados .glb em `public/models/` (ver ARCHITECTURE.md §6).
 */
export const VISUAL_MANIFEST: Partial<Record<EntityKind, VisualDefinition>> = {
  player: {
    model: 'avatar.glb',
    // O estado "walk" do core anda a ~6 m/s: visualmente é uma corrida.
    animations: { idle: 'Idle', walk: 'Run', jump: 'Jump', fall: 'Fall' },
    crossFade: 0.15,
    walkReferenceSpeed: 6,
  },
};

/** Se o clipe do estado não existir, tenta estes na ordem. */
const STATE_FALLBACKS: Record<LocomotionState, readonly LocomotionState[]> = {
  idle: [],
  walk: ['idle'],
  jump: ['fall', 'idle'],
  fall: ['jump', 'idle'],
};

const ONE_SHOT_STATES: ReadonlySet<LocomotionState> = new Set(['jump']);

interface VisualEntity {
  readonly id: string;
  readonly root: Object3D;
  readonly placeholder: Object3D;
  readonly crossFade: number;
  readonly walkReferenceSpeed: number | null;
  readonly actions: Map<LocomotionState, AnimationAction>;
  model: Object3D | null;
  mixer: AnimationMixer | null;
  current: AnimationAction | null;
  state: LocomotionState;
  disposed: boolean;
}

/**
 * Escuta o EventBus e "veste" as entidades do core com modelos 3D e animações.
 *
 * Fluxo:
 *   entity:spawned  → carrega o GLB do manifesto, anexa ao `root`, esconde o placeholder
 *   entity:state    → troca de clipe com crossfade
 *   loop:tick       → avança os AnimationMixers
 *   entity:despawned→ libera recursos
 *
 * Nunca altera posição/rotação do `root` — isso é responsabilidade do core.
 */
export class VisualRegistry {
  private readonly entities = new Map<string, VisualEntity>();
  private readonly unsubscribers: Array<() => void> = [];

  constructor(
    bus: EventBus,
    private readonly loader: AssetLoader,
    private readonly manifest: Partial<Record<EntityKind, VisualDefinition>> = VISUAL_MANIFEST,
  ) {
    this.unsubscribers.push(
      bus.on('entity:spawned', (event) => void this.onSpawned(event)),
      bus.on('entity:state', (event) => this.onState(event)),
      bus.on('entity:despawned', (event) => this.onDespawned(event)),
      bus.on('entity:moved', (event) => this.onMoved(event)),
      bus.on('loop:tick', ({ dt }) => this.tick(dt)),
    );
  }

  /** true se a entidade já está usando um modelo real (não o placeholder). */
  hasModel(id: string): boolean {
    return this.entities.get(id)?.model != null;
  }

  dispose(): void {
    for (const off of this.unsubscribers.splice(0)) off();
    for (const id of [...this.entities.keys()]) this.onDespawned({ id });
  }

  private async onSpawned(event: GameEvents['entity:spawned']): Promise<void> {
    const definition = this.manifest[event.kind];
    const entity: VisualEntity = {
      id: event.id,
      root: event.root,
      placeholder: event.placeholder,
      crossFade: definition?.crossFade ?? 0.2,
      walkReferenceSpeed: definition?.walkReferenceSpeed ?? null,
      actions: new Map(),
      model: null,
      mixer: null,
      current: null,
      state: 'idle',
      disposed: false,
    };
    this.entities.set(event.id, entity);
    if (!definition) return; // sem modelo: placeholder permanece

    try {
      const asset = await this.loader.loadModel(definition.model);
      if (entity.disposed) return;

      const model = asset.instantiate();
      model.name = `visual:${event.id}`;
      model.scale.setScalar(definition.scale ?? 1);
      const [ox, oy, oz] = definition.offset ?? [0, 0, 0];
      model.position.set(ox, oy, oz);
      model.rotation.y = definition.rotationY ?? 0;
      model.traverse((child) => {
        child.castShadow = true;
        child.receiveShadow = true;
      });

      entity.root.add(model);
      entity.placeholder.visible = false;
      entity.model = model;

      if (definition.animations && asset.animations.length > 0) {
        const mixer = new AnimationMixer(model);
        for (const [state, clipName] of Object.entries(definition.animations) as Array<[LocomotionState, string]>) {
          const clip = AnimationClip.findByName([...asset.animations], clipName);
          if (!clip) {
            console.warn(`[VisualRegistry] Clipe "${clipName}" não encontrado em ${asset.url}.`);
            continue;
          }
          const action = mixer.clipAction(clip);
          if (ONE_SHOT_STATES.has(state)) {
            action.setLoop(LoopOnce, 1);
            action.clampWhenFinished = true;
          } else {
            action.setLoop(LoopRepeat, Infinity);
          }
          entity.actions.set(state, action);
        }
        entity.mixer = mixer;
        this.play(entity, entity.state, true);
      }
    } catch (error) {
      console.warn(`[VisualRegistry] Falha ao carregar "${definition.model}" — mantendo placeholder.`, error);
    }
  }

  private onState(event: GameEvents['entity:state']): void {
    const entity = this.entities.get(event.id);
    if (!entity) return;
    entity.state = event.state;
    this.play(entity, event.state);
  }

  private onMoved({ id, velocity }: GameEvents['entity:moved']): void {
    const entity = this.entities.get(id);
    const walk = entity?.actions.get('walk');
    if (!entity?.walkReferenceSpeed || !walk) return;
    const speed = Math.hypot(velocity.x, velocity.z);
    walk.timeScale = Math.min(Math.max(speed / entity.walkReferenceSpeed, 0.6), 1.4);
  }

  private onDespawned({ id }: GameEvents['entity:despawned']): void {
    const entity = this.entities.get(id);
    if (!entity) return;
    entity.disposed = true;
    entity.mixer?.stopAllAction();
    if (entity.model) entity.root.remove(entity.model);
    entity.placeholder.visible = true;
    this.entities.delete(id);
  }

  private tick(dt: number): void {
    for (const entity of this.entities.values()) entity.mixer?.update(dt);
  }

  private play(entity: VisualEntity, state: LocomotionState, immediate = false): void {
    if (!entity.mixer) return;
    const next =
      entity.actions.get(state) ??
      STATE_FALLBACKS[state].map((s) => entity.actions.get(s)).find((a) => a !== undefined);
    if (!next || next === entity.current) return;

    const fade = immediate ? 0 : entity.crossFade;
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    entity.current?.fadeOut(fade);
    entity.current = next;
  }
}
