# ARCHITECTURE.md — Contrato Técnico

> **Este documento é normativo.** Toda contribuição (humana ou de IA) deve segui-lo.
> Em caso de conflito entre este arquivo e um comentário no código, **este arquivo vence** —
> e o código deve ser corrigido.

Stack: **Vite + TypeScript (strict) + Three.js**. Saídas: site no **GitHub Pages** e **.zip offline** nas **GitHub Releases**.

---

## 1. Papéis

O projeto é desenvolvido em paralelo por dois agentes com territórios separados:

| Papel | Sigla | Responsável por | Pode escrever em |
|---|---|---|---|
| **IA de Mecânicas** | `MEC` | regras do jogo, física, entrada, entidades, estados, câmera, fases, inimigos | `src/core/**` |
| **IA de Gráficos** | `GFX` | modelos 3D, materiais, animações, efeitos visuais, troca de placeholders | `src/graphics/**`, `public/models/**` |

Arquivos de **zona compartilhada** só mudam com justificativa explícita no commit/PR e sem quebrar o outro lado:
`src/main.ts`, `src/ui/**`, `src/style.css`, `index.html`, `ARCHITECTURE.md`, configs (`package.json`, `tsconfig.json`, `vite.config.ts`), `.github/**`, `scripts/**`.

**Regra de ouro:** cada agente **nunca edita arquivos do território do outro**. Se precisar de algo de lá, pede via contrato de eventos (§4) ou deixa um `TODO(MEC)` / `TODO(GFX)` no seu próprio território.

---

## 2. Mapa do repositório

```text
/
├── .github/workflows/
│   ├── deploy-web.yml      # push em main → build → GitHub Pages
│   └── release-zip.yml     # tag v* → build → .zip → GitHub Release
├── public/models/          # [GFX] .glb/.gltf servidos como ./models/<arquivo>
├── scripts/check-architecture.mjs  # fiscal das fronteiras (roda na CI)
├── src/
│   ├── main.ts             # [compartilhado] composition root + máquina de estados da app
│   ├── style.css           # [compartilhado] estilo do portal
│   ├── ui/                 # [compartilhado]
│   │   ├── PortalUI.ts     #   shell do portal: catálogo, pausa, tela cheia, download
│   │   ├── CatalogUI.ts    #   catálogo de jogos da plataforma
│   │   ├── GameUI.ts       #   menu do BRIGA, HUD da partida e tela de resultados
│   │   └── TouchControls.ts #  joystick de toque (o jogo da arena não usa pulo)
│   ├── core/               # [MEC]
│   │   ├── EventBus.ts     #   Pub/Sub tipado + MAPA DE EVENTOS (o contrato)
│   │   ├── GameLoop.ts     #   requestAnimationFrame + deltaTime limitado
│   │   ├── InputManager.ts #   WASD/Setas, Espaço, ESC, eixo virtual de toque, arraste de câmera
│   │   ├── OrbitCamera.ts  #   câmera de 3ª pessoa (órbita, zoom, movimento relativo)
│   │   ├── CollisionWorld.ts #  piso + blocos sólidos AABB (queries de apoio/teto/deslize)
│   │   ├── KinematicBody.ts #   velocidade, gravidade, colisão e limites (física da Fase 0)
│   │   ├── Entity.ts       #   entidade: root + placeholder + corpo + giro para o movimento
│   │   ├── EntityManager.ts #   registro de entidades + ÚNICO emissor de `entity:*`
│   │   ├── PlayerController.ts # entrada → corpo do jogador; tuning do pulo (coyote/buffer)
│   │   ├── WorldSandbox.ts #   cenário provisório do hub, luzes, câmera e entidades
│   │   └── game/           #   [MEC] jogo BRIGA (3v3): ver §12
│   │       ├── Brawlers.ts   #   elenco + armas (dados puros)
│   │       ├── Fighter.ts    #   vida, munição, recarga, respawn de um lutador
│   │       ├── Projectiles.ts #  pool de projéteis (parede + lutador)
│   │       ├── ArenaScene.ts #   geometria/luzes da arena + pontos de spawn
│   │       ├── Bots.ts       #   IA: mirar, manter distância, strafe, linha de tiro
│   │       └── Match.ts      #   orquestra a partida e emite match:*/combat:*
│   └── graphics/           # [GFX]
│       ├── AssetLoader.ts  #   GLTF/GLB com cache, somente caminhos ./models/
│       └── VisualRegistry.ts # manifesto visual + troca de placeholders + animações
└── ARCHITECTURE.md
```

---

## 3. Regras de dependência (verificadas na CI)

```text
          ┌──────────── main.ts (composição) ────────────┐
          ▼                    ▼                         ▼
       src/ui  ──type──▶   src/core   ◀──type──    src/graphics
                              ▲                          │
                              └──── somente EventBus ────┘
```

| De ↓ / Para → | `core` | `graphics` | `ui` | `three` |
|---|---|---|---|---|
| **core** | ✅ | ❌ | ❌ | ✅ |
| **graphics** | ⚠️ só `import type` | ✅ | ❌ | ✅ (+ `three/addons`) |
| **ui** | ⚠️ só `import type` | ❌ | ✅ | ❌ (evitar) |
| **main.ts** | ✅ | ✅ | ✅ | ✅ |

- A comunicação **em tempo de execução** entre `core` ↔ `graphics` ↔ `ui` acontece **exclusivamente pelo `EventBus`**.
- `npm run check:arch` falha o build se essas regras forem violadas. Não desative essa verificação.
- Nenhuma dependência de runtime nova além de `three` sem atualizar este documento.

---

## 4. Contrato de eventos (`src/core/EventBus.ts → GameEvents`)

| Evento | Payload | Emitido por | Consumido por |
|---|---|---|---|
| `game:state` | `{ state, previous }` (`'menu' \| 'playing' \| 'paused'`) | main | ui, qualquer |
| `ui:request` | `{ action: 'play' \| 'pause' \| 'resume' \| 'menu' }` | ui | main |
| `loop:tick` | `{ dt, elapsed }` — só quando **não** pausado | GameLoop | graphics (mixers), qualquer |
| `input:jump` | — | InputManager (teclado **ou** toque) | qualquer (SFX/VFX) |
| `input:pause-toggle` | — | InputManager | main |
| `input:move` | `{ x, y }` — eixo virtual, -1..1, magnitude ≤ 1 (x: +direita, y: +frente) | ui (joystick de toque) | core (`InputManager`) |
| `input:jump-request` | — | ui (botão de pulo) | core (`InputManager`, que então emite `input:jump`) |
| `world:ready` | `{ scene: Object3D; playHalfExtent: number }` | core (`WorldSandbox.init()`, **uma vez**, antes de `entity:spawned`) | graphics (monta cenário, céu e props) |
| `entity:spawned` | `{ id, kind, root, placeholder }` | core | graphics |
| `entity:despawned` | `{ id }` | core | graphics |
| `entity:moved` | `{ id, position, velocity, grounded }` (a cada quadro) | core | graphics, qualquer |
| `entity:state` | `{ id, state, previous }` (`'idle' \| 'walk' \| 'jump' \| 'fall'`) | core | graphics (animações) |
| `entity:jumped` | `{ id }` | core | graphics (VFX/SFX) |
| `entity:landed` | `{ id, impactSpeed }` | core | graphics (poeira, shake) |
| `avatar:changed` | `{ id, variant: 'male' \| 'female' }` — pode chegar **antes** do spawn | ui | graphics (troca o modelo) |
| `camera:distance` | `{ distance: number }` — câmera ↔ foco observado (m), já com o encurtamento por sólidos; só quando varia mais de **0,10 m** | core (`WorldSandbox`, após a câmera) | graphics (desvanece o avatar quando a câmera cola nele) |
| `input:attack-request` | — | ui (botão Atirar da HUD) | core (`InputManager` → `consumeAttack()`) |
| `match:started` | `{ mode, duration, targetKills }` | core (`Match.start()`) | ui (HUD) |
| `match:score` | `{ blue, red }` | core (`Match`) | ui, qualquer |
| `match:clock` | `{ secondsLeft, duration }` — só quando o segundo muda | core (`Match`) | ui (HUD) |
| `match:ended` | `{ winner, blue, red, seconds, scoreboard[] }` | core (`Match`) | main (→ `results`), ui (tabela) |
| `combat:hit` | `{ target, by, damage, hp, maxHp }` | core (`Match`) | graphics (VFX), ui (feedback de dano) |
| `combat:kill` | `{ victim, victimName, killer, killerName, blue, red }` | core (`Match`) | ui (kill feed), graphics |
| `player:vitals` | `{ hp, maxHp, ammo, maxAmmo, respawnIn, kills, deaths }` | core (`Match`, só quando muda) | ui (barra de vida, munição) |
| `trigger:entered` | `{ id }` — o jogador **entrou** numa caixa de gatilho (volume sem colisão) | core (`WorldSandbox`, 1× por entrada) | jogo/UI (mapeia o `id`: chegada, checkpoint, perigo) |
| `trigger:exited` | `{ id }` — saiu da caixa (pareado com `trigger:entered`) | core (`WorldSandbox`) | jogo/UI |
| `entity:respawned` | `{ id }` — o corpo caiu fora do mundo e voltou ao início | core (`EntityManager.respawn`) | jogo/UI (aviso, VFX) |

**Regras de evolução**

1. **Adicionar** evento/campo opcional: permitido a `MEC` (dono do arquivo). `GFX` solicita via `TODO(MEC)` no próprio território.
2. **Renomear/remover/mudar tipo**: proibido sem atualizar todos os consumidores **e** esta tabela no mesmo commit.
3. Payloads são **somente-leitura** para quem escuta. `position`/`velocity` podem ser o próprio `Vector3` do core — **nunca mutar**, copie se precisar guardar.
4. Listeners devem ser baratos: `entity:moved` e `loop:tick` disparam todo quadro.
5. Eventos de domínio usam o formato `dominio:verbo-no-passado` (`entity:landed`) ou `dominio:substantivo` (`game:state`).

---

## 5. Contrato de entidades (core ⇄ graphics)

Ao emitir `entity:spawned`, o core entrega:

- **`root: Object3D`** — **propriedade do core.** O core controla `position`, `rotation`, `scale` e a hierarquia acima dele.
  `GFX` **apenas adiciona filhos** ao `root` (o modelo) e nunca move o `root`.
- **`placeholder: Object3D`** — malha provisória do core. `GFX` pode **somente** alternar `placeholder.visible`.
  Se o carregamento do modelo falhar, o placeholder **deve** continuar visível. O core mexe apenas na
  **opacidade** dos materiais (`Entity.setPlaceholderOpacity`, usado pelo fade de câmera do §7) e nunca
  em `visible` — os dois donos não se atropelam.

**Convenções espaciais (obrigatórias para modelos):**

| Item | Convenção |
|---|---|
| Unidade | 1 unidade = **1 metro** |
| Eixo vertical | **+Y** para cima |
| Frente do personagem | **+Z local** (o core gira o `root` em Y para a direção do movimento) |
| Origem (pivot) | **nos pés**, centralizado em X/Z |
| Altura de referência do jogador | **1,6 m** (`PLAYER_DIMENSIONS` em `WorldSandbox.ts`) |

Ajustes finos (escala/offset/rotação) ficam em `VisualDefinition` no `VISUAL_MANIFEST`, nunca no core.

**Ciclo de vida (core):** `Entity` é o dado (root, placeholder, `KinematicBody`, estado); `EntityManager`
é o **único** que emite `entity:*` (`add`→`spawned`, `remove`→`despawned`, `setState`, `notifyMoved/Jumped/Landed`);
`PlayerController` traduz entrada em movimento. Novos tipos de entidade reutilizam `Entity` + `KinematicBody`
e um controlador próprio — sem tocar no graphics, desde que o `kind` já exista em `EntityKind`.

### 5.1 Contrato de cena (`world:ready`)

`WorldSandbox.init()` emite **`world:ready`** uma única vez, **antes** de `entity:spawned`,
com `{ scene, playHalfExtent }`. A partir daí o `GFX` monta o cenário (chão, props, céu,
iluminação de arte) **adicionando filhos** à cena.

| Regra | Detalhe |
|---|---|
| Propriedade da cena | A `Scene` e os nós criados pelo core pertencem ao core. `GFX` **adiciona** filhos; nunca remove nem move nós do core. |
| Área jogável | `playHalfExtent` é a meia-largura (m) de um quadrado centrado na origem onde o jogador anda. Nada de props/colisão visual dentro dele — é também o espaço onde a câmera circula. |
| Nós provisórios | Objetos de ambiente do core marcados com `name` começando em `debug:` **e** `userData.replaceable === true` (ex.: `debug:ground`, `debug:grid`, `debug:posts`) podem ser escondidos/removidos pelo `GFX` ao colocar a arte real. |
| Luzes | `HemisphereLight`, luz-chave (com sombra), preenchimento e contraluz são **do core** (garantem legibilidade do avatar). O `GFX` pode adicionar luzes de arte, mas não deve apagar as do core sem avisar o `MEC`. |
| Câmera e render | Câmera, renderer e loop continuam no core/`main.ts`. O `GFX` não cria câmera nem renderer. |
| Sólidos (colisão) | Blocos AABB são **do core** (`CollisionWorld`). `WorldSandbox.addSolidBlock({ center, size, id?, motion? })` cria colisão + malha `debug:solid-<id>`; `removeSolidBlock(id)` remove as duas. O `GFX` pode esconder a malha (`debug:`), mas a colisão continua valendo. Com `motion`, o bloco vira plataforma móvel (ver §7). |
| Gatilhos | `addTriggerBox({ id, center, size })` cria um volume **sem colisão** + wireframe `debug:trigger-<id>`; `removeTriggerBox(id)` remove os dois. O jogador dispara `trigger:entered`/`trigger:exited` (uma vez por travessia). `GFX` pode substituir o wireframe. |
| Buracos no piso | `addPit({ id, center: [x, z], size: [sx, sz] })` abre um buraco (o piso não apoia) + poço visual `debug:pit-<id>`. Quem cai abaixo de `y = −2` volta ao início (`entity:respawned`). |

### 5.2 Nível de teste (conteúdo do sandbox)

O `WorldSandbox` monta um nível mínimo com `addSolidBlock` — é o que valida a API de nível e o que o
`GFX` deve substituir por arte. Todos vêm com malha `debug:solid-<id>` (escondível) e colisão válida.

| Id | Centro / tamanho (m) | Para que serve |
|---|---|---|
| `curb` | `[5.4, 0.14, -1.5]` 2,8×0,28×1,4 | degrau de 0,28 m: sobe andando |
| `crate` | `[3, 0.4, -3]` 1,2×0,8×1,2 | caixote de 0,8 m: exige pulo |
| `platform` | `[-4, 0.6, -5]` 4×1,2×3 | plataforma de 1,2 m (limite do pulo) |
| `wall` | `[7, 1.2, 4]` 0,8×2,4×6 | parede alta: bloqueia e desliza |
| `tower` | `[-8, 1.6, 6]` 3×3,2×3 | obstáculo que a câmera precisa contornar |
| `lift` | `[12, 1.2, -6]` 2×0,4×2, y ±1 a 0,9 rad/s | elevador (carona vertical) |
| `slider` | `[12, 0.5, 6]` 2,4×0,4×1,6, x ±3 a 0,7 rad/s | esteira (carona horizontal) |
| `course-step-1..4` | `[-3.5..-6.5, ·, 12]` 1×0,28/0,56/0,84/1,12×3 | escada: 0,28 m por degrau |
| `course-landing` | `[-8.5, 0.56, 12]` 3×1,12×3 | topo da escada (1,12 m) |
| `course-island` | `[-13.5, 0.56, 12]` 2,5×1,12×3 | pouso depois de um vão de **2,25 m** (só com pulo) |
| `course-high` | `[-13.5, 0.6, 16]` 3×1,2×3 | 1,2 m: só com pulo, nunca pelo degrau |
| `course-bridge` | `[-9.75, 0.6, 16]` 4,5×1,2×**0,5** | ponte estreita (equilíbrio) |
| `course-finish` | `[-6.5, 0.6, 16]` 2×1,2×2 | fim do percurso, 1,2 m acima do chão |
| `course-pit` | buraco em `x −12,3..−9,95`, `z 10,6..13,4` | sob o vão: cair = respawn, não só voltar andando |
| `course-goal` | gatilho `[-6.5, 2.25, 16]` 2×2,3×2 | chegada: emite `trigger:entered`/`exited` |

Percurso: chão → escada → (vão de 2,25 m sobre o **poço**, só passando com pulo) → ilha → plataforma de
1,2 m → ponte de 0,5 m → plataforma final (gatilho de chegada). Medido em headless: pico do pulo
1,27–1,33 m, ponte atravessada com desvio lateral **0 m**, 6000 quadros de jogo aleatório no nível com 0
penetração de corpo/câmera, queda no poço → respawn no quadro 28.

---

## 6. Regras de assets 3D (`public/models/`)

1. Formato: **`.glb`** (preferido) ou `.gltf` com recursos embutidos. Sem `.fbx`/`.obj` no runtime.
2. Caminhos **sempre relativos**: o código referencia `'player.glb'` → resolvido para `./models/player.glb`.
   `AssetLoader.resolveModelPath` **rejeita** `/abs`, `http(s)://` e `..`. Isso mantém Pages (subpasta `/<repo>/`) e o .zip offline funcionando.
3. Nomes de arquivo: `kebab-case` minúsculo, sem espaços/acentos (`player.glb`, `props/crate-wood.glb`).
4. Orçamento por personagem: ≤ **3 MB** e ≤ **20 mil triângulos**; texturas ≤ **2048²** (preferir 1024²). Props: ≤ 500 KB.
5. Nomes de clipes do avatar padrão: **`Idle`, `Walk`, `Run`, `Jump`, `Fall`** (mapeados em `VisualDefinition.animations`;
   hoje o estado `walk` do core usa o clipe `Run`). Clipes faltantes caem no fallback definido em `STATE_FALLBACKS`.
6. Todo asset novo deve ser registrado no `VISUAL_MANIFEST` (em `VisualRegistry.ts`) — não carregue modelos "soltos" pelo código.
7. Licença/autoria do asset anotada em `public/models/CREDITS.md` quando não for de autoria própria.

### 6.1 Pipeline Blender → jogo

| Item | Regra |
|---|---|
| Fonte | `.blend` em `art/` (ex.: `art/avatars.blend`), de preferência gerado por script versionado (`art/build_avatars.py`, `art/animate_avatars.py`). Nunca em `public/`. |
| Saída | `.glb` em `public/models/` (ex.: `public/models/avatar_male.glb`). |
| Escala | 1 unidade = 1 m; transformações aplicadas (`Ctrl+A → All Transforms`). |
| Orientação | Personagem olha para **−Y** no Blender, em pé em +Z. O exportador converte para +Y up / frente +Z. |
| Origem | Nos pés, centralizada (ponto mais baixo em Z = 0). |
| Materiais | Só *Principled BSDF* (cor, rugosidade, metálico, emissão). Texturas embutidas no .glb. |
| Esqueleto padrão | `root` → `hips` → `spine` → `head`; `upper_arm.L/R` → `forearm.L/R`; `thigh.L/R` → `shin.L/R`. **Todos os personagens humanoides da plataforma usam estes nomes**, para reaproveitar as animações. |
| Animações | Uma *Action* por clipe, cada uma numa trilha NLA com o mesmo nome do clipe. Loops com 1º e último quadro iguais. 30 fps. |
| Exportação | glTF Binary · *Selected Objects* · *Active Scene* · *+Y Up* · *Apply Modifiers* · Animation mode **NLA Tracks** · sem câmeras/luzes. |
| Orçamento | Avatar ≤ 15 mil triângulos (atuais: ~13 mil e ~14 mil), ≤ 24 materiais, ≤ 800 KB. Meta futura: atlas de textura para reduzir materiais. |

### 6.2 Avatares padrão da plataforma

- Duas variações: **masculino** (`avatar_male.glb`, boné com aba para trás) e **feminino** (`avatar_female.glb`, aba para frente e rabo de cavalo).
  Mesmo esqueleto, mesmas animações, mesma altura (~1,65 m com o boné).
- O jogador escolhe no portal; a escolha fica salva no navegador e chega ao graphics via `avatar:changed`.
- Registro em `AVATAR_MANIFEST` (`src/graphics/VisualRegistry.ts`). Novas variações = novo `.glb` com o esqueleto padrão + nova entrada lá + novo valor em `AvatarVariant`.

---

## 7. Tempo, loop e física

- Toda lógica dependente de tempo usa o **`dt` em segundos** recebido em `update(dt, elapsed)` ou `loop:tick`.
- **Proibido** em gameplay: `setTimeout`/`setInterval`, `Date.now()`, `performance.now()` direto — eles ignoram a pausa.
- `dt` é limitado a `0.1 s` (`GameLoop.maxDelta`) para evitar túneis/teleportes após travadas.
- Suavizações usam forma independente de FPS: `1 - Math.exp(-taxa * dt)`.
- "Game feel" do pulo em `PLAYER_TUNING`: `coyoteTime` (perdão após sair do chão) e `jumpBuffer`
  (toque guardado até poder pular). Ambos são contadores em segundos, decrementados com `dt`
- **Colisão (Fase 0)**: piso infinito + blocos AABB de `CollisionWorld`. O corpo é um prisma
  (raio em X/Z, altura em Y); o movimento horizontal vai em sub-passos de ≤ meio raio (nada de
  atravessar parede com `dt` alto), desliza nas faces e resolve teto. Sem colisão entre corpos.
- **Modo plano (jogos sem plataforma)**: `KinematicBody.slideOnPlane(dt, collision)` move só no XZ, zera a
  velocidade vertical e deixa o corpo sempre apoiado — é o movimento do BRIGA (§12.3). Quem tem pulo usa
  `step(dt, gravity, collision)`.
- **Ponto de troca do Rapier**: apenas `KinematicBody.step`/`moveHorizontal` — inclusive a carona em
  sólido móvel, que vira velocidade de plataforma (`KinematicCharacterController`) em vez de delta
  somado à mão. `PlayerController`, `Entity`, `EntityManager`, `WorldSandbox` e o graphics não mudam.
- **Degrau automático**: `KinematicBody.stepHeight` (padrão 0,3 m). Andando, o corpo sobe blocos baixos
  (meio-fio, caixa rasa); acima disso (caixote de 0,8 m) continua exigindo pulo.
- **Câmera**: `OrbitCamera` recebe o `CollisionWorld` e encurta a órbita quando há sólido entre o foco e a
  câmera (`raycastDistance`, folga de 0,25 m). A posição interpolada também é grampeada, então a câmera
  não atravessa parede nem em deslocamento rápido. A prioridade é **nunca entrar no sólido**: se o
  obstáculo está mais perto que a distância confortável, a câmera cola no avatar (mínimo `0.15 m`) em vez
  de ficar dentro da parede. Como nessa hora o avatar enche a tela, o core publica `camera:distance`
  (histerese de 10 cm) e desvanece o **próprio placeholder** com `smoothstep` entre 0,9 m e 1,8 m
  (`Entity.setPlaceholderOpacity`: opacidade, `transparent`, `depthWrite` e `castShadow`, **nunca**
  `visible`). O graphics aplica o mesmo critério no modelo real quando o placeholder já foi trocado. No
  menu a órbita continua livre (enquadramento fixo).
- **Buraco no piso**: `CollisionWorld.addVoid` marca uma área onde `support` devolve `-Infinity` em vez do
  chão, então o corpo cai. Só perde o apoio quando a **pegada inteira** está sobre o buraco — na borda ele
  continua de pé (nada de flutuar com meio pé fora).
- **Queda fora do mundo**: abaixo de `y = −2` o `WorldSandbox` chama `EntityManager.respawn`, que reseta o
  corpo (posição, velocidade, apoio) e emite `entity:respawned`; a câmera dá `snap` no mesmo quadro para
  não virar um voo de 20 m. A regra é do sandbox (jogo), não do `KinematicBody`.
- Apoiar em um bloco só conta se o topo estiver sob a pegada do corpo e abaixo dos pés no início do
  passo (`supportHeight`), o que evita "grudar" em paredes e deixa o coyote time funcionar em bordas.
- **Sólidos móveis (plataformas/elevadores)**: `SolidBox.motion` = `{ axis: 'x' | 'y' | 'z', amplitude,
  speed, phase? }` desloca o bloco de `amplitude * sin(speed * elapsed + phase)` em torno do centro
  original. `CollisionWorld.update(elapsed)` recalcula centro, `min/max` e grava em cada bloco o `delta`
  do último quadro. Quem está **apoiado** naquele bloco (`KinematicBody.supportId`, definido pela mesma
  checagem que dá `grounded`) recebe `carriedDelta(id)` no início do `step()`, antes da gravidade e da
  integração — por isso o pé acompanha o topo exato, sem afundar subindo nem flutuar descendo. Sair da
  borda zera `supportId` e o corpo cai normalmente.
- **Ordem no `WorldSandbox.update`**: `collisionWorld.update(elapsed)` → `syncMovingSolidMeshes()` →
  `PlayerController`s → câmera. A colisão anda antes de qualquer corpo, e a malha `debug:` é copiada do
  AABB depois do update (a malha nunca é fonte de verdade).
- Sistemas novos implementam `Updatable` e são registrados em `main.ts` via `loop.addSystem(...)`.
- Controladores de entidade (ex.: `PlayerController`) também são `Updatable`, mas **não** entram no loop:
  o `WorldSandbox` os chama na ordem certa (entidades → câmera) dentro do seu próprio `update`.

---

## 8. Entrada, estados e UI

- Teclas em `KEY_BINDINGS` (`InputManager.ts`), por `KeyboardEvent.code` (independe do layout ABNT/US).
- O `InputManager` só aceita gameplay quando o estado é `playing` (`setEnabled`).
- **Toque**: a UI (`src/ui/TouchControls.ts`) desenha joystick + botão de pulo, visíveis apenas em
  dispositivos de toque (ou `?touch` na URL, para depurar no desktop) e apenas em `playing`.
  Ela **não** implementa movimento: publica `input:move` / `input:jump-request`, e o `InputManager`
  resolve tudo no mesmo `getMoveAxis()` / `consumeJump()` do teclado. O pulo continua *edge-triggered*.
- **Câmera**: arraste com mouse/dedo sobre o canvas gira a órbita (`InputManager.consumeLook` →
  `OrbitCamera.rotate`); roda do mouse e pinça de dois dedos dão zoom (`consumeZoom` →
  `OrbitCamera.zoom`, distância limitada a 4,8–13 m). O movimento WASD/toque é **relativo à
  câmera** (`OrbitCamera.resolveMoveDirection`). No menu a órbita é automática e o arraste/zoom
  são ignorados.
- Máquina de estados da aplicação vive **somente** em `main.ts`: `menu → playing ⇄ paused → menu`.
- Pausa automática: `ESC`/`P`, saída da tela cheia, aba oculta.
- A UI **não** chama sistemas diretamente: emite `ui:request` e reage a `game:state`.

---

## 9. Build, deploy e release

| Ação | Resultado |
|---|---|
| `npm run dev` | servidor local com HMR |
| `npm run build` | `tsc --noEmit` + `vite build` → `dist/` |
| `npm run check:arch` | valida §3 |
| push em `main` | **deploy-web.yml** publica em `https://<usuario>.github.io/<repo>/` |
| `git tag v0.1.0 && git push origin v0.1.0` | **release-zip.yml** cria a Release com `<repo>-v0.1.0.zip` |

- `base: './'` e saída em **um único script clássico (IIFE)**: o `index.html` do .zip abre com duplo clique (`file://`).
- Tags com hífen (`v0.2.0-beta.1`) viram **pré-release**.
- O botão **Baixar Jogo (.zip)** aponta para `https://github.com/<repo>/releases/latest`.

---

## 10. Checklist antes de cada commit

- [ ] Editei **somente** meu território (ou a zona compartilhada com justificativa).
- [ ] `npm run build` e `npm run check:arch` passam sem erros.
- [ ] Sem `any`, sem `// @ts-ignore`, sem `as unknown as` para burlar tipos.
- [ ] Eventos novos foram adicionados em `GameEvents` **e** na tabela do §4.
- [ ] Assets novos seguem §5–§6 e estão no `VISUAL_MANIFEST`.
- [ ] O jogo continua jogável com o placeholder se um `.glb` faltar.

## 11. Proibições explícitas

- ❌ `core` importar `three/addons`, `graphics/` ou `ui/`.
- ❌ `graphics` mover `root`, alterar física, ler teclado ou emitir eventos `entity:*`.
- ❌ Caminhos absolutos ou URLs externas para assets/scripts (quebra Pages e offline).
- ❌ Dependências de CDN em runtime (o .zip precisa funcionar sem internet).
- ❌ Alterar `base`, o formato `iife` ou os workflows sem atualizar este documento.

---

## 12. Camada de jogo — plataforma e BRIGA

O motor não é o jogo. Esta seção separa as duas coisas e fixa o contrato entre elas.

### 12.1 Plataforma (catálogo)

- O `main.ts` guarda **um** estado macro (`GameState`): `menu` (catálogo) → `game-menu`
  (menu do jogo) → `playing` → `paused` / `results` → `menu`.
- O catálogo é **dado da UI** (`src/ui/CatalogUI.ts`): título, texto, tags e `status`
  (`ready`/`soon`). Só `briga` está `ready`; os outros cartões existem para mostrar o formato
  da plataforma e **não** prometem data.
- Escolher um jogo `ready` emite `ui:request { action: 'open-game' }`. A UI nunca cria sessão:
  quem instancia `Match` é o `main.ts`.

### 12.2 Sessões

Há duas sessões, e só uma roda por vez:

| Sessão | Papel | Quem usa |
|---|---|---|
| `WorldSandbox` (hub) | cenário livre + câmera orbital; fundo do catálogo e do menu do jogo | `menu`, `game-menu` |
| `Match` (BRIGA) | arena 3v3 com 6 lutadores, projéteis e placar | `playing`, `paused`, `results` |

Ambas expõem `scene`/`camera` e `update(dt, elapsed)`; o `main.ts` renderiza a `view` ativa.
Trocar de sessão **não** recria o `EventBus`, o `InputManager` nem o `GameLoop`.

### 12.3 BRIGA 3v3 (regras da fase atual)

| Item | Valor |
|---|---|
| Times | azul (jogador + 2 bots) × vermelho (3 bots) |
| Vitória | primeiro a **15 abates** ou mais abates ao fim de **3 min** (empate é possível) |
| Respawn | 5 s, no ponto de spawn do time, vida e munição cheias |
| Munição | por brigão (3–4 tiros); recarga **uma** munição a cada `reload` |
| Mira do jogador | automática no inimigo vivo mais próximo dentro do alcance |
| Tiro | clique/toque curto, tecla **F**/Enter ou o botão **Atirar** da HUD |
| Câmera | fixa atrás do azul, seguindo o jogador (sem órbita no modo partida) |
| **Física** | **plana**: sem pulo, sem gravidade, sem queda (`KinematicBody.slideOnPlane`). O corpo desliza no XZ, mantém os pés no chão e só emite `idle`/`walk` |
| Time visível | anel no chão + faixa no peito com a cor do time (o modelo do avatar é do graphics; o core só acrescenta essas duas peças) |
| Bots | IA em `Bots.ts`: aproximam, mantêm ~60% do alcance, fazem strafe e só atiram com linha de tiro livre (**determinística**, semente própria) |

### 12.4 Regras de camada (não negociáveis)

1. `src/core/game/**` é **MEC**: pode importar `three` e qualquer coisa de `src/core/**`;
   não importa `ui/` nem `graphics/`.
2. A UI só conhece o jogo por `import type` (BrawlerDefinition, MatchScoreRow) e por eventos.
   O elenco chega ao `PortalUI` pelo `main.ts` (`PortalConfig.brawlers`) — a UI **não** importa
   `BRAWLERS` em runtime.
3. Quem cria/destrói `Match` é o `main.ts`. `dispose()` remove entidades (emite
   `entity:despawned`) e libera geometria/materiais.
4. O jogador da partida usa id próprio (`briga:player`, constante `MATCH_PLAYER_ID`) para não
   colidir com o `player` do hub no `VisualRegistry`; o `main.ts` emite `avatar:changed` para
   esse id **antes** de construir a partida.
5. **Todos** os lutadores usam `EntityKind = 'player'`, ou seja, os **modelos de personagem da
   plataforma**. O `Match` emite `avatar:changed` para cada bot antes do spawn (variantes
   alternadas) e o `main.ts` faz o mesmo para `briga:player` com a escolha do jogador. O
   placeholder do core continua sendo o fallback se o `.glb` falhar (pintado com a cor do time).
