# GameNew

Fundação de um jogo 3D para navegador — **Vite + TypeScript (strict) + Three.js**.

- 🎮 **Jogar online:** https://yagosr47.github.io/gamenew/
- 📦 **Baixar (.zip offline):** https://github.com/yagosr47/gamenew/releases/latest

## Desenvolvimento

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # typecheck + build em dist/
npm run check:arch   # valida as fronteiras do ARCHITECTURE.md
```

## Jogos

A plataforma abre no **catálogo**. Hoje há um jogo disponível:

| Jogo | Modo | Estado |
|---|---|---|
| **BRIGA** | 3v3 na arena — 15 abates ou mais abates em 3 min | jogável |
| CORRIDA | percurso de plataformas (elevador, ponte estreita) | em breve |
| ILHA | coleta e sobrevivência | em breve |

**BRIGA** — você + 2 bots contra 3 bots. Escolha entre quatro brigões (Estopim, Muralha,
Ventania, Ferrugem), cada um com vida, velocidade, dano, cadência e munição próprios.

A arena **não tem pulo nem gravidade**: o movimento é plano, no chão, como em jogo de arena.
Todos os lutadores usam os **modelos de personagem da plataforma** (masculino/feminino), com
anel no chão e faixa no peito na cor do time.

Controles na partida: **WASD/Setas** mover · **clique curto** (ou **F**/Enter) atirar ·
**ESC** pausar. A mira é automática no inimigo mais próximo dentro do alcance.
No celular: **joystick** à esquerda, botão **Atirar** à direita.
Para testar a interface de toque no desktop, abra com `?touch` na URL.

No catálogo e no menu do jogo: **arrastar** gira a câmera, **roda/pinça** dá zoom.

## Publicação

1. **Uma única vez:** em *Settings → Pages → Build and deployment → Source*, escolha **GitHub Actions**.
2. Cada `push` na `main` publica o site automaticamente.
3. Para gerar o download offline:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

## Publicar no Vercel

O `vercel.json` da raiz já fixa o build (`npm run build`) e a saída (`dist/`) — não há nada para
configurar no painel. Como a saída é estática e usa caminhos relativos, funciona na raiz do domínio
e em qualquer subpasta.

1. **Uma única vez:** [vercel.com/new](https://vercel.com/new) → **Import Git Repository** →
   `yagosr47/gamenew` → **Deploy**.
2. A partir daí **cada branch e cada PR ganham uma URL de preview própria** — dá para testar uma
   branch sem passar pela `main` (que é o que o GitHub Pages exige).
3. Produção = `main` (domínio em *Settings → Domains*). Pela CLI, se preferir:

   ```bash
   npm i -g vercel
   vercel login
   vercel          # preview da branch atual
   vercel --prod   # produção
   ```

Variáveis opcionais no painel: `VITE_GITHUB_REPO` (padrão `yagosr47/gamenew`) e `VITE_APP_VERSION`
(aparece no menu).

Antes de contribuir, leia o **[ARCHITECTURE.md](./ARCHITECTURE.md)** — ele define quem pode editar o quê.
