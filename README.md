# OC Stream

Estúdio de transmissão da OChurch: uma operação, dois formatos (horizontal e vertical).

## Instalar

Em **Releases**, baixe `OC-Stream-Instalador-….exe` e abra. O Windows avisa que o editor é desconhecido, porque o programa não tem assinatura digital paga: **Mais informações** e **Executar assim mesmo**.

## Versão 0.1

Pronto: câmera (uma captura, dois enquadramentos), som com medidor, volume e mudo, ajuste manual do vertical, escolhas salvas.

Pendente: transmissão, gravação, cenas, GC, Holyrics, seguir o pregador, controle pelo celular, Drive, cortes e atualização automática.

## Como é feito

| Pasta | O que é |
|---|---|
| `motor/` | `motor.exe`, em C++, usa a libobs (OBS 33.0.3) para capturar e compor |
| `app/` | Electron: abre a janela e o motor, guarda as escolhas |
| `ui/` | Tela em React e TypeScript |
| `ferramentas/` | Montagem do motor e teste do programa instalado |

A tela manda comandos ao motor em JSON por `stdin`; o motor responde por `stdout` e envia as imagens de prévia por um pipe.

O instalador é montado pelo GitHub Actions em Windows. Para montar num PC com Visual Studio, Node 22 e GitHub CLI: `ferramentas/monta-motor.ps1`, `npm ci`, `npm run ui`, `npm run pacote`.

## Licença

GPL-2.0-or-later, por usar a libobs. Quem receber o programa tem direito ao código.
