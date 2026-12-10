/**
 * Composition root — cria e conecta os módulos. Não contém regras de jogo.
 * Fluxo: UI pede ação (ui:request) → main troca o estado → emite game:state.
 *
 * Sessões: o **hub** (`WorldSandbox`) fica de fundo no catálogo/menu do jogo; a **partida**
 * (`Match`) entra no lugar dele enquanto o jogo roda. Só uma sessão é renderizada e
 * atualizada por vez — as duas usam o mesmo `EventBus`, `InputManager` e `GameLoop`.
 */
import './style.css';
import { ACESFilmicToneMapping, PCFShadowMap, SRGBColorSpace, WebGLRenderer } from 'three';
import type { PerspectiveCamera, Scene } from 'three';
import { EventBus, type GameState } from './core/EventBus';
import { GameLoop } from './core/GameLoop';
import { InputManager } from './core/InputManager';
import { WorldSandbox } from './core/WorldSandbox';
import { BRAWLERS } from './core/game/Brawlers';
import { Match, MATCH_PLAYER_ID } from './core/game/Match';
import { AssetLoader } from './graphics/AssetLoader';
import { VisualRegistry } from './graphics/VisualRegistry';
import { PortalUI } from './ui/PortalUI';

const GITHUB_REPO = import.meta.env.VITE_GITHUB_REPO || 'yagosr47/gamenew';

function requireElement<T extends Element>(selector: string, type: new () => T): T {
  const node = document.querySelector(selector);
  if (!(node instanceof type)) throw new Error(`Elemento obrigatório não encontrado: ${selector}`);
  return node;
}

function createRenderer(canvas: HTMLCanvasElement): WebGLRenderer | null {
  try {
    const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    return renderer;
  } catch (error) {
    console.error('[main] WebGL indisponível:', error);
    return null;
  }
}

function bootstrap(): void {
  const canvas = requireElement('#game-canvas', HTMLCanvasElement);
  const uiRoot = requireElement('#ui-root', HTMLDivElement);

  const bus = new EventBus();
  const ui = new PortalUI(uiRoot, bus, {
    title: 'GAMENEW',
    tagline: 'Plataforma de jogos 3D no navegador. Um catálogo, um motor, várias ideias.',
    githubRepo: GITHUB_REPO,
    playerId: 'player',
    brawlers: BRAWLERS,
  });

  const renderer = createRenderer(canvas);
  if (!renderer) {
    document.body.classList.add('no-webgl');
    return;
  }

  const input = new InputManager(bus, { lookSurface: canvas });
  const loader = new AssetLoader();
  const visuals = new VisualRegistry(bus, loader); // escuta antes do spawn
  ui.announceAvatar(); // aparência escolhida chega antes do spawn → um único carregamento
  void visuals.preloadAvatars();

  /* ------------------------------- sessões -------------------------------- */
  const hub = new WorldSandbox(bus, input);
  hub.init();

  let match: Match | null = null;
  let selectedBrawler = BRAWLERS[0]?.id ?? '';
  /** O que está sendo renderizado/atualizado agora. */
  let view: { readonly scene: Scene; readonly camera: PerspectiveCamera } = hub;

  const startMatch = (): void => {
    match?.dispose();
    // A partida usa um id próprio ("briga:player"); avisa o graphics antes do spawn
    // para o avatar escolhido valer também dentro da arena.
    bus.emit('avatar:changed', { id: MATCH_PLAYER_ID, variant: ui.avatarVariant });
    match = new Match({ bus, input, brawlerId: selectedBrawler });
    match.setAspect(window.innerWidth / Math.max(window.innerHeight, 1));
    view = match;
    match.start();
  };

  const endMatch = (): void => {
    match?.dispose();
    match = null;
    view = hub;
  };

  const loop = new GameLoop(bus);
  loop.addSystem({
    update: (dt: number, elapsed: number) => {
      if (match) match.update(dt, elapsed);
      else hub.update(dt, elapsed);
    },
  });
  loop.setRenderer(() => renderer.render(view.scene, view.camera));

  /* --------------------------- máquina de estados --------------------------- */
  let state: GameState = 'menu';
  const setState = (next: GameState): void => {
    if (next === state) return;
    const previous = state;
    state = next;

    input.setEnabled(next === 'playing');
    loop.setPaused(next === 'paused');
    hub.setMode(next === 'menu' || next === 'game-menu' ? 'menu' : 'play');
    if (next === 'menu') endMatch();

    bus.emit('game:state', { state: next, previous });
  };

  bus.on('ui:request', ({ action, brawlerId }) => {
    switch (action) {
      case 'open-game':
        setState('game-menu');
        break;
      case 'pick-brawler':
        if (brawlerId) selectedBrawler = brawlerId;
        break;
      case 'play':
        startMatch();
        setState('playing');
        break;
      case 'pause':
        if (state === 'playing') setState('paused');
        break;
      case 'resume':
        if (state === 'paused') setState('playing');
        break;
      case 'menu':
        setState('menu');
        break;
    }
  });

  bus.on('match:ended', () => setState('results'));

  bus.on('input:pause-toggle', () => {
    if (state === 'playing') setState('paused');
    else if (state === 'paused') setState('playing');
  });

  /* ------------------------------ redimensionar ------------------------------ */
  const resize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setSize(width, height, false);
    const aspect = width / Math.max(height, 1);
    hub.setAspect(aspect);
    match?.setAspect(aspect);
  };
  window.addEventListener('resize', resize);
  resize();

  // O navegador consome o ESC para sair da tela cheia; nesse caso, pausamos.
  document.addEventListener('fullscreenchange', () => {
    if (!PortalUI.isFullscreen() && state === 'playing') setState('paused');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') setState('paused');
  });

  loop.start();

  if (import.meta.env.DEV) {
    Object.assign(window, { __game: { bus, hub, loop, input, loader, get match() { return match; } } });
  }
}

bootstrap();
