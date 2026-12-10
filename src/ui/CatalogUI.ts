import type { EventBus } from '../core/EventBus';

/** Cartão do catálogo da plataforma. */
export interface CatalogEntry {
  readonly id: string;
  readonly title: string;
  readonly tagline: string;
  /** `ready` abre o jogo; `soon` mostra o selo "em breve" e não clica. */
  readonly status: 'ready' | 'soon';
  readonly tags: readonly string[];
}

/**
 * Catálogo de jogos da plataforma.
 *
 * Só monta DOM e chama de volta quando o jogador escolhe um jogo disponível — não
 * conhece regra de jogo nem estado da partida (isso é `main.ts` + core).
 */
export function buildCatalog(entries: readonly CatalogEntry[], onSelect: (id: string) => void): HTMLElement {
  const grid = el('div', { class: 'catalog', role: 'list', 'aria-label': 'Catálogo de jogos' });

  for (const entry of entries) {
    const card = el('article', { class: 'game-card', role: 'listitem', 'data-status': entry.status });
    card.append(
      el('div', { class: 'game-card__head' }, [
        el('h3', { class: 'game-card__title' }, [entry.title]),
        el('span', { class: 'game-card__status' }, [entry.status === 'ready' ? 'disponível' : 'em breve']),
      ]),
      el('p', { class: 'game-card__tagline' }, [entry.tagline]),
      el('div', { class: 'game-card__tags' }, entry.tags.map((tag) => el('span', { class: 'tag' }, [tag]))),
    );

    if (entry.status === 'ready') {
      const play = el('button', { class: 'btn btn--primary game-card__play', type: 'button' }, ['Jogar']);
      play.dataset.autofocus = '';
      play.addEventListener('click', () => onSelect(entry.id));
      card.append(play);
    } else {
      const disabled = el('button', { class: 'btn btn--ghost', type: 'button', disabled: 'disabled' }, ['Em breve']);
      card.append(disabled);
    }

    grid.append(card);
  }

  return grid;
}

/** Aviso curto usado no canto do catálogo (versão, dicas). */
export function buildCatalogNote(bus: EventBus): HTMLElement {
  const note = el('p', { class: 'catalog-note' }, ['Um jogo na plataforma por enquanto — BRIGA 3v3.']);
  bus.on('game:state', () => note.classList.remove('is-hidden'));
  return note;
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
