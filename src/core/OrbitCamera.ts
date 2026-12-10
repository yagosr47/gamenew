import { PerspectiveCamera, Vector3 } from 'three';

/** `menu` = órbita automática; `play` = órbita controlada pelo jogador. */
export type CameraMode = 'menu' | 'play';

export interface OrbitCameraOptions {
  fov?: number;
  /** Raio da órbita em jogo (m). */
  distance?: number;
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
}

const DEFAULTS = {
  fov: 55,
  distance: 8.6,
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

/**
 * Câmera de terceira pessoa: orbita o jogador em torno de si.
 *
 * - `rotate()` recebe o arraste de `InputManager.consumeLook()` (radianos, já com sinal).
 * - `resolveMoveDirection()` converte o eixo de entrada em direção de mundo relativa à
 *   câmera — é isso que faz "W" significar "para dentro da tela" em qualquer ângulo.
 * - No menu a câmera ignora o arraste e orbita sozinha (`update` com modo `menu`).
 * - Suavizações usam `1 - Math.exp(-taxa * dt)` (independentes de FPS).
 */
export class OrbitCamera {
  readonly camera: PerspectiveCamera;

  private readonly options: ResolvedOptions;
  private readonly lookTarget = new Vector3();
  private readonly desiredTarget = new Vector3();
  private readonly desiredPosition = new Vector3();

  /** Ângulo em torno de +Y. 0 = câmera em +Z (atrás do "norte" da cena). */
  private yaw = 0;
  private pitch: number;

  constructor(options: OrbitCameraOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.pitch = this.options.pitch;
    this.camera = new PerspectiveCamera(this.options.fov, 1, 0.1, 400);
  }

  /** Volta ao enquadramento padrão: atrás do jogador, olhando para o centro. */
  reset(): void {
    this.yaw = 0;
    this.pitch = this.options.pitch;
    this.lookTarget.set(0, 0, 0);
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
    this.camera.position.lerp(this.desiredPosition, 1 - Math.exp(-this.options.followRate * dt));
    if (this.camera.position.y < MIN_CAMERA_HEIGHT) this.camera.position.y = MIN_CAMERA_HEIGHT;

    this.camera.lookAt(this.lookTarget);
  }

  /** Posiciona a câmera imediatamente atrás do foco (sem suavização). */
  snap(focus: Vector3): void {
    this.desiredTarget.copy(focus).setY(focus.y + this.options.lookHeight);
    this.lookTarget.copy(this.desiredTarget);
    this.computeOrbitPosition(this.lookTarget, this.camera.position);
    this.camera.lookAt(this.lookTarget);
  }

  /* ------------------------------------------------------------------ */

  private computeOrbitPosition(target: Vector3, out: Vector3): Vector3 {
    const cosPitch = Math.cos(this.pitch);
    return out.set(
      target.x + Math.sin(this.yaw) * this.options.distance * cosPitch,
      target.y + Math.sin(this.pitch) * this.options.distance,
      target.z + Math.cos(this.yaw) * this.options.distance * cosPitch,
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
