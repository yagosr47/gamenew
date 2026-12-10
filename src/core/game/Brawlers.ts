/**
 * Elenco e dados de combate do BRIGA (3v3).
 *
 * Tudo aqui é **dado**: números em metros/segundos, sem `three` e sem efeito colateral.
 * O combate lê estes valores; a UI lê os mesmos números para os cartões de seleção.
 */

/** Como um brigão atira. Projéteis são simulados pelo `ProjectileField`. */
export interface WeaponSpec {
  /** Dano por projétil. */
  readonly damage: number;
  /** Quantos projéteis saem por disparo (leque). */
  readonly projectiles: number;
  /** Abertura total do leque (rad). `0` = tiro único reto. */
  readonly spread: number;
  /** Velocidade do projétil (m/s). */
  readonly speed: number;
  /** Alcance máximo (m) — o projétil morre ao percorrer isso. */
  readonly range: number;
  /** Raio do projétil (m). */
  readonly radius: number;
  /** Intervalo mínimo entre disparos (s). */
  readonly cooldown: number;
  /** Munição máxima (disparos). */
  readonly ammo: number;
  /** Tempo para recarregar **uma** munição (s). */
  readonly reload: number;
}

/** Identidade visual + stats de um brigão. */
export interface BrawlerDefinition {
  readonly id: string;
  readonly name: string;
  /** Papel, só para a UI ("atirador", "tanque", "veloz", "área"). */
  readonly role: string;
  readonly hp: number;
  /** Velocidade de caminhada (m/s). */
  readonly moveSpeed: number;
  readonly radius: number;
  readonly height: number;
  /** Cor principal do corpo (hex). */
  readonly color: number;
  /** Cor de detalhe/visor (hex). */
  readonly accent: number;
  readonly weapon: WeaponSpec;
}

/**
 * Elenco inicial. Nomes e números são **originais** — nenhuma tabela copiada:
 * a ideia é 3v3 com tiro em terceira pessoa, não um clone.
 */
const ESTOPIM: BrawlerDefinition = {
    id: 'estopim',
    name: 'Estopim',
    role: 'atirador',
    hp: 3400,
    moveSpeed: 5.6,
    radius: 0.42,
    height: 1.7,
    color: 0xff7a3d,
    accent: 0x2a1206,
    weapon: {
      damage: 460,
      projectiles: 3,
      spread: 0.18,
      speed: 26,
      range: 9.5,
      radius: 0.09,
      cooldown: 0.55,
      ammo: 3,
      reload: 1.1,
    },
  };
const MURALHA: BrawlerDefinition = {
    id: 'muralha',
    name: 'Muralha',
    role: 'tanque',
    hp: 5200,
    moveSpeed: 4.6,
    radius: 0.52,
    height: 1.85,
    color: 0x6f8bff,
    accent: 0x101a3a,
    weapon: {
      damage: 900,
      projectiles: 1,
      spread: 0,
      speed: 20,
      range: 6.2,
      radius: 0.13,
      cooldown: 0.9,
      ammo: 3,
      reload: 1.6,
    },
  };
const VENTANIA: BrawlerDefinition = {
    id: 'ventania',
    name: 'Ventania',
    role: 'veloz',
    hp: 2900,
    moveSpeed: 6.4,
    radius: 0.36,
    height: 1.6,
    color: 0x4ee0a8,
    accent: 0x06301f,
    weapon: {
      damage: 260,
      projectiles: 2,
      spread: 0.06,
      speed: 34,
      range: 12,
      radius: 0.06,
      cooldown: 0.28,
      ammo: 4,
      reload: 0.85,
    },
  };
const FERRUGEM: BrawlerDefinition = {
    id: 'ferrugem',
    name: 'Ferrugem',
    role: 'área',
    hp: 3800,
    moveSpeed: 5.2,
    radius: 0.46,
    height: 1.72,
    color: 0xd9c04a,
    accent: 0x2b2408,
    weapon: {
      damage: 210,
      projectiles: 5,
      spread: 0.42,
      speed: 22,
      range: 8,
      radius: 0.07,
      cooldown: 0.8,
      ammo: 3,
      reload: 1.3,
    },
  };

export const BRAWLERS: readonly BrawlerDefinition[] = [ESTOPIM, MURALHA, VENTANIA, FERRUGEM];

/** Brigão padrão (primeiro do elenco). */
export const DEFAULT_BRAWLER_ID = ESTOPIM.id;

export function findBrawler(id: string): BrawlerDefinition | undefined {
  return BRAWLERS.find((brawler) => brawler.id === id);
}

/** Como `findBrawler`, mas cai no padrão em vez de devolver `undefined`. */
export function resolveBrawler(id: string | undefined): BrawlerDefinition {
  return (id ? findBrawler(id) : undefined) ?? ESTOPIM;
}
