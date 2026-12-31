// Página da própria câmera dentro do OC Stream.
const { WebContentsView, session } = require('electron');
const { EventEmitter } = require('node:events');

class Pagina extends EventEmitter {
  constructor(janela) { super(); this.janela = janela; this.fase = 'fechada'; }
  avisa(fase) { this.fase = fase; this.emit('estado', { ev: 'pagina', fase }); }

  mostra(area, endereco) {
    if (!area) { this.visivel = false; this.descansa(); return; }
    this.visivel = true;
    if (!this.vista) this.cria();
    this.vista.setBounds(area);
    if (this.origem !== endereco) this.abre(endereco);
    this.vista.setVisible(this.fase === 'aberta');
  }
  // Escondida, a página seguiria decodificando vídeo à toa.
  descansa() { if (!this.origem) return; this.vista.setVisible(false); this.origem = null; this.avisa('fechada'); this.vista.webContents.loadURL('about:blank').catch(() => {}); }
  cria() {
    const s = session.fromPartition('persist:camera');
    s.setPermissionRequestHandler((_w, _p, responde) => responde(false));
    s.on('will-download', (e) => e.preventDefault());
    const v = this.vista = new WebContentsView({ webPreferences: { session: s, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    v.setBackgroundColor('#0b0c0f');
    v.setBorderRadius(14);
    v.setVisible(false);
    this.janela.contentView.addChildView(v);
    const w = v.webContents;
    w.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Só a câmera: a página não pode levar para outro endereço.
    const segura = (e) => { let o = ''; try { o = new URL(e.url).origin; } catch { /* endereço inválido */ } if (o !== this.origem) e.preventDefault(); };
    w.on('will-navigate', segura);
    w.on('will-redirect', segura);
    w.on('did-finish-load', () => { if (this.falhou || !this.origem) return; this.avisa('aberta'); v.setVisible(!!this.visivel); });
    w.on('did-fail-load', (_e, cod, _d, _u, principal) => { if (!principal || cod === -3 || !this.origem) return; this.falhou = true; v.setVisible(false); this.avisa('erro'); });
  }
  abre(endereco) {
    this.origem = endereco;
    this.falhou = false;
    this.avisa('abrindo');
    this.vista.setVisible(false);
    this.vista.webContents.loadURL(endereco + '/autoframing').catch(() => {});
  }
  recarrega() { if (this.vista && this.origem) this.abre(this.origem); }

}
module.exports = { Pagina };
