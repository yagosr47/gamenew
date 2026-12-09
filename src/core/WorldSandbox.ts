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
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
} from 'three';
import type { EventBus, LocomotionState } from './EventBus';
import type { Updatable } from './GameLoop';
import type { InputManager } from './InputManager';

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
} as const;

/** Dimensões do placeholder (cápsula). Modelos reais devem seguir: origem nos pés, altura ~1.6 m. */
export const PLAYER_DIMENSIONS = { radius: 0.4, height: 1.6 } as const;

const CAMERA_OFFSET = new Vector3(0, 4.5, 8);
const CAMERA_LOOK_HEIGHT = 1.1;
const MENU_ORBIT = { radius: 13, height: 6, speed: 0.12 } as const;

interface PlayerEntity {
  readonly id: string;
  readonly root: Group;
  readonly placeholder: Mesh;
  readonly velocity: Vector3;
  grounded: boolean;
  state: LocomotionState;
}

/**
 * Cena mínima de testes: chão, luzes, câmera seguidora e um jogador placeholder.
 *
 * O core controla posição/rotação de `player.root` e emite eventos; ele não sabe
 * como o jogador é desenhado — `src/graphics/` decide isso ouvindo `entity:*`.
 */
export class WorldSandbox implements Updatable {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(55, 1, 0.1, 400);

  private readonly player: PlayerEntity;
  private readonly playHalfExtent: number;
  private readonly groundSize: number;
  private readonly lookTarget = new Vector3();
  private readonly desiredCamera = new Vector3();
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
   * Monta a cena e emite `entity:spawned`.
   * Chame DEPOIS de criar os listeners (ex.: VisualRegistry) para que recebam o evento.
   */
  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    this.buildEnvironment();
    this.scene.add(this.player.root);
    this.snapCamera();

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
    this.setState('idle');
    this.snapCamera();
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, elapsed: number): void {
    this.simulatePlayer(dt);
    if (this.mode === 'menu') this.orbitCamera(elapsed);
    else this.followCamera(dt);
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

    // "Visor" indicando a frente (+Z local) — só para depuração.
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

    // Câmera olha para -Z: "frente" = -Z, "direita" = +X.
    const axis = playing ? this.input.getMoveAxis() : { x: 0, y: 0 };
    const targetVx = axis.x * tuning.moveSpeed;
    const targetVz = -axis.y * tuning.moveSpeed;
    const control = this.player.grounded ? 1 : tuning.airControl;
    const blend = 1 - Math.exp(-tuning.acceleration * control * dt);
    velocity.x += (targetVx - velocity.x) * blend;
    velocity.z += (targetVz - velocity.z) * blend;

    if (playing && this.input.consumeJump() && this.player.grounded) {
      velocity.y = tuning.jumpSpeed;
      this.player.grounded = false;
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

  private followCamera(dt: number): void {
    const position = this.player.root.position;
    this.desiredCamera.copy(position).add(CAMERA_OFFSET);
    this.camera.position.lerp(this.desiredCamera, 1 - Math.exp(-6 * dt));
    this.lookTarget.lerp(
      this.desiredCamera.copy(position).setY(position.y + CAMERA_LOOK_HEIGHT),
      1 - Math.exp(-10 * dt),
    );
    this.camera.lookAt(this.lookTarget);
  }

  private orbitCamera(elapsed: number): void {
    const angle = elapsed * MENU_ORBIT.speed;
    const center = this.player.root.position;
    this.camera.position.set(
      center.x + Math.sin(angle) * MENU_ORBIT.radius,
      MENU_ORBIT.height,
      center.z + Math.cos(angle) * MENU_ORBIT.radius,
    );
    this.lookTarget.copy(center).setY(CAMERA_LOOK_HEIGHT);
    this.camera.lookAt(this.lookTarget);
  }

  private snapCamera(): void {
    const position = this.player.root.position;
    this.camera.position.copy(position).add(CAMERA_OFFSET);
    this.lookTarget.copy(position).setY(position.y + CAMERA_LOOK_HEIGHT);
    this.camera.lookAt(this.lookTarget);
  }

  /* ------------------------------ ambiente ----------------------------- */

  private buildEnvironment(): void {
    const sky = new Color(0x0b1220);
    this.scene.background = sky;
    this.scene.fog = new Fog(sky, 30, 90);

    this.scene.add(new HemisphereLight(0xbcd4ff, 0x1a1408, 1.1));

    const sun = new DirectionalLight(0xfff1dc, 2.4);
    sun.position.set(12, 22, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const reach = this.playHalfExtent + 6;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 70 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0005;
    this.scene.add(sun, sun.target);

    const ground = new Mesh(
      new PlaneGeometry(this.groundSize, this.groundSize),
      new MeshStandardMaterial({ color: 0x1c2638, roughness: 0.95 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.name = 'ground';
    this.scene.add(ground);

    const grid = new GridHelper(this.playHalfExtent * 2, this.playHalfExtent * 2, 0x3c5a8a, 0x2a3a55);
    grid.position.y = 0.01;
    this.scene.add(grid);

    // Postes marcando o limite da área jogável (decorativos, sem colisão).
    const postGeometry = new CylinderGeometry(0.18, 0.24, 1.4, 10);
    const postMaterial = new MeshStandardMaterial({ color: 0x5b7bb5, emissive: 0x0d1a33, roughness: 0.6 });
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
        this.scene.add(post);
      }
    }
  }
}
