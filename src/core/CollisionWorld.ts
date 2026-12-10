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

/** Vai-e-vem senoidal de um bloco (plataforma móvel / elevador). */
export interface SolidMotion {
  /** Eixo do movimento. */
  axis: 'x' | 'y' | 'z';
  /** Deslocamento máximo em torno do centro (m). */
  amplitude: number;
  /** Frequência angular (rad/s). */
  speed: number;
  /** Fase inicial (rad) — dessincroniza plataformas. Padrão: 0. */
  phase?: number;
}

/** Deslocamento de um sólido no quadro (`0` quando parado). */
export interface SolidDelta {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SolidBoxOptions {
  /** Centro do bloco (m, mundo) — centro da oscilação, quando houver `motion`. */
  center: readonly [number, number, number];
  /** Tamanho total do bloco (m) — precisa ser positivo nos três eixos. */
  size: readonly [number, number, number];
  /** Id legível opcional (padrão: `solid-<n>`). Útil para remover depois. */
  id?: string;
  /** Faz o bloco oscilar. Quem estiver apoiado é carregado (ver `KinematicBody`). */
  motion?: SolidMotion;
}

/** Buraco no piso do mundo: dentro dele o piso **não** apoia (o corpo cai). */
export interface GroundVoid {
  readonly id: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface GroundVoidOptions {
  /** Centro do buraco no plano X/Z (m). */
  center: readonly [number, number];
  /** Tamanho em X e Z (m) — precisa ser positivo. */
  size: readonly [number, number];
  /** Id legível opcional (padrão: `void-<n>`). */
  id?: string;
}

/** Caixa de volume que **não colide**: serve para gatilhos (chegada, checkpoint, zona de perigo). */
export interface TriggerBox {
  readonly id: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface TriggerBoxOptions {
  /** Centro da caixa (m, mundo). */
  center: readonly [number, number, number];
  /** Tamanho total (m) — precisa ser positivo nos três eixos. */
  size: readonly [number, number, number];
  /** Id legível opcional (padrão: `trigger-<n>`). */
  id?: string;
}

export interface CollisionWorldOptions {
  /** Altura do piso infinito (m). Padrão: 0. */
  groundY?: number;
}

/** Estado interno de um sólido (mutable; exposto como `SolidBox` somente leitura). */
interface SolidBoxState extends SolidBox {
  readonly centerX: number;
  readonly centerY: number;
  readonly centerZ: number;
  readonly halfX: number;
  readonly halfY: number;
  readonly halfZ: number;
  readonly motion: { axis: 'x' | 'y' | 'z'; amplitude: number; speed: number; phase: number } | null;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  readonly delta: { x: number; y: number; z: number };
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
  private readonly boxes = new Map<string, SolidBoxState>();
  private readonly triggers = new Map<string, TriggerBox>();
  private readonly voids = new Map<string, GroundVoid>();
  private nextId = 1;
  private nextTriggerId = 1;
  private nextVoidId = 1;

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

    const motion = options.motion
      ? { ...options.motion, phase: options.motion.phase ?? 0, amplitude: Math.abs(options.motion.amplitude) }
      : null;
    if (motion && motion.speed <= 0) {
      throw new Error('[CollisionWorld] `motion.speed` precisa ser positivo.');
    }

    const id = options.id ?? `solid-${this.nextId++}`;
    if (this.boxes.has(id)) throw new Error(`[CollisionWorld] Já existe um sólido com id "${id}".`);

    this.boxes.set(id, {
      id,
      centerX: cx,
      centerY: cy,
      centerZ: cz,
      halfX: sx / 2,
      halfY: sy / 2,
      halfZ: sz / 2,
      motion,
      minX: cx - sx / 2,
      maxX: cx + sx / 2,
      minY: cy - sy / 2,
      maxY: cy + sy / 2,
      minZ: cz - sz / 2,
      maxZ: cz + sz / 2,
      delta: { x: 0, y: 0, z: 0 },
    });
    return id;
  }

  /** Consulta um bloco pelo id (para sincronizar malha, câmera ou IA). */
  boxById(id: string): SolidBox | undefined {
    return this.boxes.get(id);
  }

  /**
   * Avança as plataformas móveis até `elapsed` (s de simulação) e registra o quanto cada
   * uma andou neste quadro — é esse delta que carrega quem está apoiado.
   * Chame **antes** de mover os corpos.
   */
  update(elapsed: number): void {
    for (const box of this.boxes.values()) {
      box.delta.x = 0;
      box.delta.y = 0;
      box.delta.z = 0;

      const motion = box.motion;
      if (!motion) continue;

      const offset = Math.sin(elapsed * motion.speed + motion.phase) * motion.amplitude;
      const cx = box.centerX + (motion.axis === 'x' ? offset : 0);
      const cy = box.centerY + (motion.axis === 'y' ? offset : 0);
      const cz = box.centerZ + (motion.axis === 'z' ? offset : 0);

      box.delta.x = cx - (box.minX + box.maxX) / 2;
      box.delta.y = cy - (box.minY + box.maxY) / 2;
      box.delta.z = cz - (box.minZ + box.maxZ) / 2;

      box.minX = cx - box.halfX;
      box.maxX = cx + box.halfX;
      box.minY = cy - box.halfY;
      box.maxY = cy + box.halfY;
      box.minZ = cz - box.halfZ;
      box.maxZ = cz + box.halfZ;
    }
  }

  /** Quanto o sólido andou neste quadro (null se não existe). */
  carriedDelta(id: string | null): SolidDelta | null {
    if (!id) return null;
    const box = this.boxes.get(id);
    return box ? box.delta : null;
  }

  removeBox(id: string): boolean {
    return this.boxes.delete(id);
  }

  clear(): void {
    this.boxes.clear();
    this.triggers.clear();
    this.voids.clear();
  }

  /* --------------------------- buracos no piso --------------------------- */

  get voidCount(): number {
    return this.voids.size;
  }

  /**
   * Abre um buraco no piso: dentro dele `support` deixa de devolver o chão e o corpo cai.
   * O corpo só perde o apoio quando a pegada inteira está sobre o buraco — na borda ele
   * continua apoiado (nada de flutuar no ar com meio pé fora).
   */
  addVoid(options: GroundVoidOptions): string {
    const [cx, cz] = options.center;
    const [sx, sz] = options.size;
    if (!(sx > 0 && sz > 0)) throw new Error('[CollisionWorld] `size` de buraco precisa ser positivo em X e Z.');

    const id = options.id ?? `void-${this.nextVoidId++}`;
    if (this.voids.has(id)) throw new Error(`[CollisionWorld] Já existe um buraco com id "${id}".`);

    this.voids.set(id, {
      id,
      minX: cx - sx / 2,
      maxX: cx + sx / 2,
      minZ: cz - sz / 2,
      maxZ: cz + sz / 2,
    });
    return id;
  }

  removeVoid(id: string): boolean {
    return this.voids.delete(id);
  }

  /** Buracos registrados (somente leitura). */
  allVoids(): GroundVoid[] {
    return [...this.voids.values()];
  }

  /** `true` se a pegada do corpo está **inteira** sobre um buraco (piso não apoia). */
  private isOverVoid(x: number, z: number, radius: number): boolean {
    if (this.voids.size === 0) return false;
    for (const v of this.voids.values()) {
      if (v.minX <= x - radius && v.maxX >= x + radius && v.minZ <= z - radius && v.maxZ >= z + radius) return true;
    }
    return false;
  }

  /* ------------------------------- gatilhos ------------------------------- */

  get triggerCount(): number {
    return this.triggers.size;
  }

  /** Gatilhos registrados (somente leitura). */
  allTriggers(): TriggerBox[] {
    return [...this.triggers.values()];
  }

  /**
   * Adiciona uma caixa de gatilho (sem colisão) e retorna o id usado.
   * Gatilhos não interagem com `support`/`ceilingHeight`/`pushOutOfSolids`.
   */
  addTrigger(options: TriggerBoxOptions): string {
    const [cx, cy, cz] = options.center;
    const [sx, sy, sz] = options.size;
    if (!(sx > 0 && sy > 0 && sz > 0)) {
      throw new Error('[CollisionWorld] `size` de gatilho precisa ser positivo nos três eixos.');
    }

    const id = options.id ?? `trigger-${this.nextTriggerId++}`;
    if (this.triggers.has(id)) throw new Error(`[CollisionWorld] Já existe um gatilho com id "${id}".`);
    if (this.boxes.has(id)) throw new Error(`[CollisionWorld] "${id}" já é um sólido.`);

    this.triggers.set(id, {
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

  removeTrigger(id: string): boolean {
    return this.triggers.delete(id);
  }

  /**
   * Ids dos gatilhos que **sobrepõem** o prisma do corpo (raio em X/Z, `minY..maxY` em Y).
   * A sobreposição precisa passar de `EPSILON` em todos os eixos, então encostar na face
   * não conta — evita piscar `entered`/`exited` quando o corpo desliza na borda.
   */
  triggerIdsInside(x: number, z: number, radius: number, minY: number, maxY: number): string[] {
    const ids: string[] = [];
    const bodyMinX = x - radius;
    const bodyMaxX = x + radius;
    const bodyMinZ = z - radius;
    const bodyMaxZ = z + radius;
    for (const trigger of this.triggers.values()) {
      if (Math.min(bodyMaxX, trigger.maxX) - Math.max(bodyMinX, trigger.minX) <= EPSILON) continue;
      if (Math.min(bodyMaxZ, trigger.maxZ) - Math.max(bodyMinZ, trigger.minZ) <= EPSILON) continue;
      if (Math.min(maxY, trigger.maxY) - Math.max(minY, trigger.minY) <= EPSILON) continue;
      ids.push(trigger.id);
    }
    return ids.sort();
  }

  /**
   * Topo mais alto que pode apoiar um corpo em `(x, z)` com raio `radius`, considerando
   * apenas sólidos cujo topo esteja **até** `maxTopY` (normalmente a altura dos pés antes
   * da integração + folga). Nunca abaixo do piso.
   */
  supportHeight(x: number, z: number, radius: number, maxTopY: number): number {
    return this.support(x, z, radius, maxTopY).height;
  }

  /**
   * Como `supportHeight`, mas devolve também o id do sólido que apoia (`null` = piso).
   * É esse id que permite carregar o corpo quando a plataforma se move.
   */
  support(x: number, z: number, radius: number, maxTopY: number): { height: number; id: string | null } {
    // Sobre um buraco não há chão: `-Infinity` garante que nada apoie e o corpo caia.
    let height = this.isOverVoid(x, z, radius) ? Number.NEGATIVE_INFINITY : this.groundY;
    let id: string | null = null;
    for (const box of this.boxes.values()) {
      if (!overlapsColumn(box, x, z, radius)) continue;
      if (box.maxY <= maxTopY && box.maxY > height) {
        height = box.maxY;
        id = box.id;
      }
    }
    return { height, id };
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
