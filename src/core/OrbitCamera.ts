import { PerspectiveCamera, Vector3 } from 'three';
import type { CollisionWorld } from './CollisionWorld';

/** `menu` = órbita automática; `play` = órbita controlada pelo jogador. */
export type CameraMode = 'menu' | 'play';

export interface OrbitCameraOptions {
  fov?: number;
  /** Raio da órbita em jogo (m). */
  distance?: number;
  /** Limites do zoom (m). */
  minDistance?: number;
  maxDistance?: number;
  /** Sensibilidade do zoom por "passo" (roda do mouse / pinça). */
  zoomRate?: number;
  /** Elevação inicial em jogo (rad). */
  pitch?: number;
  minPitch?: number;
  maxPitch?: number;
  /** Altura do ponto observado acima dos pés do jogador (m). */
  lookHeight?: number;
  /** Giro automático do menu (rad/s). */
  menuOrbitSpeed?: number;
  /** Raio da órbita automática do menu (m). */
  menuOrbitRadius?: number;
  /** Altura da câmera no menu (m). */
  menuOrbitHeight?: number;
  /** Suavização da posição da câmera (1/s). */
  followRate?: number;
  /** Suavização do ponto observado (1/s). */
  lookRate?: number;
  /**
   * Geometria estática do mundo. Com ela a câmera encurta a órbita quando um sólido
   * fica entre o jogador e a câmera (nunca atravessa parede). Opcional.
   */
  collision?: CollisionWorld;
}

const DEFAULTS = {
  fov: 55,
  distance: 8.6,
  minDistance: 4.8,
  maxDistance: 13,
  zoomRate: 0.12,
  pitch: 0.4,
  minPitch: 0.06,
  maxPitch: 1.15,
  lookHeight: 1.15,
  menuOrbitSpeed: 0.12,
  menuOrbitRadius: 13,
  menuOrbitHeight: 6,
  followRate: 7,
  lookRate: 12,
} as const;

type ResolvedOptions = { [K in keyof typeof DEFAULTS]: number };

/** Altura mínima da câmera acima do chão (m) — evita "enterrar" a câmera no arraste. */
const MIN_CAMERA_HEIGHT = 0.45;
/** Folga da câmera contra os sólidos (m): o raio é inflado nesse valor. */
const CAMERA_CLEARANCE = 0.25;
/**
 * Distância mínima ao foco quando há obstáculo colado (m). É menor que a folga de propósito:
 * ficar perto do avatar incomoda, ficar **dentro** da parede quebra a leitura da cena.
 */
const MIN_OBSTACLE_GAP = 0.15;

/**
 * Câmera de terceira pessoa: orbita o jogador em torno de si.
 *
 * - `rotate()` recebe o arraste de `InputManager.consumeLook()` (radianos, já com sinal).
 * - `zoom()` recebe o impulso de `InputManager.consumeZoom()` (roda do mouse/pinça).
 * - `resolveMoveDirection()` converte o eixo de entrada em direção de mundo relativa à
 *   câmera — é isso que faz "W" significar "para dentro da tela" em qualquer ângulo.
 * - No menu a câmera ignora o arraste e orbita sozinha (`update` com modo `menu`).
 * - Suavizações usam `1 - Math.exp(-taxa * dt)` (independentes de FPS).
 */
export class OrbitCamera {
  readonly camera: PerspectiveCamera;

  private readonly options: ResolvedOptions;
  private readonly collision: CollisionWorld | undefined;
  private readonly lookTarget = new Vector3();
  private readonly desiredTarget = new Vector3();
  private readonly desiredPosition = new Vector3();
  private readonly cameraDirection = new Vector3();

  /** Ângulo em torno de +Y. 0 = câmera em +Z (atrás do "norte" da cena). */
  private yaw = 0;
  private pitch: number;
  private distance: number;

  constructor(options: OrbitCameraOptions = {}) {
    this.options = {
      fov: options.fov ?? DEFAULTS.fov,
      distance: options.distance ?? DEFAULTS.distance,
      minDistance: options.minDistance ?? DEFAULTS.minDistance,
      maxDistance: options.maxDistance ?? DEFAULTS.maxDistance,
      zoomRate: options.zoomRate ?? DEFAULTS.zoomRate,
      pitch: options.pitch ?? DEFAULTS.pitch,
      minPitch: options.minPitch ?? DEFAULTS.minPitch,
      maxPitch: options.maxPitch ?? DEFAULTS.maxPitch,
      lookHeight: options.lookHeight ?? DEFAULTS.lookHeight,
      menuOrbitSpeed: options.menuOrbitSpeed ?? DEFAULTS.menuOrbitSpeed,
      menuOrbitRadius: options.menuOrbitRadius ?? DEFAULTS.menuOrbitRadius,
      menuOrbitHeight: options.menuOrbitHeight ?? DEFAULTS.menuOrbitHeight,
      followRate: options.followRate ?? DEFAULTS.followRate,
      lookRate: options.lookRate ?? DEFAULTS.lookRate,
    };
    this.collision = options.collision;
    this.pitch = this.options.pitch;
    this.distance = this.options.distance;
    this.camera = new PerspectiveCamera(this.options.fov, 1, 0.1, 400);
  }

  /** Distância atual da órbita (m) — útil para depuração/HUD. */
  get orbitDistance(): number {
    return this.distance;
  }

  /**
   * Distância real entre a câmera e o ponto observado (m), depois do encurtamento por
   * sólidos. É o que o graphics usa para decidir se desvanece o avatar.
   */
  get distanceToFocus(): number {
    return this.camera.position.distanceTo(this.lookTarget);
  }

  /** Volta ao enquadramento padrão: atrás do jogador, olhando para o centro. */
  reset(): void {
    this.yaw = 0;
    this.pitch = this.options.pitch;
    this.distance = this.options.distance;
    this.lookTarget.set(0, 0, 0);
  }

  /**
   * Aproxima/afasta a câmera. `impulse` é contínuo e aditivo (1 ≈ um "clique" da roda
   * do mouse): positivo aproxima, negativo afasta. Exponencial para o zoom ser uniforme
   * em qualquer distância, com limites `minDistance`..`maxDistance`.
   */
  zoom(impulse: number): void {
    if (impulse === 0) return;
    const factor = Math.exp(-impulse * this.options.zoomRate);
    const { minDistance, maxDistance } = this.options;
    this.distance = Math.min(Math.max(this.distance * factor, minDistance), maxDistance);
  }

  /** Gira a órbita. `yaw` positivo gira a câmera para a esquerda do jogador. */
  rotate(yawDelta: number, pitchDelta: number): void {
    if (yawDelta === 0 && pitchDelta === 0) return;

    this.yaw += yawDelta;
    // Mantém o ângulo pequeno (precisão de float e legibilidade em depuração).
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    else if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;

    const { minPitch, maxPitch } = this.options;
    this.pitch = Math.min(Math.max(this.pitch + pitchDelta, minPitch), maxPitch);
  }

  /**
   * Direção de mundo (plano XZ) correspondente ao eixo de entrada da câmera atual.
   * `x` = direita do jogador na tela, `y` = frente (para dentro da tela).
   */
  resolveMoveDirection(axisX: number, axisY: number, out: Vector3): Vector3 {
    if (axisX === 0 && axisY === 0) return out.set(0, 0, 0);

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // Frente da câmera no chão: (-sin, 0, -cos). Direita: (cos, 0, -sin).
    return out.set(axisX * cos - axisY * sin, 0, -axisX * sin - axisY * cos);
  }

  /** Atualiza a câmera. `focus` é a posição dos pés do jogador. */
  update(dt: number, focus: Vector3, mode: CameraMode, elapsed: number): void {
    if (mode === 'menu') {
      this.updateMenuOrbit(focus, elapsed);
      return;
    }

    this.desiredTarget.copy(focus).setY(focus.y + this.options.lookHeight);
    this.lookTarget.lerp(this.desiredTarget, 1 - Math.exp(-this.options.lookRate * dt));

    this.computeOrbitPosition(this.lookTarget, this.desiredPosition);
    this.keepCameraClear(this.lookTarget, this.desiredPosition);

    this.camera.position.lerp(this.desiredPosition, 1 - Math.exp(-this.options.followRate * dt));
    // A posição interpolada também é encurtada: em deslocamento rápido a câmera
    // não pode "atravessar" a parede entre um quadro e outro.
    this.keepCameraClear(this.lookTarget, this.camera.position);
    if (this.camera.position.y < MIN_CAMERA_HEIGHT) this.camera.position.y = MIN_CAMERA_HEIGHT;

    this.camera.lookAt(this.lookTarget);
  }

  /** Posiciona a câmera imediatamente atrás do foco (sem suavização). */
  snap(focus: Vector3): void {
    this.desiredTarget.copy(focus).setY(focus.y + this.options.lookHeight);
    this.lookTarget.copy(this.desiredTarget);
    this.computeOrbitPosition(this.lookTarget, this.camera.position);
    this.keepCameraClear(this.lookTarget, this.camera.position);
    if (this.camera.position.y < MIN_CAMERA_HEIGHT) this.camera.position.y = MIN_CAMERA_HEIGHT;
    this.camera.lookAt(this.lookTarget);
  }

  /**
   * Encurta a câmera até o primeiro sólido entre o foco e ela (muta `point`).
   * Sem `collision`, não faz nada.
   */
  private keepCameraClear(origin: Vector3, point: Vector3): void {
    const collision = this.collision;
    if (!collision) return;

    this.cameraDirection.copy(point).sub(origin);
    const distance = this.cameraDirection.length();
    if (distance < 1e-4) return;

    this.cameraDirection.divideScalar(distance);
    // O raio vai inflado: `free` já é a distância até a folga, não até a face do sólido.
    const free = collision.raycastDistance(origin, this.cameraDirection, distance, CAMERA_CLEARANCE);
    if (free >= distance) return;

    const safe = Math.max(free, MIN_OBSTACLE_GAP);
    point.copy(origin).addScaledVector(this.cameraDirection, Math.min(safe, distance));
  }

  /* ------------------------------------------------------------------ */

  private computeOrbitPosition(target: Vector3, out: Vector3): Vector3 {
    const cosPitch = Math.cos(this.pitch);
    return out.set(
      target.x + Math.sin(this.yaw) * this.distance * cosPitch,
      target.y + Math.sin(this.pitch) * this.distance,
      target.z + Math.cos(this.yaw) * this.distance * cosPitch,
    );
  }

  private updateMenuOrbit(focus: Vector3, elapsed: number): void {
    const angle = elapsed * this.options.menuOrbitSpeed;
    this.camera.position.set(
      focus.x + Math.sin(angle) * this.options.menuOrbitRadius,
      this.options.menuOrbitHeight,
      focus.z + Math.cos(angle) * this.options.menuOrbitRadius,
    );
    this.lookTarget.copy(focus).setY(this.options.lookHeight);
    this.camera.lookAt(this.lookTarget);
  }
}
