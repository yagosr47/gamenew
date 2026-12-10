import type { BrawlerDefinition } from '../core/game/Brawlers';
import type { EventBus, MatchScoreRow, TeamId } from '../core/EventBus';

export interface GameUIActions {
  /** "Batalhar": começa a partida com o brigão escolhido. */
  onBattle: () => void;
  /** Volta ao catálogo. */
  onExit: () => void;
  /** Jogar de novo a partir dos resultados. */
  onRematch: () => void;
}

/**
 * Telas do BRIGA: menu do jogo (modo + seletor de brigão), HUD da partida e resultados.
 *
 * A UI **não** simula nada: ela lê `match:*`, `combat:*` e `player:vitals` do EventBus e
 * devolve intenção (`ui:request`, `input:attack-request`). Regra de jogo mora no core.
 */
export class GameUI {
  readonly menu: HTMLElement;
  readonly hud: HTMLElement;
  readonly results: HTMLElement;

  private readonly bus: EventBus;
  private readonly actions: GameUIActions;
  private readonly cards = new Map<string, HTMLButtonElement>();

  private selected = '';
  private readonly scoreBlue: HTMLElement;
  private readonly scoreRed: HTMLElement;
  private readonly clock: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpText: HTMLElement;
  private readonly ammoBox: HTMLElement;
  private readonly killText: HTMLElement;
  private readonly respawn: HTMLElement;
  private readonly battleButton: HTMLButtonElement;
  private readonly resultTitle: HTMLElement;
  private readonly resultScore: HTMLElement;
  private readonly resultTable: HTMLElement;

  constructor(bus: EventBus, brawlers: readonly BrawlerDefinition[], actions: GameUIActions) {
    this.bus = bus;
    this.actions = actions;
    this.selected = brawlers[0]?.id ?? '';

    /* ------------------------------ menu do jogo ------------------------------ */
    const grid = el('div', { class: 'brawler-grid', role: 'radiogroup', 'aria-label': 'Escolha o brigão' });
    for (const brawler of brawlers) {
      const card = el('button', { class: 'brawler-card', type: 'button', role: 'radio', 'aria-checked': 'false' });
      card.dataset.brawler = brawler.id;
      card.append(
        el('span', { class: 'brawler-card__dot' }),
        el('span', { class: 'brawler-card__name' }, [brawler.name]),
        el('span', { class: 'brawler-card__role' }, [brawler.role]),
        el('span', { class: 'brawler-card__stats' }, [`${brawler.hp} vida · ${brawler.weapon.damage * brawler.weapon.projectiles} dano`]),
      );
      const dot = card.querySelector<HTMLElement>('.brawler-card__dot');
      if (dot) dot.style.background = `#${brawler.color.toString(16).padStart(6, '0')}`;
      card.addEventListener('click', () => this.selectBrawler(brawler.id));
      this.cards.set(brawler.id, card);
      grid.append(card);
    }

    this.battleButton = el('button', { class: 'btn btn--primary', type: 'button' }, ['Entrar na arena']);
    this.battleButton.dataset.autofocus = '';
    this.battleButton.addEventListener('click', () => this.actions.onBattle());
    const back = el('button', { class: 'btn btn--ghost', type: 'button' }, ['Voltar ao catálogo']);
    back.addEventListener('click', () => this.actions.onExit());

    this.menu = el('section', { class: 'screen screen--game', 'data-screen': 'game-menu', 'aria-label': 'BRIGA' }, [
      el('header', { class: 'game-head' }, [
        el('p', { class: 'eyebrow' }, ['BRIGA · 3v3']),
        el('h2', { class: 'panel-title' }, ['Escolha seu brigão']),
        el('p', { class: 'game-mode' }, ['Primeiro time a 15 abates em 3 minutos. Você joga no time azul com dois bots.']),
      ]),
      grid,
      el('div', { class: 'actions actions--stack' }, [this.battleButton, back]),
    ]);
    this.syncSelected();

    /* ---------------------------------- HUD ---------------------------------- */
    this.scoreBlue = el('span', { class: 'hud-score__value' }, ['0']);
    this.scoreRed = el('span', { class: 'hud-score__value' }, ['0']);
    this.clock = el('span', { class: 'hud-clock' }, ['3:00']);
    this.hpFill = el('span', { class: 'hud-bar__fill' });
    this.hpText = el('span', { class: 'hud-bar__text' }, ['—']);
    this.ammoBox = el('span', { class: 'hud-ammo' });
    this.killText = el('span', { class: 'hud-kda' }, ['0 / 0']);
    this.respawn = el('div', { class: 'hud-respawn' }, ['Você caiu — voltando em 5 s']);

    const attack = el('button', { class: 'hud-attack', type: 'button', 'aria-label': 'Atirar' }, ['Atirar']);
    attack.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      this.bus.emit('input:attack-request');
    });

    this.hud = el('div', { class: 'hud hud--arena', 'data-screen': 'playing', 'aria-hidden': 'true' }, [
      el('div', { class: 'hud-top' }, [
        el('div', { class: 'hud-score hud-score--blue' }, [el('span', { class: 'hud-score__team' }, ['Azul']), this.scoreBlue]),
        this.clock,
        el('div', { class: 'hud-score hud-score--red' }, [this.scoreRed, el('span', { class: 'hud-score__team' }, ['Vermelho'])]),
      ]),
      el('div', { class: 'hud-bottom' }, [
        el('div', { class: 'hud-vitals' }, [
          el('div', { class: 'hud-bar' }, [this.hpFill, this.hpText]),
          this.ammoBox,
          this.killText,
        ]),
        attack,
      ]),
      this.respawn,
    ]);

    /* -------------------------------- resultados ------------------------------- */
    this.resultTitle = el('h2', { class: 'panel-title' }, ['Fim de partida']);
    this.resultScore = el('p', { class: 'result-score' }, ['0 — 0']);
    this.resultTable = el('div', { class: 'result-table', role: 'table', 'aria-label': 'Placar' });
    const rematch = el('button', { class: 'btn btn--primary', type: 'button' }, ['Jogar de novo']);
    rematch.dataset.autofocus = '';
    rematch.addEventListener('click', () => this.actions.onRematch());
    const exit = el('button', { class: 'btn btn--ghost', type: 'button' }, ['Voltar ao catálogo']);
    exit.addEventListener('click', () => this.actions.onExit());

    this.results = el('section', { class: 'screen screen--results', 'data-screen': 'results', 'aria-label': 'Resultado' }, [
      el('div', { class: 'panel' }, [this.resultTitle, this.resultScore, this.resultTable, el('div', { class: 'actions actions--stack' }, [rematch, exit])]),
    ]);

    /* -------------------------------- eventos -------------------------------- */
    bus.on('match:score', ({ blue, red }) => {
      this.scoreBlue.textContent = String(blue);
      this.scoreRed.textContent = String(red);
    });
    bus.on('match:clock', ({ secondsLeft }) => {
      this.clock.textContent = formatClock(secondsLeft);
    });
    bus.on('player:vitals', (vitals) => {
      const ratio = vitals.maxHp > 0 ? vitals.hp / vitals.maxHp : 0;
      this.hpFill.style.width = `${Math.round(Math.min(Math.max(ratio, 0), 1) * 100)}%`;
      this.hpFill.dataset.low = String(ratio <= 0.3);
      this.hpText.textContent = `${Math.round(vitals.hp)} / ${vitals.maxHp}`;
      this.ammoBox.replaceChildren(
        ...Array.from({ length: vitals.maxAmmo }, (_, index) =>
          el('span', { class: 'hud-ammo__pip', 'data-filled': String(index < vitals.ammo) }),
        ),
      );
      this.killText.textContent = `${vitals.kills} / ${vitals.deaths}`;
      const dead = vitals.hp <= 0;
      this.respawn.dataset.visible = String(dead);
      this.respawn.textContent = dead ? `Você caiu — voltando em ${Math.ceil(vitals.respawnIn)} s` : '';
    });
    bus.on('match:ended', (event) => {
      this.resultTitle.textContent = describeWinner(event.winner);
      this.resultScore.textContent = `${event.blue} — ${event.red}`;
      this.resultTable.replaceChildren(
        el('div', { class: 'result-row result-row--head' }, [
          el('span', {}, ['Brigão']),
          el('span', {}, ['Time']),
          el('span', {}, ['A']),
          el('span', {}, ['M']),
        ]),
        ...event.scoreboard.map((row) => this.resultRow(row)),
      );
    });
  }

  /** Brigão escolhido no menu do jogo. */
  get selectedBrawler(): string {
    return this.selected;
  }

  /** Marca visualmente a escolha (chamado ao clicar e ao voltar para o menu). */
  selectBrawler(id: string): void {
    if (!this.cards.has(id)) return;
    this.selected = id;
    this.syncSelected();
    this.bus.emit('ui:request', { action: 'pick-brawler', brawlerId: id });
  }

  private syncSelected(): void {
    for (const [id, card] of this.cards) card.setAttribute('aria-checked', String(id === this.selected));
    const brawler = this.cards.get(this.selected);
    if (brawler) this.battleButton.textContent = 'Entrar na arena';
  }

  private resultRow(row: MatchScoreRow): HTMLElement {
    return el('div', { class: 'result-row', 'data-team': row.team, 'data-me': String(row.isPlayer) }, [
      el('span', {}, [row.isPlayer ? `${row.name} (você)` : row.name]),
      el('span', {}, [row.team === 'blue' ? 'Azul' : 'Vermelho']),
      el('span', {}, [String(row.kills)]),
      el('span', {}, [String(row.deaths)]),
    ]);
  }
}

function describeWinner(winner: TeamId | 'draw'): string {
  if (winner === 'draw') return 'Empate';
  return winner === 'blue' ? 'Vitória do Azul' : 'Vitória do Vermelho';
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  children: Array<Node | string> = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}
