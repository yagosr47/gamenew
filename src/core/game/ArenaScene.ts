import {
  BoxGeometry,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  RingGeometry,
  Scene,
  TorusGeometry,
  Vector3,
} from 'three';
import { CollisionWorld } from '../CollisionWorld';
import type { Fighter, Team } from './Fighter';

/** Meia-largura (X) e meia-profundidade (Z) da arena jogável, em metros. */
export const ARENA_HALF_WIDTH = 15;
export const ARENA_HALF_DEPTH = 12;

export const TEAM_COLORS: Record<Team, number> = { blue: 0x4f8cff, red: 0xff5a4d };

interface CoverBlock {
  readonly id: string;
  readonly center: readonly [number, number, number];
  readonly size: readonly [number, number, number];
}

/**
 * Obstáculos da arena, **simétricos**: o que existe no lado azul existe no vermelho.
 * É o que garante que a partida não seja injusta por layout (ver ARCHITECTURE §12).
 */
const COVER_BLOCKS: readonly CoverBlock[] = [
  // Murais centrais (bloqueiam a linha de tiro do meio)
  { id: 'cover-mid-n', center: [0, 1.1, -3.2], size: [6, 2.2, 1.1] },
  { id: 'cover-mid-s', center: [0, 1.1, 3.2], size: [6, 2.2, 1.1] },
  // Caixas junto aos murais
  { id: 'cover-box-n1', center: [-4.6, 0.6, -1.6], size: [1.6, 1.2, 1.6] },
  { id: 'cover-box-n2', center: [4.6, 0.6, -1.6], size: [1.6, 1.2, 1.6] },
  { id: 'cover-box-s1', center: [-4.6, 0.6, 1.6], size: [1.6, 1.2, 1.6] },
  { id: 'cover-box-s2', center: [4.6, 0.6, 1.6], size: [1.6, 1.2, 1.6] },
  // Colunas laterais
  { id: 'cover-col-w', center: [-9.5, 1.4, 0], size: [1.4, 2.8, 1.4] },
  { id: 'cover-col-e', center: [9.5, 1.4, 0], size: [1.4, 2.8, 1.4] },
  // Coberturas de spawn (protegem a saída)
  { id: 'cover-spawn-w', center: [-7.5, 1.2, -8.2], size: [1.2, 2.4, 3.2] },
  { id: 'cover-spawn-e', center: [7.5, 1.2, -8.2], size: [1.2, 2.4, 3.2] },
  { id: 'cover-spawn-w2', center: [-7.5, 1.2, 8.2], size: [1.2, 2.4, 3.2] },
  { id: 'cover-spawn-e2', center: [7.5, 1.2, 8.2], size: [1.2, 2.4, 3.2] },
];

/** Pontos de nascimento por time (índice = slot do lutador). */
export interface SpawnPoints {
  readonly blue: readonly Vector3[];
  readonly red: readonly Vector3[];
}

export function createSpawnPoints(): SpawnPoints {
  const blue = [-3.2, 0, 3.2].map((x) => new Vector3(x, 0, 9.4));
  const red = [-3.2, 0, 3.2].map((x) => new Vector3(x, 0, -9.4));
  return { blue, red };
}

/**
 * Cena + colisão da arena. Só geometria e luz: nada de combate aqui (isso é do `Match`).
 * Tudo que é provisório leva nome `arena:` para o GFX poder trocar por arte depois.
 */
export class ArenaScene {
  readonly scene = new Scene();
  readonly collision = new CollisionWorld({ groundY: 0 });
  readonly spawns = createSpawnPoints();
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor() {
    const sky = new Color(0x0a0f1c);
    this.scene.background = sky;
    this.scene.fog = new Fog(sky, 34, 78);

    // Luz principal vinda de cima: leitura clara dos times sem depender do GFX.
    const ambient = new HemisphereLight(0xbfd4ff, 0x241f33, 2.1);
    this.scene.add(ambient);

    const key = new DirectionalLight(0xf2f6ff, 2.4);
    key.position.set(10, 22, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 60 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.bias = -0.0006;
    this.scene.add(key, key.target);

    this.buildFloor();
    this.buildWalls();
    for (const block of COVER_BLOCKS) this.addBlock(block);
  }

  /** Trilha circular no chão embaixo de cada lutador (leitura de time na hora). */
  createTeamRing(team: Team): Mesh {
    const geometry = new RingGeometry(0.5, 0.62, 24);
    const material = new MeshStandardMaterial({
      color: TEAM_COLORS[team],
      emissive: new Color(TEAM_COLORS[team]).multiplyScalar(0.35),
      roughness: 0.7,
      transparent: true,
      opacity: 0.9,
    });
    const ring = new Mesh(geometry, material);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    ring.name = `arena:ring-${team}`;
    this.disposables.push(geometry, material);
    return ring;
  }

  /**
   * Faixa no peito com a cor do time. Serve para ler o time **mesmo com o modelo de
   * personagem carregado** (o modelo é do graphics; o core só acrescenta esta peça).
   */
  createTeamMarker(team: Team): Mesh {
    const geometry = new TorusGeometry(0.34, 0.055, 8, 20);
    const material = new MeshStandardMaterial({
      color: TEAM_COLORS[team],
      emissive: new Color(TEAM_COLORS[team]),
      emissiveIntensity: 0.6,
      roughness: 0.5,
      metalness: 0.1,
    });
    const marker = new Mesh(geometry, material);
    marker.rotation.x = Math.PI / 2;
    marker.position.y = 1.05;
    marker.name = `arena:marker-${team}`;
    this.disposables.push(geometry, material);
    return marker;
  }

  /** Pinta o placeholder do lutador com a cor do time (sem tocar no que o GFX controla). */
  tintPlaceholder(fighter: Fighter): void {
    const color = new Color(TEAM_COLORS[fighter.team]);
    const accent = new Color(fighter.brawler.color);
    fighter.entity.placeholder.traverse((child) => {
      if (!(child instanceof Mesh) || !(child.material instanceof MeshStandardMaterial)) return;
      const isBody = child.name === 'placeholder';
      child.material = (child.material as MeshStandardMaterial).clone();
      (child.material as MeshStandardMaterial).color.copy(isBody ? color : accent);
      this.disposables.push(child.material as MeshStandardMaterial);
    });
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    this.scene.clear();
    this.collision.clear();
  }

  private buildFloor(): void {
    const geometry = new PlaneGeometry(ARENA_HALF_WIDTH * 2 + 8, ARENA_HALF_DEPTH * 2 + 8);
    const material = new MeshStandardMaterial({ color: 0x1a2536, roughness: 0.95, metalness: 0.02 });
    const floor = new Mesh(geometry, material);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.name = 'arena:floor';
    this.scene.add(floor);
    this.disposables.push(geometry, material);

    // Faixa de cada time no chão (azul ao sul, vermelho ao norte).
    for (const team of ['blue', 'red'] as const) {
      const strip = new Mesh(
        new PlaneGeometry(ARENA_HALF_WIDTH * 2 - 4, 3.4),
        new MeshStandardMaterial({
          color: TEAM_COLORS[team],
          transparent: true,
          opacity: 0.16,
          roughness: 1,
        }),
      );
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(0, 0.01, team === 'blue' ? 9.4 : -9.4);
      strip.name = `arena:spawn-strip-${team}`;
      this.scene.add(strip);
      this.disposables.push(strip.geometry, strip.material as MeshStandardMaterial);
    }
  }

  private buildWalls(): void {
    const height = 3.2;
    const thickness = 1;
    const walls: CoverBlock[] = [
      { id: 'wall-n', center: [0, height / 2, -(ARENA_HALF_DEPTH + thickness / 2)], size: [ARENA_HALF_WIDTH * 2 + thickness * 2, height, thickness] },
      { id: 'wall-s', center: [0, height / 2, ARENA_HALF_DEPTH + thickness / 2], size: [ARENA_HALF_WIDTH * 2 + thickness * 2, height, thickness] },
      { id: 'wall-w', center: [-(ARENA_HALF_WIDTH + thickness / 2), height / 2, 0], size: [thickness, height, ARENA_HALF_DEPTH * 2] },
      { id: 'wall-e', center: [ARENA_HALF_WIDTH + thickness / 2, height / 2, 0], size: [thickness, height, ARENA_HALF_DEPTH * 2] },
    ];
    for (const wall of walls) this.addBlock(wall, 0x2b3a52);
  }

  private addBlock(block: CoverBlock, color = 0x35507a): void {
    this.collision.addBox({ id: block.id, center: block.center, size: block.size });
    const geometry = new BoxGeometry(block.size[0], block.size[1], block.size[2]);
    const material = new MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05 });
    const mesh = new Mesh(geometry, material);
    mesh.position.set(block.center[0], block.center[1], block.center[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `arena:${block.id}`;
    this.scene.add(mesh);
    this.disposables.push(geometry, material);
  }
}
