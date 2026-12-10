import {
  Color,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Scene,
} from 'three';
import type { Object3D } from 'three';
import type { EventBus } from './EventBus';
import { Entity } from './Entity';
import { EntityManager } from './EntityManager';
import type { Updatable } from './GameLoop';
import type { InputManager, LookDelta } from './InputManager';
import { OrbitCamera } from './OrbitCamera';
import { PlayerController } from './PlayerController';

export type SandboxMode = 'menu' | 'play';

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

  private readonly orbit = new OrbitCamera();
  /** Câmera da cena — exposta para o `main.ts` renderizar. */
  readonly camera = this.orbit.camera;

  private readonly playHalfExtent: number;
  private readonly groundSize: number;
  private readonly entities: EntityManager;
  private readonly player: Entity;
  private readonly playerController: PlayerController;
  private readonly lookDelta: LookDelta = { yaw: 0, pitch: 0 };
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
    });
  }

  /** Entidade do jogador local (posição/rotação controladas pelo core). */
  get playerEntity(): Entity {
    return this.player;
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
    this.playerController.update(dt);

    // Arraste/zoom (só em jogo: no menu a órbita é automática).
    const look = this.input.consumeLook(this.lookDelta);
    const zoom = this.input.consumeZoom();
    if (this.mode === 'play') {
      this.orbit.rotate(look.yaw, look.pitch);
      this.orbit.zoom(zoom);
    }

    this.orbit.update(dt, this.player.root.position, this.mode, elapsed);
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

  /**
   * Etiqueta um nó como provisório: nome `debug:<papel>` e `userData.replaceable`.
   * O graphics pode esconder/remover esses nós (e só eles) ao montar o cenário real.
   */
  private markDebug(object: Object3D, role: string): void {
    object.name = `${DEBUG_NODE_PREFIX}${role}`;
    object.userData.replaceable = true;
  }
}
