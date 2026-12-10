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

Controles: **WASD/Setas** mover · **Espaço** pular · **arrastar** girar a câmera ·
**roda do mouse/pinça** zoom · **ESC** pausar.

No celular aparecem sozinhos o **joystick** (esquerda) e o botão **Pular** (direita).
Para testar a interface de toque no desktop, abra com `?touch` na URL
(ex.: `http://localhost:5173/?touch`).

## Publicação

1. **Uma única vez:** em *Settings → Pages → Build and deployment → Source*, escolha **GitHub Actions**.
2. Cada `push` na `main` publica o site automaticamente.
3. Para gerar o download offline:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

Antes de contribuir, leia o **[ARCHITECTURE.md](./ARCHITECTURE.md)** — ele define quem pode editar o quê.
