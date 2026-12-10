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
  private readonly cards = new Map<string, HTMLButtonElement>();
  private readonly cardLabels = new Map<string, HTMLElement>();
  private selected = '';

  private readonly scoreBlue: HTMLElement;
  private readonly scoreRed: HTMLElement;
  private readonly clock: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpText: HTMLElement;
  private readonly ammoBox: HTMLElement;
  private readonly killText: HTMLElement;
  private readonly respawn: HTMLElement;
  private readonly feed: HTMLElement;
  private readonly vignette: HTMLElement;
  private readonly battleButton: HTMLButtonElement;
  private readonly battleHint: HTMLElement;
  private readonly resultTitle: HTMLElement;
  private readonly resultScore: HTMLElement;
  private readonly resultTable: HTMLElement;

  constructor(bus: EventBus, brawlers: readonly BrawlerDefinition[], actions: GameUIActions) {
    this.bus = bus;
    this.selected = brawlers[0]?.id ?? '';

    /* ------------------------------ menu do jogo ------------------------------ */
    const grid = el('div', { class: 'brawler-grid', role: 'radiogroup', 'aria-label': 'Escolha o brigão' });
    for (const brawler of brawlers) {
      const card = el('button', { class: 'brawler-card', type: 'button', role: 'radio', 'aria-checked': 'false' });
      card.dataset.brawler = brawler.id;
      const color = `#${brawler.color.toString(16).padStart(6, '0')}`;

      const head = el('span', { class: 'brawler-card__head' }, [
        el('span', { class: 'brawler-card__dot' }),
        el('span', { class: 'brawler-card__name' }, [brawler.name]),
        el('span', { class: 'brawler-card__pick' }, ['escolhido']),
      ]);
      const dot = head.querySelector<HTMLElement>('.brawler-card__dot');
      if (dot) dot.style.background = color;
      card.style.setProperty('--brawler', color);

      card.append(
        head,
        el('span', { class: 'brawler-card__role' }, [brawler.role]),
        statRow('Vida', brawler.hp, 5200),
        statRow('Dano', brawler.weapon.damage * brawler.weapon.projectiles, 1400),
        statRow('Alcance', brawler.weapon.range, 12),
        statRow('Cadência', 1 / brawler.weapon.cooldown, 1 / 0.28),
      );

      card.addEventListener('click', () => this.selectBrawler(brawler.id));
      this.cards.set(brawler.id, card);
      this.cardLabels.set(brawler.id, card.querySelector<HTMLElement>('.brawler-card__pick') ?? card);
      grid.append(card);
    }

    this.battleHint = el('p', { class: 'game-hint' }, ['']);
    this.battleButton = el('button', { class: 'btn btn--primary', type: 'button' }, ['Entrar na arena']);
    this.battleButton.dataset.autofocus = '';
    this.battleButton.addEventListener('click', () => actions.onBattle());
    const back = el('button', { class: 'btn btn--ghost', type: 'button' }, ['Voltar ao catálogo']);
    back.addEventListener('click', () => actions.onExit());

    this.menu = el('section', { class: 'screen screen--game', 'data-screen': 'game-menu', 'aria-label': 'BRIGA' }, [
      el('div', { class: 'game-panel' }, [
        el('header', { class: 'game-head' }, [
          el('p', { class: 'eyebrow' }, ['BRIGA · 3v3']),
          el('h2', { class: 'panel-title' }, ['Escolha seu brigão']),
        ]),
        el('div', { class: 'mode-chips' }, [
          chip('3 contra 3'),
          chip('15 abates'),
          chip('3 minutos'),
          chip('sem pulo'),
        ]),
        grid,
        this.battleHint,
        el('div', { class: 'actions actions--stack' }, [this.battleButton, back]),
      ]),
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
    this.respawn = el('div', { class: 'hud-respawn' }, ['Você caiu']);
    this.feed = el('div', { class: 'hud-feed', 'aria-live': 'polite' });
    this.vignette = el('div', { class: 'hud-hit' });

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
      this.feed,
      el('div', { class: 'hud-bottom' }, [
        el('div', { class: 'hud-vitals' }, [
          el('div', { class: 'hud-bar' }, [this.hpFill, this.hpText]),
          this.ammoBox,
          this.killText,
        ]),
        attack,
      ]),
      this.respawn,
      this.vignette,
    ]);

    /* -------------------------------- resultados ------------------------------- */
    this.resultTitle = el('h2', { class: 'panel-title' }, ['Fim de partida']);
    this.resultScore = el('p', { class: 'result-score' }, ['0 — 0']);
    this.resultTable = el('div', { class: 'result-table', role: 'table', 'aria-label': 'Placar' });
    const rematch = el('button', { class: 'btn btn--primary', type: 'button' }, ['Jogar de novo']);
    rematch.dataset.autofocus = '';
    rematch.addEventListener('click', () => actions.onRematch());
    const exit = el('button', { class: 'btn btn--ghost', type: 'button' }, ['Voltar ao catálogo']);
    exit.addEventListener('click', () => actions.onExit());

    this.results = el('section', { class: 'screen screen--results', 'data-screen': 'results', 'aria-label': 'Resultado' }, [
      el('div', { class: 'panel' }, [
        this.resultTitle,
        this.resultScore,
        this.resultTable,
        el('div', { class: 'actions actions--stack' }, [rematch, exit]),
      ]),
    ]);

    /* -------------------------------- eventos -------------------------------- */
    bus.on('match:score', ({ blue, red }) => {
      this.scoreBlue.textContent = String(blue);
      this.scoreRed.textContent = String(red);
    });
    bus.on('match:clock', ({ secondsLeft }) => {
      this.clock.textContent = formatClock(secondsLeft);
      this.clock.dataset.urgent = String(secondsLeft <= 30);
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
    bus.on('combat:hit', ({ target }) => {
      if (target === MATCH_PLAYER) this.flashHit();
    });
    bus.on('combat:kill', ({ victim, victimName, killer, killerName }) => {
      const line =
        killer === MATCH_PLAYER
          ? `Você abateu ${victimName}`
          : victim === MATCH_PLAYER
            ? `${killerName} te abateu`
            : `${killerName} abateu ${victimName}`;
      const team: TeamId | 'neutral' = killer === MATCH_PLAYER ? 'blue' : victim === MATCH_PLAYER ? 'red' : 'neutral';
      this.pushFeed(line, team);
    });
    bus.on('match:ended', (event) => {
      this.resultTitle.textContent = describeWinner(event.winner);
      this.resultScore.textContent = `${event.blue} — ${event.red}`;
      this.renderScoreboard(event.scoreboard, event.blue, event.red);
    });
    bus.on('game:state', ({ state }) => {
      // Cada partida começa com o feed e o aviso limpos.
      if (state === 'playing') {
        this.feed.replaceChildren();
        this.respawn.dataset.visible = 'false';
      }
    });
  }

  /** Brigão escolhido no menu do jogo. */
  get selectedBrawler(): string {
    return this.selected;
  }

  selectBrawler(id: string): void {
    if (!this.cards.has(id)) return;
    this.selected = id;
    this.syncSelected();
    this.bus.emit('ui:request', { action: 'pick-brawler', brawlerId: id });
  }

  /* ------------------------------- internos -------------------------------- */

  private syncSelected(): void {
    for (const [id, card] of this.cards) {
      const active = id === this.selected;
      card.setAttribute('aria-checked', String(active));
      const label = this.cardLabels.get(id);
      if (label) label.textContent = active ? 'escolhido' : '';
    }
    const card = this.cards.get(this.selected);
    const name = card?.querySelector('.brawler-card__name')?.textContent ?? '';
    this.battleButton.textContent = name ? `Entrar com ${name}` : 'Entrar na arena';
    this.battleHint.textContent = 'Você joga no time azul com dois bots contra três do time vermelho. A mira é automática.';
  }

  private flashHit(): void {
    this.vignette.classList.remove('is-on');
    // Reflow força a animação a recomeçar em acertos consecutivos.
    void this.vignette.offsetWidth;
    this.vignette.classList.add('is-on');
  }

  private pushFeed(text: string, team: TeamId | 'neutral'): void {
    const line = el('div', { class: 'hud-feed__line', 'data-team': team }, [text]);
    this.feed.append(line);
    while (this.feed.childElementCount > 3) this.feed.firstElementChild?.remove();
    line.addEventListener('animationend', () => line.remove());
  }

  private renderScoreboard(rows: readonly MatchScoreRow[], blue: number, red: number): void {
    const mvp = rows.reduce<MatchScoreRow | null>((best, row) => (!best || row.kills > best.kills ? row : best), null);
    const block = (team: TeamId, score: number): DocumentFragment => {
      const fragment = document.createDocumentFragment();
      fragment.append(
        el('div', { class: 'result-team', 'data-team': team }, [
          el('span', { class: 'result-team__name' }, [team === 'blue' ? 'Azul' : 'Vermelho']),
          el('span', { class: 'result-team__score' }, [String(score)]),
        ]),
        ...rows
          .filter((row) => row.team === team)
          .map((row) =>
            el('div', { class: 'result-row', 'data-team': team, 'data-me': String(row.isPlayer) }, [
              el('span', {}, [
                row.name,
                row.isPlayer ? el('span', { class: 'result-me' }, [' você']) : '',
                row === mvp ? el('span', { class: 'result-mvp' }, ['MVP']) : '',
              ]),
              el('span', {}, [`${row.kills} A`]),
              el('span', {}, [`${row.deaths} M`]),
              el('span', { class: 'result-kd' }, [row.deaths === 0 ? '∞' : (row.kills / row.deaths).toFixed(1)]),
            ]),
          ),
      );
      return fragment;
    };

    const head = el('div', { class: 'result-row result-row--head' }, [
      el('span', {}, ['Brigão']),
      el('span', {}, ['Abates']),
      el('span', {}, ['Mortes']),
      el('span', {}, ['A/M']),
    ]);
    this.resultTable.replaceChildren(head, block('blue', blue), block('red', red));
  }
}

/** Id do jogador dentro da partida (mantém o arquivo independente do core/game). */
const MATCH_PLAYER = 'briga:player';

function chip(text: string): HTMLElement {
  return el('span', { class: 'mode-chip' }, [text]);
}

function statRow(label: string, value: number, max: number): HTMLElement {
  const ratio = Math.min(Math.max(value / max, 0), 1);
  const bar = el('span', { class: 'brawler-card__bar' });
  const fill = el('span', { class: 'brawler-card__bar-fill' });
  fill.style.width = `${Math.round(ratio * 100)}%`;
  bar.append(fill);
  return el('span', { class: 'brawler-card__stat' }, [
    el('span', { class: 'brawler-card__stat-label' }, [label]),
    bar,
  ]);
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
