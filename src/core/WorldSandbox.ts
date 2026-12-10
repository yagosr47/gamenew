import {
  BoxGeometry,
  CapsuleGeometry,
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
  Vector3,
} from 'three';
import type { Object3D } from 'three';
import type { EventBus, LocomotionState } from './EventBus';
import type { Updatable } from './GameLoop';
import type { InputManager, LookDelta } from './InputManager';
import { OrbitCamera } from './OrbitCamera';

export type SandboxMode = 'menu' | 'play';

export interface WorldSandboxOptions {
  /** Lado do chão visível (m). */
  groundSize?: number;
  /** Meia-largura da área jogável (m). */
  playHalfExtent?: number;
}

/** Parâmetros de movimento. Unidades: metros e segundos. */
export const PLAYER_TUNING = {
  moveSpeed: 6,
  /** Quão rápido a velocidade converge para o alvo (1/s). */
  acceleration: 14,
  airControl: 0.35,
  jumpSpeed: 8,
  gravity: 24,
  turnSpeed: 12,
  walkThreshold: 0.4,
  /**
   * Perdão de tempo (s) para pular depois de sair do chão.
   * Torna o pulo confiável perto de bordas e no toque (onde o dedo chega tarde).
   */
  coyoteTime: 0.12,
  /** Tempo (s) que um toque de pulo fica guardado esperando o jogador pousar. */
  jumpBuffer: 0.12,
} as const;

/** Dimensões do placeholder (cápsula). Modelos reais devem seguir: origem nos pés, altura ~1.6 m. */
export const PLAYER_DIMENSIONS = { radius: 0.4, height: 1.6 } as const;

/**
 * Prefixo dos nós de ambiente que são **provisórios**. O graphics pode esconder/remover
 * qualquer nó cujo `name` comece com `debug:` e `userData.replaceable === true`
 * ao montar o cenário real (ver ARCHITECTURE.md §5.1).
 */
export const DEBUG_NODE_PREFIX = 'debug:';

const EMPTY_AXIS = { x: 0, y: 0 } as const;

interface PlayerEntity {
  readonly id: string;
  readonly root: Group;
  readonly placeholder: Mesh;
  readonly velocity: Vector3;
  grounded: boolean;
  state: LocomotionState;
}

/**
 * Cena mínima de testes: chão, luzes, câmera órbita-seguidora e um jogador placeholder.
 *
 * O core controla posição/rotação de `player.root` e emite eventos; ele não sabe
 * como o jogador é desenhado — `src/graphics/` decide isso ouvindo `entity:*`.
 *
 * O ambiente atual (chão, grade, postes, céu) é **provisório**: emite `world:ready`
 * para o graphics montar o cenário definitivo.
 */
export class WorldSandbox implements Updatable {
  readonly scene = new Scene();

  private readonly orbit = new OrbitCamera();
  /** Câmera da cena — exposta para o `main.ts` renderizar. */
  readonly camera = this.orbit.camera;

  private readonly player: PlayerEntity;
  private readonly playHalfExtent: number;
  private readonly groundSize: number;
  private readonly lookDelta: LookDelta = { yaw: 0, pitch: 0 };
  private readonly moveDirection = new Vector3();
  /** Tempo restante (s) de "coyote" — ver `PLAYER_TUNING.coyoteTime`. */
  private coyoteTimer = 0;
  /** Tempo restante (s) de um pulo guardado — ver `PLAYER_TUNING.jumpBuffer`. */
  private jumpBufferTimer = 0;
  private mode: SandboxMode = 'menu';
  private initialized = false;

  constructor(
    private readonly bus: EventBus,
    private readonly input: InputManager,
    options: WorldSandboxOptions = {},
  ) {
    this.groundSize = options.groundSize ?? 120;
    this.playHalfExtent = options.playHalfExtent ?? 20;
    this.player = this.createPlayer();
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

    this.bus.emit('entity:spawned', {
      id: this.player.id,
      kind: 'player',
      root: this.player.root,
      placeholder: this.player.placeholder,
    });
  }

  setMode(mode: SandboxMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === 'play') this.snapCamera();
  }

  /** Volta o jogador ao centro (usado ao retornar ao menu). */
  resetPlayer(): void {
    const { root, velocity } = this.player;
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    velocity.set(0, 0, 0);
    this.player.grounded = true;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.setState('idle');
    this.snapCamera();
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, elapsed: number): void {
    this.simulatePlayer(dt);

    // Arraste/zoom (só em jogo: no menu a órbita é automática).
    const look = this.input.consumeLook(this.lookDelta);
    const zoom = this.input.consumeZoom();
    if (this.mode === 'play') {
      this.orbit.rotate(look.yaw, look.pitch);
      this.orbit.zoom(zoom);
    }

    this.orbit.update(dt, this.player.root.position, this.mode, elapsed);
  }

  /* ------------------------------ jogador ------------------------------ */

  private createPlayer(): PlayerEntity {
    const root = new Group();
    root.name = 'player';

    const { radius, height } = PLAYER_DIMENSIONS;
    const body = new Mesh(
      new CapsuleGeometry(radius, height - radius * 2, 8, 16),
      new MeshStandardMaterial({ color: 0xffb547, roughness: 0.45, metalness: 0.1 }),
    );
    body.name = 'placeholder';
    body.position.y = height / 2; // origem do root = pés
    body.castShadow = true;

    // DEBUG: "visor" indicando a frente (+Z local) — só para depuração, some com o modelo real.
    const visor = new Mesh(
      new BoxGeometry(radius * 1.1, 0.16, 0.18),
      new MeshStandardMaterial({ color: 0x1b2333, roughness: 0.2, metalness: 0.6 }),
    );
    visor.position.set(0, height * 0.2, radius * 0.85);
    body.add(visor);

    root.add(body);
    return {
      id: 'player',
      root,
      placeholder: body,
      velocity: new Vector3(),
      grounded: true,
      state: 'idle',
    };
  }

  private simulatePlayer(dt: number): void {
    const { root, velocity } = this.player;
    const tuning = PLAYER_TUNING;
    const playing = this.mode === 'play' && this.input.isEnabled;

    // Movimento relativo à câmera: "frente" é para onde a câmera olha, no plano XZ.
    const axis = playing ? this.input.getMoveAxis() : EMPTY_AXIS;
    const direction = this.orbit.resolveMoveDirection(axis.x, axis.y, this.moveDirection);
    const targetVx = direction.x * tuning.moveSpeed;
    const targetVz = direction.z * tuning.moveSpeed;
    const control = this.player.grounded ? 1 : tuning.airControl;
    const blend = 1 - Math.exp(-tuning.acceleration * control * dt);
    velocity.x += (targetVx - velocity.x) * blend;
    velocity.z += (targetVz - velocity.z) * blend;

    // Confiabilidade do pulo: guarda o toque (`jumpBuffer`) e tolera alguns
    // milissegundos fora do chão (`coyoteTime`). Ambos usam só `dt` — nunca relógio.
    if (playing && this.input.consumeJump()) this.jumpBufferTimer = tuning.jumpBuffer;
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    this.coyoteTimer = this.player.grounded
      ? tuning.coyoteTime
      : Math.max(0, this.coyoteTimer - dt);

    if (playing && this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      velocity.y = tuning.jumpSpeed;
      this.player.grounded = false;
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      this.bus.emit('entity:jumped', { id: this.player.id });
    }

    velocity.y -= tuning.gravity * dt;
    root.position.addScaledVector(velocity, dt);

    if (root.position.y <= 0) {
      if (!this.player.grounded) {
        this.player.grounded = true;
        this.bus.emit('entity:landed', { id: this.player.id, impactSpeed: Math.max(0, -velocity.y) });
      }
      root.position.y = 0;
      velocity.y = 0;
    }

    const limit = this.playHalfExtent;
    root.position.x = Math.min(Math.max(root.position.x, -limit), limit);
    root.position.z = Math.min(Math.max(root.position.z, -limit), limit);

    const horizontalSpeed = Math.hypot(velocity.x, velocity.z);
    if (horizontalSpeed > 0.1) {
      const targetYaw = Math.atan2(velocity.x, velocity.z);
      const delta = Math.atan2(Math.sin(targetYaw - root.rotation.y), Math.cos(targetYaw - root.rotation.y));
      root.rotation.y += delta * (1 - Math.exp(-tuning.turnSpeed * dt));
    }

    let next: LocomotionState;
    if (!this.player.grounded) next = velocity.y > 0 ? 'jump' : 'fall';
    else next = horizontalSpeed > tuning.walkThreshold ? 'walk' : 'idle';
    this.setState(next);

    this.bus.emit('entity:moved', {
      id: this.player.id,
      position: root.position,
      velocity,
      grounded: this.player.grounded,
    });
  }

  private setState(next: LocomotionState): void {
    const previous = this.player.state;
    if (previous === next) return;
    this.player.state = next;
    this.bus.emit('entity:state', { id: this.player.id, state: next, previous });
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
