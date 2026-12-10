import type { Vector3 } from 'three';

/** Bloco sólido estático alinhado aos eixos (AABB, mundo). */
export interface SolidBox {
  readonly id: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface SolidBoxOptions {
  /** Centro do bloco (m, mundo). */
  center: readonly [number, number, number];
  /** Tamanho total do bloco (m) — precisa ser positivo nos três eixos. */
  size: readonly [number, number, number];
  /** Id legível opcional (padrão: `solid-<n>`). Útil para remover depois. */
  id?: string;
}

export interface CollisionWorldOptions {
  /** Altura do piso infinito (m). Padrão: 0. */
  groundY?: number;
}

/** Folga para não considerar "encostado" como "penetrado". */
const EPSILON = 1e-3;
/** Passadas de resolução por eixo (sólidos encostados em quina). */
const MAX_PUSH_PASSES = 4;

/**
 * Geometria estática do mundo: piso infinito + blocos AABB.
 *
 * Só faz **consultas** — quem move o corpo é o `KinematicBody`, que trata o personagem
 * como um prisma (raio em X/Z, altura em Y). Isso mantém a física previsível e barata,
 * e deixa o Rapier como troca única de `KinematicBody` quando houver necessidade.
 *
 * Unidades: metros; +Y para cima.
 */
export class CollisionWorld {
  readonly groundY: number;
  private readonly boxes = new Map<string, SolidBox>();
  private nextId = 1;

  constructor(options: CollisionWorldOptions = {}) {
    this.groundY = options.groundY ?? 0;
  }

  get count(): number {
    return this.boxes.size;
  }

  /** Blocos registrados (somente leitura para quem consulta). */
  all(): SolidBox[] {
    return [...this.boxes.values()];
  }

  /** Adiciona um bloco sólido. Retorna o id usado. */
  addBox(options: SolidBoxOptions): string {
    const [cx, cy, cz] = options.center;
    const [sx, sy, sz] = options.size;
    if (!(sx > 0 && sy > 0 && sz > 0)) {
      throw new Error('[CollisionWorld] `size` precisa ser positivo nos três eixos.');
    }

    const id = options.id ?? `solid-${this.nextId++}`;
    if (this.boxes.has(id)) throw new Error(`[CollisionWorld] Já existe um sólido com id "${id}".`);

    this.boxes.set(id, {
      id,
      minX: cx - sx / 2,
      maxX: cx + sx / 2,
      minY: cy - sy / 2,
      maxY: cy + sy / 2,
      minZ: cz - sz / 2,
      maxZ: cz + sz / 2,
    });
    return id;
  }

  removeBox(id: string): boolean {
    return this.boxes.delete(id);
  }

  clear(): void {
    this.boxes.clear();
  }

  /**
   * Topo mais alto que pode apoiar um corpo em `(x, z)` com raio `radius`, considerando
   * apenas sólidos cujo topo esteja **até** `maxTopY` (normalmente a altura dos pés antes
   * da integração + folga). Nunca abaixo do piso.
   */
  supportHeight(x: number, z: number, radius: number, maxTopY: number): number {
    let support = this.groundY;
    for (const box of this.boxes.values()) {
      if (!overlapsColumn(box, x, z, radius)) continue;
      if (box.maxY <= maxTopY && box.maxY > support) support = box.maxY;
    }
    return support;
  }

  /**
   * Base do sólido mais baixo acima de `minBottomY` (normalmente a cabeça antes da
   * integração). `Infinity` quando não há nada acima.
   */
  ceilingHeight(x: number, z: number, radius: number, minBottomY: number): number {
    let ceiling = Number.POSITIVE_INFINITY;
    for (const box of this.boxes.values()) {
      if (!overlapsColumn(box, x, z, radius)) continue;
      if (box.minY >= minBottomY - EPSILON && box.minY < ceiling) ceiling = box.minY;
    }
    return ceiling;
  }

  /**
   * Distância até o primeiro sólido ao longo de `direction` (normalizada), começando em
   * `origin`. Os sólidos são "inflados" em `radius` — é o que impede a câmera de colar
   * na parede. Devolve `maxDistance` quando o caminho está livre.
   */
  raycastDistance(origin: Vector3, direction: Vector3, maxDistance: number, radius = 0): number {
    let closest = maxDistance;
    for (const box of this.boxes.values()) {
      const hit = rayBoxEntry(origin, direction, box, radius);
      if (hit !== null && hit < closest) closest = hit;
    }
    return closest;
  }

  /**
   * Empurra o corpo para fora de qualquer sólido que ele esteja penetrando, movendo
   * **apenas** o eixo indicado (`x` ou `z`) — é o que permite deslizar na parede.
   * Muta `position`. Retorna true se algo foi corrigido.
   */
  pushOutOfSolids(position: Vector3, radius: number, height: number, axis: 'x' | 'z'): boolean {
    let touched = false;

    for (let pass = 0; pass < MAX_PUSH_PASSES; pass++) {
      let corrected = false;

      for (const box of this.boxes.values()) {
        if (!overlapsBody(box, position, radius, height)) continue;

        if (axis === 'x') {
          const center = (box.minX + box.maxX) / 2;
          position.x = position.x < center ? box.minX - radius : box.maxX + radius;
        } else {
          const center = (box.minZ + box.maxZ) / 2;
          position.z = position.z < center ? box.minZ - radius : box.maxZ + radius;
        }

        corrected = true;
        touched = true;
      }

      if (!corrected) break;
    }

    return touched;
  }
}

const AXIS_EPSILON = 1e-8;

/**
 * Entrada do raio na caixa (slabs), com a caixa inflada em `inflate` nos três eixos.
 * `null` = sem interseção à frente do raio.
 */
function rayBoxEntry(origin: Vector3, direction: Vector3, box: SolidBox, inflate: number): number | null {
  let near = -Number.POSITIVE_INFINITY;
  let far = Number.POSITIVE_INFINITY;

  const clip = (o: number, d: number, min: number, max: number): boolean => {
    if (Math.abs(d) < AXIS_EPSILON) return o >= min && o <= max;
    const t1 = (min - o) / d;
    const t2 = (max - o) / d;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
    return near <= far;
  };

  if (!clip(origin.x, direction.x, box.minX - inflate, box.maxX + inflate)) return null;
  if (!clip(origin.y, direction.y, box.minY - inflate, box.maxY + inflate)) return null;
  if (!clip(origin.z, direction.z, box.minZ - inflate, box.maxZ + inflate)) return null;

  return far < 0 ? null : Math.max(near, 0);
}

/** Sobreposição em X/Z (a coluna vertical é resolvida pelos chamadores). */
function overlapsColumn(box: SolidBox, x: number, z: number, radius: number): boolean {
  return x + radius > box.minX + EPSILON
    && x - radius < box.maxX - EPSILON
    && z + radius > box.minZ + EPSILON
    && z - radius < box.maxZ - EPSILON;
}

/** Sobreposição completa corpo (prisma) × sólido. "Encostar" não conta. */
function overlapsBody(box: SolidBox, position: Vector3, radius: number, height: number): boolean {
  return overlapsColumn(box, position.x, position.z, radius)
    && position.y < box.maxY - EPSILON
    && position.y + height > box.minY + EPSILON;
}
