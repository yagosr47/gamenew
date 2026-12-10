import type { AvatarVariant, EventBus, GameState, UiAction } from '../core/EventBus';
import type { BrawlerDefinition } from '../core/game/Brawlers';
import { buildCatalog } from './CatalogUI';
import type { CatalogEntry } from './CatalogUI';
import { GameUI } from './GameUI';
import { TouchControls } from './TouchControls';

declare const __APP_VERSION__: string;

export interface PortalConfig {
  title: string;
  tagline: string;
  /** "owner/repo" no GitHub — usado no link de download. */
  githubRepo: string;
  /** Id da entidade do jogador local (para `avatar:changed`). */
  playerId: string;
  /** Elenco do BRIGA, vindo do core (a UI não importa valores do core). */
  brawlers: readonly BrawlerDefinition[];
}

/** Catálogo da plataforma. Só `briga` está disponível nesta fase. */
const CATALOG: readonly CatalogEntry[] = [
  {
    id: 'briga',
    title: 'BRIGA',
    tagline: '3v3 na arena: dois bots do seu lado, três do outro. Primeiro a 15 abates leva.',
    status: 'ready',
    tags: ['3v3', 'arena', 'tiro', 'bots'],
  },
  {
    id: 'corrida',
    title: 'CORRIDA',
    tagline: 'Percurso de plataformas com elevador e ponte estreita.',
    status: 'soon',
    tags: ['plataforma', 'tempo'],
  },
  {
    id: 'ilha',
    title: 'ILHA',
    tagline: 'Coleta e sobrevivência com o mesmo motor de mundo.',
    status: 'soon',
    tags: ['coleta', 'livre'],
  },
];

const AVATAR_STORAGE_KEY = 'gamenew.avatar';
const AVATAR_OPTIONS: ReadonlyArray<{ variant: AvatarVariant; label: string }> = [
  { variant: 'male', label: 'Masculino' },
  { variant: 'female', label: 'Feminino' },
];

type FullscreenDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> };
type FullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

/**
 * Portal sobre o canvas: menu inicial, tela de pausa e HUD.
 * Não altera o jogo diretamente — pede ações via `ui:request` e reage a `game:state`.
 */
export class PortalUI {
  private readonly root: HTMLElement;
  private readonly fullscreenButtons: HTMLButtonElement[] = [];
  private readonly avatarButtons = new Map<AvatarVariant, HTMLButtonElement>();
  private avatar: AvatarVariant = PortalUI.loadAvatar();
  /** Joystick + pulo em telas de toque (`null` em desktop). Visível só em `playing`. */
  readonly touchControls: TouchControls | null;
  /** Telas do jogo (menu do BRIGA, HUD da partida e resultados). */
  readonly gameUI: GameUI;

  constructor(
    container: HTMLElement,
    private readonly bus: EventBus,
    private readonly config: PortalConfig,
  ) {
    this.gameUI = new GameUI(bus, config.brawlers, {
      onBattle: () => this.request('play'),
      onExit: () => this.request('menu'),
      onRematch: () => this.request('play'),
    });
    this.root = this.build();
    container.replaceChildren(this.root);
    this.touchControls = TouchControls.isSupported() ? new TouchControls(this.root, bus) : null;

    bus.on('game:state', ({ state }) => this.render(state));
    document.addEventListener('fullscreenchange', this.syncFullscreenLabels);
    document.addEventListener('webkitfullscreenchange', this.syncFullscreenLabels);
    this.syncFullscreenLabels();
    this.render('menu');
  }

  /** Avatar escolhido (persistido no navegador). */
  get avatarVariant(): AvatarVariant {
    return this.avatar;
  }

  /**
   * Aviso passageiro no topo da tela (chegada do percurso, respawn). Some sozinho: a
   * remoção vem do `animationend` do CSS, sem `setTimeout` (regra do §7).
   */
  notify(message: string): void {
    const toast = el('div', { class: 'toast', role: 'status' }, [message]);
    toast.addEventListener('animationend', () => toast.remove());
    this.root.append(toast);

    // No máximo 3 na tela; os antigos saem para não empilhar.
    const toasts = [...this.root.querySelectorAll('.toast')];
    for (const old of toasts.slice(0, Math.max(toasts.length - 3, 0))) old.remove();
  }

  /** Anuncia a escolha atual — chame antes do spawn do jogador para evitar trocar o modelo duas vezes. */
  announceAvatar(): void {
    this.bus.emit('avatar:changed', { id: this.config.playerId, variant: this.avatar });
  }

  get releasesUrl(): string {
    return `https://github.com/${this.config.githubRepo}/releases/latest`;
  }

  static isFullscreen(): boolean {
    const doc = document as FullscreenDocument;
    return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
  }

  static fullscreenSupported(): boolean {
    const el = document.documentElement as FullscreenElement;
    return typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function';
  }

  async toggleFullscreen(): Promise<void> {
    const doc = document as FullscreenDocument;
    const el = document.documentElement as FullscreenElement;
    try {
      if (PortalUI.isFullscreen()) {
        await (doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
      } else {
        await (el.requestFullscreen?.({ navigationUI: 'hide' }) ?? el.webkitRequestFullscreen?.());
      }
    } catch (error) {
      console.warn('[PortalUI] Tela cheia indisponível:', error);
    }
  }

  /* ------------------------------------------------------------------ */

  private render(state: GameState): void {
    this.root.dataset.state = state;
    // Tira o foco de botões para que Espaço não os "clique" durante o jogo.
    if (state === 'playing' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const focusTarget = this.root.querySelector<HTMLElement>(`[data-screen="${state}"] [data-autofocus]`);
    focusTarget?.focus({ preventScroll: true });
  }

  private static loadAvatar(): AvatarVariant {
    try {
      const saved = localStorage.getItem(AVATAR_STORAGE_KEY);
      if (saved === 'male' || saved === 'female') return saved;
    } catch {
      /* armazenamento indisponível (modo privado, file://) */
    }
    return 'male';
  }

  private selectAvatar(variant: AvatarVariant): void {
    if (variant === this.avatar) return;
    this.avatar = variant;
    try {
      localStorage.setItem(AVATAR_STORAGE_KEY, variant);
    } catch {
      /* ignora */
    }
    this.syncAvatarButtons();
    this.announceAvatar();
  }

  private syncAvatarButtons(): void {
    for (const [variant, button] of this.avatarButtons) {
      button.setAttribute('aria-checked', String(variant === this.avatar));
    }
  }

  private request(action: UiAction): void {
    this.bus.emit('ui:request', { action });
  }

  private readonly syncFullscreenLabels = (): void => {
    const active = PortalUI.isFullscreen();
    for (const button of this.fullscreenButtons) {
      const label = button.querySelector('span');
      if (label) label.textContent = active ? 'Sair da Tela Cheia' : 'Tela Cheia';
      button.setAttribute('aria-pressed', String(active));
    }
  };

  private build(): HTMLElement {
    const { title, tagline } = this.config;
    const root = el('div', { class: 'portal' });

    /* Menu inicial */
    const menu = el('section', { class: 'screen screen--menu', 'data-screen': 'menu', 'aria-label': 'Menu principal' });
    const brand = el('header', { class: 'brand' }, [
      el('p', { class: 'eyebrow' }, [`Protótipo 3D · ${__APP_VERSION__}`]),
      el('h1', { class: 'title' }, [title]),
      el('p', { class: 'tagline' }, [tagline]),
    ]);
    const download = el('a', {
      class: 'btn btn--ghost',
      href: this.releasesUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
    });
    download.append(svg(ICON.download), el('span', {}, ['Baixar (.zip)']));

    const actions = el('div', { class: 'actions' }, [this.fullscreenButton('btn btn--ghost'), download]);
    const catalog = buildCatalog(CATALOG, () => this.request('open-game'));
    const picker = el('div', { class: 'avatar-picker', role: 'radiogroup', 'aria-label': 'Personagem' });
    picker.append(el('span', { class: 'avatar-picker__label' }, ['Personagem']));
    for (const { variant, label } of AVATAR_OPTIONS) {
      const option = el('button', { class: 'avatar-option', type: 'button', role: 'radio' }, [label]);
      option.addEventListener('click', () => this.selectAvatar(variant));
      this.avatarButtons.set(variant, option);
      picker.append(option);
    }
    this.syncAvatarButtons();

    menu.append(brand, catalog, actions, picker, controlsLegend());

    /* Pausa */
    const pause = el('section', { class: 'screen screen--pause', 'data-screen': 'paused', 'aria-label': 'Jogo pausado' });
    const resume = this.button('Continuar', 'btn btn--primary', () => this.request('resume'), ICON.play);
    resume.dataset.autofocus = '';
    pause.append(
      el('div', { class: 'panel' }, [
        el('p', { class: 'eyebrow' }, ['ESC para continuar']),
        el('h2', { class: 'panel-title' }, ['Pausado']),
        el('div', { class: 'actions actions--stack' }, [
          resume,
          this.fullscreenButton('btn btn--ghost'),
          this.button('Voltar ao Menu', 'btn btn--ghost', () => this.request('menu'), ICON.home),
        ]),
      ]),
    );

    /* HUD da partida (o catálogo não tem HUD) */
    const hud = this.gameUI.hud;
    const pauseButton = this.button('Pausar', 'hud-pause', () => this.request('pause'), ICON.pause);
    pauseButton.setAttribute('aria-label', 'Pausar');
    pauseButton.dataset.screen = 'playing';

    root.append(menu, this.gameUI.menu, pause, this.gameUI.results, hud, pauseButton);
    return root;
  }

  private fullscreenButton(className: string): HTMLButtonElement {
    const button = this.button('Tela Cheia', className, () => void this.toggleFullscreen(), ICON.expand);
    if (!PortalUI.fullscreenSupported()) button.hidden = true;
    this.fullscreenButtons.push(button);
    return button;
  }

  private button(label: string, className: string, onClick: () => void, icon: string): HTMLButtonElement {
    const button = el('button', { class: className, type: 'button' });
    button.append(svg(icon), el('span', {}, [label]));
    button.addEventListener('click', onClick);
    return button;
  }
}

/* ---------------------------- helpers DOM ---------------------------- */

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

function kbd(label: string): HTMLElement {
  return el('kbd', {}, [label]);
}

function controlsLegend(): HTMLElement {
  return el('ul', { class: 'legend', 'aria-label': 'Controles' }, [
    el('li', {}, [kbd('W'), kbd('A'), kbd('S'), kbd('D'), el('span', {}, [' ou setas — mover'])]),
    el('li', {}, [kbd('Espaço'), el('span', {}, [' pular'])]),
    el('li', {}, [el('span', {}, ['arraste — girar a câmera · roda — zoom'])]),
    el('li', {}, [kbd('ESC'), el('span', {}, [' pausar'])]),
  ]);
}

const ICON = {
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  download: 'M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14',
  home: 'M4 11 12 4l8 7M6.5 9.5V20h11V9.5',
} as const;

function svg(path: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  icon.classList.add('icon');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', path);
  icon.append(p);
  return icon;
}
