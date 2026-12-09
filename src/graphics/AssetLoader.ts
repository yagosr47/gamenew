import type { AnimationClip, Group, Object3D } from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export interface LoadedModel {
  /** Caminho relativo resolvido (ex.: `./models/player.glb`). */
  readonly url: string;
  /** Cena original em cache. NÃO adicione à cena do jogo — use `instantiate()`. */
  readonly source: Group;
  readonly animations: readonly AnimationClip[];
  /** Cria uma cópia independente (suporta SkinnedMesh/esqueletos). */
  instantiate(): Object3D;
}

export type ProgressCallback = (loadedBytes: number, totalBytes: number) => void;

/**
 * Carregador de modelos GLTF/GLB com cache.
 *
 * REGRA: somente caminhos relativos dentro de `./models/` (pasta `public/models/`).
 * Isso garante que o jogo funcione tanto em `https://<user>.github.io/<repo>/`
 * quanto no .zip offline. URLs absolutas, `/raiz` e `..` são rejeitados.
 */
export class AssetLoader {
  static readonly MODELS_DIR = './models/';

  private readonly gltfLoader = new GLTFLoader();
  private readonly cache = new Map<string, Promise<LoadedModel>>();

  /** `'player.glb'` ou `'chars/hero.glb'` → `'./models/player.glb'`. */
  static resolveModelPath(file: string): string {
    const clean = file.trim().replace(/^\.\/models\//, '').replace(/^models\//, '');
    if (clean.length === 0) throw new Error('[AssetLoader] Nome de arquivo vazio.');
    if (/^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('/') || clean.startsWith('\\')) {
      throw new Error(`[AssetLoader] Use apenas caminhos relativos dentro de ./models/ (recebido: "${file}").`);
    }
    if (clean.split(/[\\/]/).includes('..')) {
      throw new Error(`[AssetLoader] ".." não é permitido em caminhos de modelo (recebido: "${file}").`);
    }
    if (!/\.(glb|gltf)$/i.test(clean)) {
      throw new Error(`[AssetLoader] Apenas .glb/.gltf são suportados (recebido: "${file}").`);
    }
    return AssetLoader.MODELS_DIR + clean;
  }

  /** Carrega (ou reaproveita do cache) um modelo de `public/models/`. */
  loadModel(file: string, onProgress?: ProgressCallback): Promise<LoadedModel> {
    const url = AssetLoader.resolveModelPath(file);
    const cached = this.cache.get(url);
    if (cached) return cached;

    if (location.protocol === 'file:') {
      console.warn(
        `[AssetLoader] Carregando "${url}" via file:// — alguns navegadores bloqueiam isso. ` +
          'Se o modelo não aparecer, rode um servidor local (veja LEIA-ME.txt).',
      );
    }

    const promise = this.gltfLoader
      .loadAsync(url, (event) => onProgress?.(event.loaded, event.total))
      .then((gltf: GLTF): LoadedModel => {
        const source = gltf.scene;
        return {
          url,
          source,
          animations: gltf.animations,
          instantiate: () => cloneSkinned(source),
        };
      })
      .catch((error: unknown) => {
        this.cache.delete(url); // permite nova tentativa
        throw error instanceof Error ? error : new Error(String(error));
      });

    this.cache.set(url, promise);
    return promise;
  }

  /** Pré-carrega vários modelos; falhas individuais não interrompem os demais. */
  async preload(files: readonly string[]): Promise<PromiseSettledResult<LoadedModel>[]> {
    return Promise.allSettled(files.map((file) => this.loadModel(file)));
  }

  clearCache(): void {
    this.cache.clear();
  }
}
