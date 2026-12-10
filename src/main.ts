/**
 * Composition root — cria e conecta os módulos. Não contém regras de jogo.
 * Fluxo: UI pede ação (ui:request) → main troca o estado → emite game:state.
 */
import './style.css';
import { ACESFilmicToneMapping, PCFShadowMap, SRGBColorSpace, WebGLRenderer } from 'three';
import { EventBus, type GameState } from './core/EventBus';
import { GameLoop } from './core/GameLoop';
import { InputManager } from './core/InputManager';
import { WorldSandbox } from './core/WorldSandbox';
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
    tagline: 'Fundação jogável em 3D — mecânicas, mundo e personagens chegam nas próximas etapas.',
    githubRepo: GITHUB_REPO,
    playerId: 'player',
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
  const world = new WorldSandbox(bus, input);
  world.init();
  void visuals.preloadAvatars(); // deixa a troca no seletor instantânea

  const loop = new GameLoop(bus);
  loop.addSystem(world);
  loop.setRenderer(() => renderer.render(world.scene, world.camera));

  /* --------------------------- máquina de estados --------------------------- */
  let state: GameState = 'menu';
  const setState = (next: GameState): void => {
    if (next === state) return;
    const previous = state;
    state = next;

    input.setEnabled(next === 'playing');
    loop.setPaused(next === 'paused');
    world.setMode(next === 'menu' ? 'menu' : 'play');
    if (next === 'menu') world.resetPlayer();

    bus.emit('game:state', { state: next, previous });
  };

  bus.on('ui:request', ({ action }) => {
    switch (action) {
      case 'play':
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

  // Conteúdo do nível: o core só informa o id do gatilho; o significado é da camada de jogo.
  bus.on('trigger:entered', ({ id }) => {
    if (id === 'course-goal') ui.notify('Percurso concluído!');
  });
  bus.on('entity:respawned', () => ui.notify('Você caiu — de volta ao início'));

  bus.on('input:pause-toggle', () => {
    if (state === 'playing') setState('paused');
    else if (state === 'paused') setState('playing');
  });

  // O navegador consome o ESC para sair da tela cheia; nesse caso, pausamos.
  document.addEventListener('fullscreenchange', () => {
    if (!PortalUI.isFullscreen() && state === 'playing') setState('paused');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') setState('paused');
  });

  /* ------------------------------ redimensionar ------------------------------ */
  const resize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setSize(width, height, false);
    world.setAspect(width / Math.max(height, 1));
  };
  window.addEventListener('resize', resize);
  resize();

  loop.start();

  if (import.meta.env.DEV) {
    Object.assign(window, { __game: { bus, world, loop, input, loader } });
  }
}

bootstrap();
