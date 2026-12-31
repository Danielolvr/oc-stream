# OC Stream

Estúdio de transmissão da OChurch: uma operação, dois formatos (horizontal e vertical).

## Instalar

Em **Releases**, baixe `OC-Stream-Instalador-….exe` e abra. O Windows avisa que o editor é desconhecido, porque o programa não tem assinatura digital paga: **Mais informações** e **Executar assim mesmo**.

## Versão 0.4

Pronto: câmera (uma captura, dois enquadramentos), som com medidor, volume e mudo, ajuste manual do vertical, escolhas salvas, atualização pelo próprio programa, controle da câmera por VISCA (direção, zoom, foco, brilho, contraluz e posições), página da câmera dentro do programa, acompanhamento do pregador pelos rostos que a câmera detecta.

Pendente: entrada NDI, transmissão, gravação, cenas, GC, Holyrics, controle pelo celular, Drive e cortes.

## Como é feito

| Pasta | O que é |
|---|---|
| `motor/` | `motor.exe`, em C++, usa a libobs (OBS 33.0.3) para capturar e compor |
| `app/` | Electron: abre a janela e o motor, guarda as escolhas |
| `ui/` | Tela em React e TypeScript |
| `ferramentas/` | Montagem do motor e teste do programa instalado |

A tela manda comandos ao motor em JSON por `stdin`; o motor responde por `stdout` e envia as imagens de prévia por um pipe.

O instalador é montado pelo GitHub Actions em Windows. Para montar num PC com Visual Studio, Node 22 e GitHub CLI: `ferramentas/monta-motor.ps1`, `npm ci`, `npm run ui`, `npm run pacote`.

## Nova versão

Mude `version` no `package.json` e leve para `main`. O Actions monta, testa a instalação e a atualização e publica em Releases. O programa procura versões novas ao abrir e só instala quando a pessoa pede.

## Licença

GPL-2.0-or-later, por usar a libobs. Quem receber o programa tem direito ao código.
