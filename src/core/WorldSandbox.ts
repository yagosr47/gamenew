import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Scene,
} from 'three';
import type { Object3D } from 'three';
import { CollisionWorld } from './CollisionWorld';
import type { SolidMotion } from './CollisionWorld';
import { Entity } from './Entity';
import type { EventBus } from './EventBus';
import { EntityManager } from './EntityManager';
import type { Updatable } from './GameLoop';
import type { InputManager, LookDelta } from './InputManager';
import { OrbitCamera } from './OrbitCamera';
import { PlayerController } from './PlayerController';

export type SandboxMode = 'menu' | 'play';

/** Caixa de gatilho do nível: volume **sem colisão** + wireframe provisório (`debug:`). */
export interface TriggerBlockOptions {
  id: string;
  center: readonly [number, number, number];
  size: readonly [number, number, number];
}

/** Bloco sólido de depuração/level: colisão (AABB) + malha provisória. */
export interface SolidBlockOptions {
  /** Centro do bloco (m, mundo). */
  center: readonly [number, number, number];
  /** Tamanho total (m). */
  size: readonly [number, number, number];
  /** Id legível (padrão: `solid-<n>`). Vira o nome `debug:solid-<id>` da malha. */
  id?: string;
  /** Cria a malha `debug:` correspondente. Padrão: true. */
  debugMesh?: boolean;
  /** Faz o bloco oscilar (plataforma móvel/elevador); quem estiver em cima é carregado. */
  motion?: SolidMotion;
}

export interface WorldSandboxOptions {
  /** Lado do chão visível (m). */
  groundSize?: number;
  /** Meia-largura da área jogável (m). */
  playHalfExtent?: number;
}

/** Reexportado para quem já importava o tuning daqui (mora junto do controlador). */
export { PLAYER_TUNING } from './PlayerController';

/** Dimensões do placeholder (cápsula). Modelos reais devem seguir: origem nos pés, altura ~1.6 m. */
export const PLAYER_DIMENSIONS = { radius: 0.4, height: 1.6 } as const;

/** Id da entidade do jogador local (o mesmo id usado em `avatar:changed`). */
export const PLAYER_ID = 'player';

/**
 * Prefixo dos nós de ambiente que são **provisórios**. O graphics pode esconder/remover
 * qualquer nó cujo `name` comece com `debug:` e `userData.replaceable === true`
 * ao montar o cenário real (ver ARCHITECTURE.md §5.1).
 */
export const DEBUG_NODE_PREFIX = 'debug:';

/**
 * Blocos de teste do sandbox (colisão + malha provisória).
 * Ficam fora do corredor central (x ≈ 0) para nascer/correr em linha reta continuar livre.
 * Níveis de verdade serão montados pela camada de jogo sobre `addSolidBlock`.
 */
/** Buraco no piso do nível: `center`/`size` em X/Z (m) — o poço visual desce `PIT_DEPTH`. */
const PIT_BLOCKS: ReadonlyArray<{ id: string; center: readonly [number, number]; size: readonly [number, number] }> = [
  // Sob o vão do percurso: cair aqui custa um respawn, não só andar de volta.
  { id: 'course-pit', center: [-11.125, 12], size: [2.35, 2.8] },
];
/** Profundidade do poço visual (m). A colisão real é o respawn, não o fundo. */
const PIT_DEPTH = 6;

/** Abaixo desta altura (m) o corpo caiu fora do mundo e volta ao início. */
const RESPAWN_Y = -2;

/** Histerna do `camera:distance` (m): abaixo disso a mudança não interessa ao graphics. */
const CAMERA_DISTANCE_DEADBAND = 0.1;
/** Faixa de `camera:distance` em que o avatar some (m): opaco acima de FAR, invisível em NEAR. */
const AVATAR_FADE_NEAR = 0.9;
const AVATAR_FADE_FAR = 1.8;

/** Opacidade do avatar para uma distância de câmera (degrau suave, sem depender de FPS). */
function avatarOpacity(distance: number): number {
  const t = (distance - AVATAR_FADE_NEAR) / (AVATAR_FADE_FAR - AVATAR_FADE_NEAR);
  const clamped = Math.min(Math.max(t, 0), 1);
  return clamped * clamped * (3 - 2 * clamped); // smoothstep
}

const DEBUG_SOLID_BLOCKS: readonly SolidBlockOptions[] = [
  { id: 'curb', center: [5.4, 0.14, -1.5], size: [2.8, 0.28, 1.4] }, // meio-fio de 0,28 m (sobe andando)
  { id: 'crate', center: [3, 0.4, -3], size: [1.2, 0.8, 1.2] }, // caixote de 0,8 m (pular em cima)
  { id: 'platform', center: [-4, 0.6, -5], size: [4, 1.2, 3] }, // plataforma de 1,2 m (alcançável no pulo)
  { id: 'wall', center: [7, 1.2, 4], size: [0.8, 2.4, 6] }, // muro de 2,4 m (bloqueia e desliza)
  { id: 'tower', center: [-8, 1.6, 6], size: [3, 3.2, 3] }, // torre (obstáculo alto)
  { id: 'lift', center: [12, 1.2, -6], size: [2, 0.4, 2], motion: { axis: 'y', amplitude: 1, speed: 0.9 } }, // elevador 0,2–2,2 m
  { id: 'slider', center: [12, 0.5, 6], size: [2.4, 0.4, 1.6], motion: { axis: 'x', amplitude: 3, speed: 0.7 } }, // esteira 9–15 m

  // Percurso de teste: valida a API de nível (degraus, vão, plataforma alta e ponte estreita).
  // Sobe em 4 degraus de 0,28 m → jump de 2,25 m sobre o vão → plataforma de 1,2 m → ponte de 0,5 m.
  { id: 'course-step-1', center: [-3.5, 0.14, 12], size: [1, 0.28, 3] },
  { id: 'course-step-2', center: [-4.5, 0.28, 12], size: [1, 0.56, 3] },
  { id: 'course-step-3', center: [-5.5, 0.42, 12], size: [1, 0.84, 3] },
  { id: 'course-step-4', center: [-6.5, 0.56, 12], size: [1, 1.12, 3] },
  { id: 'course-landing', center: [-8.5, 0.56, 12], size: [3, 1.12, 3] }, // topo 1,12 m
  { id: 'course-island', center: [-13.5, 0.56, 12], size: [2.5, 1.12, 3] }, // vão de 2,25 m até o pouso
  { id: 'course-high', center: [-13.5, 0.6, 16], size: [3, 1.2, 3] }, // 1,2 m: exige pulo do chão
  { id: 'course-bridge', center: [-9.75, 0.6, 16], size: [4.5, 1.2, 0.5] }, // 0,5 m de largura
  { id: 'course-finish', center: [-6.5, 0.6, 16], size: [2, 1.2, 2] }, // plataforma final
];

/** Gatilhos do nível (não colidem): só informam `trigger:entered`/`trigger:exited`. */
const DEBUG_TRIGGER_BLOCKS: readonly TriggerBlockOptions[] = [
  // Chegada do percurso: cobre o topo da plataforma final (1,2 m até 3,4 m).
  { id: 'course-goal', center: [-6.5, 2.25, 16], size: [2, 2.3, 2] },
];

/**
 * Cena mínima de testes: ambiente, câmera e entidades.
 *
 * O core controla posição/rotação de `root` e emite eventos; ele não sabe como o
 * jogador é desenhado — `src/graphics/` decide isso ouvindo `entity:*`.
 *
 * Organização (ver ARCHITECTURE.md §2):
 *  - `EntityManager` — registro + eventos `entity:*`;
 *  - `PlayerController` — entrada → corpo, tuning do pulo;
 *  - `Entity`/`KinematicBody` — corpo, placeholder e transformação;
 *  - aqui — ambiente provisório, luzes, câmera e `world:ready`.
 */
export class WorldSandbox implements Updatable {
  readonly scene = new Scene();

  /** Geometria estática primeiro: a câmera usa o mundo de colisão ao ser criada. */
  private readonly collision = new CollisionWorld({ groundY: 0 });
  private readonly orbit = new OrbitCamera({ collision: this.collision });
  /** Câmera da cena — exposta para o `main.ts` renderizar. */
  readonly camera = this.orbit.camera;

  private readonly playHalfExtent: number;
  private readonly groundSize: number;
  private readonly solidMeshes = new Map<string, Mesh>();
  /** Blocos com `motion`: a malha precisa acompanhar a colisão a cada quadro. */
  private readonly movingSolidIds = new Set<string>();
  private readonly triggerMeshes = new Map<string, LineSegments>();
  /** Gatilhos em que o jogador está agora (para emitir entered/exited uma vez cada). */
  private readonly activeTriggers = new Set<string>();
  private readonly entities: EntityManager;
  private readonly player: Entity;
  private readonly playerController: PlayerController;
  private readonly lookDelta: LookDelta = { yaw: 0, pitch: 0 };
  /** Última distância de câmera publicada (m); `NaN` força a primeira emissão. */
  private lastCameraDistance = Number.NaN;
  private mode: SandboxMode = 'menu';
  private initialized = false;

  constructor(
    private readonly bus: EventBus,
    private readonly input: InputManager,
    options: WorldSandboxOptions = {},
  ) {
    this.groundSize = options.groundSize ?? 120;
    this.playHalfExtent = options.playHalfExtent ?? 20;

    this.entities = new EntityManager(bus);
    this.player = new Entity({
      id: PLAYER_ID,
      kind: 'player',
      dimensions: PLAYER_DIMENSIONS,
      bounds: this.playHalfExtent,
    });
    this.playerController = new PlayerController({
      input: this.input,
      camera: this.orbit,
      manager: this.entities,
      entity: this.player,
      collision: this.collision,
    });
  }

  /** Entidade do jogador local (posição/rotação controladas pelo core). */
  get playerEntity(): Entity {
    return this.player;
  }

  /** Geometria estática do mundo (piso + blocos sólidos). */
  get collisionWorld(): CollisionWorld {
    return this.collision;
  }

  /**
   * Cria um bloco sólido: colisão AABB **e** (por padrão) uma malha provisória
   * `debug:solid-<id>` que o graphics pode esconder quando houver arte própria.
   */
  addSolidBlock(options: SolidBlockOptions): string {
    const id = this.collision.addBox({
      center: options.center,
      size: options.size,
      id: options.id,
      motion: options.motion,
    });
    if (options.motion) this.movingSolidIds.add(id);
    if (options.debugMesh !== false) this.addSolidMesh(id, options.center, options.size);
    return id;
  }

  /** Remove colisão e malha provisória do bloco. */
  removeSolidBlock(id: string): boolean {
    this.movingSolidIds.delete(id);
    const mesh = this.solidMeshes.get(id);
    if (mesh) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      this.solidMeshes.delete(id);
    }
    return this.collision.removeBox(id);
  }

  /**
   * Monta a cena e emite `world:ready` + `entity:spawned`.
   * Chame DEPOIS de criar os listeners (ex.: VisualRegistry) para que recebam os eventos.
   */
  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    this.buildEnvironment();
    this.scene.add(this.player.root);
    this.snapCamera();

    // Contrato de cena: o graphics usa este evento para montar cenário/céu/props.
    this.bus.emit('world:ready', { scene: this.scene, playHalfExtent: this.playHalfExtent });

    this.entities.add(this.player);

    // O avatar do core some quando a câmera cola nele; o evento também serve ao graphics,
    // que desvanece o modelo real pelo mesmo critério.
    this.bus.on('camera:distance', ({ distance }) => {
      this.player.setPlaceholderOpacity(avatarOpacity(distance));
    });
  }

  setMode(mode: SandboxMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.playerController.setEnabled(mode === 'play');
    if (mode === 'play') this.snapCamera();
  }

  /** Volta o jogador ao centro (usado ao retornar ao menu). */
  resetPlayer(): void {
    this.playerController.reset();
    this.snapCamera();
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, elapsed: number): void {
    // 1) plataformas móveis andam primeiro; o delta delas carrega quem está apoiado.
    this.collision.update(elapsed);
    this.syncMovingSolidMeshes();
    // 2) corpos (o jogador consome o delta no início do próprio passo).
    this.playerController.update(dt);

    // 3) caiu fora do mundo? volta ao início (regra de jogo do sandbox, não do corpo).
    if (this.player.root.position.y < RESPAWN_Y) {
      this.entities.respawn(this.player);
      this.snapCamera();
    }

    // 4) gatilhos de volume (sem colisão): entrou/saiu uma vez cada.
    this.updateTriggers();

    // Arraste/zoom (só em jogo: no menu a órbita é automática).
    const look = this.input.consumeLook(this.lookDelta);
    const zoom = this.input.consumeZoom();
    if (this.mode === 'play') {
      this.orbit.rotate(look.yaw, look.pitch);
      this.orbit.zoom(zoom);
    }

    this.orbit.update(dt, this.player.root.position, this.mode, elapsed);
    this.publishCameraDistance();
  }

  /**
   * Publica a distância câmera ↔ foco só quando ela muda de verdade (histerese de 10 cm):
   * o graphics desvanece o avatar quando a câmera cola nele, e ninguém precisa de um
   * evento por quadro.
   */
  private publishCameraDistance(): void {
    const distance = this.orbit.distanceToFocus;
    if (Math.abs(distance - this.lastCameraDistance) <= CAMERA_DISTANCE_DEADBAND) return;
    this.lastCameraDistance = distance;
    this.bus.emit('camera:distance', { distance });
  }

  /* ------------------------------ câmera ------------------------------- */

  private snapCamera(): void {
    this.orbit.reset();
    this.orbit.snap(this.player.root.position);
  }

  /* ------------------------------ ambiente ----------------------------- */

  private buildEnvironment(): void {
    // DEBUG: céu e névoa são provisórios — o GFX monta o céu real em `world:ready`.
    const sky = new Color(0x0b1220);
    this.scene.background = sky;
    this.scene.fog = new Fog(sky, 30, 90);

    // Luzes: ficam sob responsabilidade do core (garantem legibilidade do avatar);
    // não são marcadas como `debug:` para o GFX não apagá-las por engano.
    this.buildLighting();
    this.buildDebugGround();

    for (const block of DEBUG_SOLID_BLOCKS) this.addSolidBlock(block);
    for (const trigger of DEBUG_TRIGGER_BLOCKS) this.addTriggerBox(trigger);
    for (const pit of PIT_BLOCKS) this.addPit(pit);
  }

  /**
   * Iluminação pensada para avatares de roupa escura sobre um cenário noturno:
   * ambiente azulado (hemisférica) + luz-chave com sombra + preenchimento frontal
   * + contraluz na silhueta. O resultado mantém o clima frio sem afundar o personagem.
   */
  private buildLighting(): void {
    // Céu azul (cima) + rebote arroxeado do chão (baixo). É o que impede as roupas
    // escuras de virarem silhueta preta no lado oposto à luz-chave.
    const ambient = new HemisphereLight(0xa8c6ff, 0x2e2743, 1.9);
    this.scene.add(ambient);

    // Luz-chave (lua): única fonte com sombra.
    const sun = new DirectionalLight(0xdbe7ff, 2.9);
    sun.position.set(14, 24, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const reach = this.playHalfExtent + 6;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 70 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    sun.target.position.set(0, 0, 0);
    this.scene.add(sun, sun.target);

    // Preenchimento frontal (sem sombra): devolve volume ao rosto/torso, que ficam
    // contra a luz-chave. Vem de perto da câmera padrão (+Z) e é levemente frio.
    const fill = new DirectionalLight(0x93b6ff, 1.15);
    fill.position.set(-7, 6, 14);
    this.scene.add(fill);

    // Contraluz quente (rim light): separa a silhueta escura do avatar do fundo azul.
    const rim = new DirectionalLight(0xffd7a8, 1.5);
    rim.position.set(-5, 8, -16);
    this.scene.add(rim);
  }

  /** Chão, grade e postes provisórios de depuração (substituíveis por arte). */
  private buildDebugGround(): void {
    const ground = new Mesh(
      new PlaneGeometry(this.groundSize, this.groundSize),
      new MeshStandardMaterial({ color: 0x222d42, roughness: 0.92, metalness: 0.02 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.markDebug(ground, 'ground');
    this.scene.add(ground);

    const grid = new GridHelper(this.playHalfExtent * 2, this.playHalfExtent * 2, 0x3c5a8a, 0x2a3a55);
    grid.position.y = 0.01;
    this.markDebug(grid, 'grid');
    this.scene.add(grid);

    // Postes marcando o limite da área jogável (decorativos, sem colisão).
    const postGeometry = new CylinderGeometry(0.18, 0.24, 1.4, 10);
    const postMaterial = new MeshStandardMaterial({ color: 0x5b7bb5, emissive: 0x0d1a33, roughness: 0.6 });
    const posts = new Group();
    const edge = this.playHalfExtent + 0.8;
    for (let i = -this.playHalfExtent; i <= this.playHalfExtent; i += 5) {
      for (const [x, z] of [
        [i, -edge],
        [i, edge],
        [-edge, i],
        [edge, i],
      ] as const) {
        const post = new Mesh(postGeometry, postMaterial);
        post.position.set(x, 0.7, z);
        post.castShadow = true;
        posts.add(post);
      }
    }
    this.markDebug(posts, 'posts');
    this.scene.add(posts);
  }

  /** Mantém as malhas `debug:solid-*` das plataformas móveis na posição da colisão. */
  /**
   * Abre um buraco no piso (o corpo cai) e monta o poço visual `debug:pit-<id>`.
   * O fundo do poço é só arte: quem devolve o jogador é a regra de respawn do `update`.
   */
  addPit(options: { id: string; center: readonly [number, number]; size: readonly [number, number] }): string {
    const id = this.collision.addVoid({ center: options.center, size: options.size, id: options.id });
    const well = new Mesh(
      new BoxGeometry(options.size[0], PIT_DEPTH, options.size[1]),
      new MeshStandardMaterial({ color: 0x05070c, roughness: 1, metalness: 0, side: DoubleSide }),
    );
    // Topo 1 cm acima do chão: cobre o plano sem z-fighting e lê como buraco de cima.
    well.position.set(options.center[0], -PIT_DEPTH / 2 + 0.01, options.center[1]);
    this.markDebug(well, `pit-${id}`);
    this.scene.add(well);
    return id;
  }

  /**
   * Cria um gatilho de volume (sem colisão) e o wireframe `debug:trigger-<id>`.
   * O jogador disparando `trigger:entered`/`trigger:exited`; quem consome mapeia o `id`.
   */
  addTriggerBox(options: TriggerBlockOptions): string {
    const id = this.collision.addTrigger({ center: options.center, size: options.size, id: options.id });
    const mesh = new LineSegments(
      new EdgesGeometry(new BoxGeometry(options.size[0], options.size[1], options.size[2])),
      triggerDebugMaterial(),
    );
    mesh.position.set(options.center[0], options.center[1], options.center[2]);
    this.markDebug(mesh, `trigger-${id}`);
    this.scene.add(mesh);
    this.triggerMeshes.set(id, mesh);
    return id;
  }

  /** Remove o gatilho e o wireframe (também esquece o estado "dentro"). */
  removeTriggerBox(id: string): boolean {
    const mesh = this.triggerMeshes.get(id);
    if (mesh) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      this.triggerMeshes.delete(id);
    }
    this.activeTriggers.delete(id);
    return this.collision.removeTrigger(id);
  }

  private updateTriggers(): void {
    const { position } = this.player.body;
    const inside = this.collision.triggerIdsInside(
      position.x,
      position.z,
      PLAYER_DIMENSIONS.radius,
      position.y,
      position.y + PLAYER_DIMENSIONS.height,
    );

    for (const id of inside) {
      if (this.activeTriggers.has(id)) continue;
      this.activeTriggers.add(id);
      this.bus.emit('trigger:entered', { id });
    }
    for (const id of [...this.activeTriggers]) {
      if (inside.includes(id)) continue;
      this.activeTriggers.delete(id);
      this.bus.emit('trigger:exited', { id });
    }
  }

  private syncMovingSolidMeshes(): void {
    for (const id of this.movingSolidIds) {
      const mesh = this.solidMeshes.get(id);
      const box = this.collision.boxById(id);
      if (!mesh || !box) continue;
      mesh.position.set((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2, (box.minZ + box.maxZ) / 2);
    }
  }

  private addSolidMesh(id: string, center: readonly [number, number, number], size: readonly [number, number, number]): void {
    const mesh = new Mesh(new BoxGeometry(size[0], size[1], size[2]), solidDebugMaterial());
    mesh.position.set(center[0], center[1], center[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.markDebug(mesh, `solid-${id}`);
    this.solidMeshes.set(id, mesh);
    this.scene.add(mesh);
  }

  /**
   * Etiqueta um nó como provisório: nome `debug:<papel>` e `userData.replaceable`.
   * O graphics pode esconder/remover esses nós (e só eles) ao montar o cenário real.
   */
  private markDebug(object: Object3D, role: string): void {
    object.name = `${DEBUG_NODE_PREFIX}${role}`;
    object.userData.replaceable = true;
  }
}

let solidMaterial: MeshStandardMaterial | null = null;

let triggerMaterial: LineBasicMaterial | null = null;

/** Material único dos wireframes de gatilho (âmbar, sem luz, substituível pelo GFX). */
function triggerDebugMaterial(): LineBasicMaterial {
  triggerMaterial ??= new LineBasicMaterial({ color: 0xffb547, transparent: true, opacity: 0.55 });
  return triggerMaterial;
}

/** Material único das malhas provisórias de bloco (menos materiais/draw calls). */
function solidDebugMaterial(): MeshStandardMaterial {
  solidMaterial ??= new MeshStandardMaterial({ color: 0x35507a, roughness: 0.85, metalness: 0.05 });
  return solidMaterial;
}
