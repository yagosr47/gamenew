import type { Object3D } from 'three';

/* ------------------------------------------------------------------ */
/*  Tipos compartilhados do contrato de eventos                        */
/* ------------------------------------------------------------------ */

/** Vetor somente-leitura. `THREE.Vector3` é compatível — não copie, só leia. */
export interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Tipos de entidade conhecidos. Cada um pode ter uma entrada no `VISUAL_MANIFEST`.
 * `fighter` é o lutador controlado por bot no BRIGA: sem modelo no manifesto, ele fica
 * com o placeholder do core (pintado com a cor do time) — comportamento esperado, §6.
 */
export type EntityKind = 'player' | 'fighter';

/** Estados de locomoção. Mapeados 1:1 para clipes de animação em `src/graphics/`. */
export type LocomotionState = 'idle' | 'walk' | 'jump' | 'fall';

/** Variação do avatar padrão da plataforma. */
export type AvatarVariant = 'male' | 'female';

/**
 * Estado macro da aplicação.
 *
 * - `menu` — **catálogo** de jogos da plataforma;
 * - `game-menu` — lobby/seletor de brigão do jogo aberto;
 * - `playing`/`paused` — partida;
 * - `results` — tela de fim de partida.
 */
export type GameState = 'menu' | 'game-menu' | 'playing' | 'paused' | 'results';

/** Pedidos que a UI pode fazer ao orquestrador (main.ts). */
export type UiAction = 'play' | 'pause' | 'resume' | 'menu' | 'open-game' | 'pick-brawler';

/**
 * Eixo de entrada virtual normalizado pela magnitude (toque/joystick).
 * `x`: +direita, `y`: +frente — mesma convenção de `InputManager.getMoveAxis()`.
 */
export interface InputAxis {
  readonly x: number;
  readonly y: number;
}

/** Time no 3v3. O jogador sempre começa no `blue`. */
export type TeamId = 'blue' | 'red';

/** Modo de jogo disponível. Por enquanto só o 3v3 por abates. */
export type MatchModeId = 'briga';

/** Linha da tabela de fim de partida (a UI não lê o core, então vem no payload). */
export interface MatchScoreRow {
  readonly id: string;
  readonly name: string;
  readonly team: TeamId;
  readonly kills: number;
  readonly deaths: number;
  readonly isPlayer: boolean;
}

/** Gatilho de volume cruzado pelo corpo (a caixa em si vive no `CollisionWorld`). */
export interface TriggerCrossed {
  readonly id: string;
}

/** Distância câmera ↔ foco observado (m). Nunca negativa; vem do `OrbitCamera` já grampeada. */
export interface CameraDistance {
  readonly distance: number;
}

/**
 * MAPA DE EVENTOS — o contrato entre `core`, `graphics` e `ui`.
 * Payload `undefined` = evento sem dados (`bus.emit('input:jump')`).
 *
 * Regras (ver ARCHITECTURE.md §4):
 *  - Adicionar eventos é permitido; renomear/remover exige atualizar todos os consumidores.
 *  - Payloads são somente-leitura para quem escuta.
 */
export interface GameEvents {
  // Aplicação
  'game:state': { state: GameState; previous: GameState };
  'ui:request': { action: UiAction; brawlerId?: string };

  // Loop (emitido apenas quando a simulação NÃO está pausada)
  'loop:tick': { dt: number; elapsed: number };

  // Entrada
  'input:jump': undefined;
  'input:pause-toggle': undefined;
  /**
   * Eixo virtual vindo da UI de toque (joystick). O `InputManager` é o único dono da
   * leitura de entrada: este evento apenas substitui o "estado das teclas" do celular.
   * Faixa -1..1 em cada eixo; magnitude ≤ 1 (analógica).
   */
  'input:move': InputAxis;
  /** A UI de toque pede um pulo. O `InputManager` valida e então emite `input:jump`. */
  'input:jump-request': undefined;
  /** A UI de toque (botão Atirar) pede um disparo — vale só no jogo de arena. */
  'input:attack-request': undefined;

  // Partida (BRIGA 3v3)
  /** A partida começou a simular (spawns criados, relógio correndo). */
  'match:started': { mode: MatchModeId; duration: number; targetKills: number };
  /** Placar de abates mudou (também emitido uma vez no início). */
  'match:score': { blue: number; red: number };
  /** Relógio da partida: emitido quando o segundo inteiro muda. */
  'match:clock': { secondsLeft: number; duration: number };
  /** Fim de partida, com a tabela pronta para a tela de resultados. */
  'match:ended': {
    winner: TeamId | 'draw';
    blue: number;
    red: number;
    seconds: number;
    scoreboard: readonly MatchScoreRow[];
  };
  /** Um projétil acertou um lutador. */
  'combat:hit': { target: string; by: string; damage: number; hp: number; maxHp: number };
  /** Um lutador morreu (o placar já vem atualizado; nomes prontos para a UI). */
  'combat:kill': {
    victim: string;
    victimName: string;
    killer: string;
    killerName: string;
    blue: number;
    red: number;
  };
  /** Vida/munição/respawn do jogador — só quando muda. */
  'player:vitals': {
    hp: number;
    maxHp: number;
    ammo: number;
    maxAmmo: number;
    respawnIn: number;
    kills: number;
    deaths: number;
  };

  // Mundo
  /**
   * O corpo **entrou** numa caixa de gatilho (volume sem colisão, ver `CollisionWorld`).
   * Só o jogador é testado na Fase 0. Emitido uma vez por entrada — quem precisa do
   * significado (chegada, checkpoint, perigo) mapeia o `id`.
   */
  'trigger:entered': TriggerCrossed;
  /** O corpo **saiu** da caixa de gatilho. Pareado com `trigger:entered`. */
  'trigger:exited': TriggerCrossed;

  /**
   * Distância efetiva entre a câmera e o ponto que ela observa (m), já descontado o
   * encurtamento por sólidos. Emitido em jogo quando ela varia mais de `0,10 m`, não a cada
   * quadro. O graphics usa isso para desvanecer o avatar quando a câmera cola nele
   * (sugestão: opaco acima de `1,8 m`, transparente abaixo de `0,9 m`).
   */
  'camera:distance': CameraDistance;

  /**
   * A cena do core está montada. Emitido **uma vez**, em `WorldSandbox.init()` e
   * **antes** de `entity:spawned`, para o graphics montar cenário/céu/props.
   * O `scene` pertence ao core: graphics só adiciona filhos (ver ARCHITECTURE.md §5.1).
   */
  'world:ready': {
    /** Raiz da cena (o graphics adiciona arte como filha; não remove nem move nós do core). */
    scene: Object3D;
    /**
     * Meia-largura da área jogável (m), centrada na origem. Props/estruturas não devem
     * invadir esse quadrado: é onde o jogador anda e onde a câmera circula.
     */
    playHalfExtent: number;
  };

  // Entidades
  'entity:spawned': {
    id: string;
    kind: EntityKind;
    /** Nó raiz da entidade (posição/rotação controladas pelo core). Graphics só adiciona filhos. */
    root: Object3D;
    /** Malha provisória. Graphics pode escondê-la (`visible = false`) ao anexar o modelo real. */
    placeholder: Object3D;
  };
  'entity:despawned': { id: string };
  'entity:moved': { id: string; position: Vec3Like; velocity: Vec3Like; grounded: boolean };
  'entity:state': { id: string; state: LocomotionState; previous: LocomotionState };
  'entity:jumped': { id: string };
  'entity:landed': { id: string; impactSpeed: number };
  /** O corpo caiu fora do mundo e voltou ao ponto inicial (`EntityManager.respawn`). */
  'entity:respawned': { id: string };

  // Aparência (escolhida na UI, aplicada pelo graphics; pode chegar antes do spawn)
  'avatar:changed': { id: string; variant: AvatarVariant };
}

/* ------------------------------------------------------------------ */
/*  Implementação                                                      */
/* ------------------------------------------------------------------ */

export type EventHandler<P> = (payload: P) => void;
type EmitArgs<P> = [P] extends [undefined] ? [] : [payload: P];
type AnyHandler = (payload: unknown) => void;

/**
 * Pub/Sub tipado e síncrono.
 * Um erro em um listener é registrado no console e não interrompe os demais.
 */
export class EventBus<Events extends object = GameEvents> {
  private readonly handlers = new Map<keyof Events, Set<AnyHandler>>();

  /** Inscreve um listener. Retorna a função de cancelamento. */
  on<K extends keyof Events>(type: K, handler: EventHandler<Events[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler as AnyHandler);
    return () => this.off(type, handler);
  }

  /** Inscreve um listener que dispara apenas uma vez. */
  once<K extends keyof Events>(type: K, handler: EventHandler<Events[K]>): () => void {
    const off = this.on(type, (payload) => {
      off();
      handler(payload);
    });
    return off;
  }

  off<K extends keyof Events>(type: K, handler: EventHandler<Events[K]>): void {
    const set = this.handlers.get(type);
    if (!set) return;
    set.delete(handler as AnyHandler);
    if (set.size === 0) this.handlers.delete(type);
  }

  emit<K extends keyof Events>(type: K, ...args: EmitArgs<Events[K]>): void {
    const set = this.handlers.get(type);
    if (!set || set.size === 0) return;
    const payload = args[0];
    // Cópia: listeners podem se desinscrever durante o dispatch.
    for (const handler of [...set]) {
      try {
        handler(payload);
      } catch (error) {
        console.error(`[EventBus] Erro no listener de "${String(type)}":`, error);
      }
    }
  }

  listenerCount<K extends keyof Events>(type: K): number {
    return this.handlers.get(type)?.size ?? 0;
  }

  clear(): void {
    this.handlers.clear();
  }
}
