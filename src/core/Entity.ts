import { BoxGeometry, CapsuleGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import type { Object3D } from 'three';
import type { EntityKind, LocomotionState } from './EventBus';
import { KinematicBody } from './KinematicBody';

/** Dimensões de um corpo humanoide (m). Origem nos pés, frente +Z local. */
export interface EntityDimensions {
  readonly radius: number;
  readonly height: number;
}

export interface EntityOptions {
  readonly id: string;
  readonly kind: EntityKind;
  dimensions: EntityDimensions;
  /** Meia-largura da área jogável (m). */
  bounds?: number;
  groundY?: number;
}

/**
 * Uma entidade do mundo: `root` (transformação, propriedade do core), `placeholder`
 * (malha provisória que o graphics pode esconder) e corpo cinemático.
 *
 * Não emite eventos — quem fala com o EventBus é o {@link EntityManager}. Assim existe
 * um único lugar que emite `entity:*` e é fácil auditar a ordem dos eventos.
 */
export class Entity {
  readonly id: string;
  readonly kind: EntityKind;
  readonly root = new Group();
  readonly placeholder: Object3D;
  readonly body: KinematicBody;
  /** Estado de locomoção atual (publicado via `entity:state` pelo manager). */
  state: LocomotionState = 'idle';
  /** Opacidade atual do placeholder (1 = opaco). Evita reescrever material sem mudança. */
  private placeholderOpacity = 1;

  constructor(options: EntityOptions) {
    this.id = options.id;
    this.kind = options.kind;
    this.root.name = options.id;
    this.placeholder = createPlaceholder(options.dimensions);
    this.root.add(this.placeholder);
    this.body = new KinematicBody({
      position: this.root.position,
      bounds: options.bounds,
      groundY: options.groundY,
      radius: options.dimensions.radius,
      height: options.dimensions.height,
    });
  }

  /** Volta ao centro do mapa, olhando para +Z, sem velocidade. */
  reset(): void {
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.body.reset();
  }

  /**
   * Desvanece o **placeholder do core** (0 = invisível, 1 = opaco) sem tocar em `visible`:
   * o graphics continua dono desse flag quando troca pelo modelo real. Usado quando a
   * câmera cola no avatar (`camera:distance`) e o modelo encheria a tela.
   */
  setPlaceholderOpacity(alpha: number): void {
    const value = Math.min(Math.max(alpha, 0), 1);
    if (Math.abs(value - this.placeholderOpacity) < 0.01) return;
    this.placeholderOpacity = value;

    const transparent = value < 0.999;
    this.placeholder.traverse((child) => {
      const mesh = child as Mesh;
      const material = mesh.material;
      if (!isFadeable(material)) return;
      material.opacity = value;
      material.transparent = transparent;
      material.depthWrite = !transparent;
      mesh.castShadow = value > 0.5; // sem sombra fantasma enquanto some
    });
  }

  /**
   * Gira o `root` em Y na direção do movimento horizontal, com suavização
   * independente de FPS. A frente do personagem é +Z local (ARCHITECTURE.md §5).
   */
  faceMovement(dt: number, turnSpeed: number, minSpeed = 0.1): void {
    const { velocity } = this.body;
    if (Math.hypot(velocity.x, velocity.z) <= minSpeed) return;

    const targetYaw = Math.atan2(velocity.x, velocity.z);
    const delta = Math.atan2(
      Math.sin(targetYaw - this.root.rotation.y),
      Math.cos(targetYaw - this.root.rotation.y),
    );
    this.root.rotation.y += delta * (1 - Math.exp(-turnSpeed * dt));
  }
}

function isFadeable(material: unknown): material is MeshStandardMaterial {
  return material instanceof MeshStandardMaterial;
}

/**
 * Malha provisória do core (cápsula + visor de depuração).
 * O graphics só alterna `placeholder.visible`; se o modelo falhar, ela continua visível.
 */
function createPlaceholder({ radius, height }: EntityDimensions): Mesh {
  const body = new Mesh(
    new CapsuleGeometry(radius, Math.max(height - radius * 2, 0.1), 8, 16),
    new MeshStandardMaterial({ color: 0xffb547, roughness: 0.45, metalness: 0.1 }),
  );
  body.name = 'placeholder';
  body.position.y = height / 2; // origem do root = pés
  body.castShadow = true;

  // DEBUG: "visor" indicando a frente (+Z local) — some quando o modelo real chega.
  const visor = new Mesh(
    new BoxGeometry(radius * 1.1, 0.16, 0.18),
    new MeshStandardMaterial({ color: 0x1b2333, roughness: 0.2, metalness: 0.6 }),
  );
  visor.position.set(0, height * 0.2, radius * 0.85);
  body.add(visor);

  return body;
}
