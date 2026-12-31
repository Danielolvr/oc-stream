// Página da própria câmera dentro do OC Stream, com gravador de comandos.
// O gravador existe para descobrir como a página liga a IA e escolhe a pessoa.
// Senhas, usuários, tokens e cookies nunca entram no arquivo.
const { WebContentsView, session } = require('electron');
const { EventEmitter } = require('node:events');
const { esconde } = require('./esconde.js');

class Pagina extends EventEmitter {
  constructor(janela) { super(); this.janela = janela; this.fase = 'fechada'; this.linhas = null; }
  avisa(fase) { this.fase = fase; this.emit('estado', { ev: 'pagina', fase, gravando: !!this.linhas, total: this.linhas?.length ?? 0 }); }

  mostra(area, endereco) {
    if (!area) { this.visivel = false; if (this.vista) this.vista.setVisible(false); this.descansa(); return; }
    this.visivel = true;
    this.cria();
    this.vista.setBounds(area);
    if (this.origem !== endereco) this.abre(endereco);
    this.vista.setVisible(this.fase === 'aberta');
  }
  // Abre sem mostrar, só para descobrir o canal dos rostos.
  espia(endereco) { if (this.origem) return; this.cria(); this.vista.setBounds({ x: 0, y: 0, width: 1280, height: 720 }); this.abre(endereco); }
  // Escondida, a página seguiria decodificando vídeo à toa.
  descansa() { if (this.visivel || this.linhas || !this.origem) return; this.origem = null; this.avisa('fechada'); this.vista.webContents.loadURL('about:blank').catch(() => {}); }
  cria() {
    if (this.vista) return;
    const s = session.fromPartition('persist:camera');
    s.setPermissionRequestHandler((_w, _p, responde) => responde(false));
    s.webRequest.onBeforeRequest({ urls: ['ws://*/*', 'wss://*/*'] }, (p, segue) => { this.emit('ws', p.url); segue({}); });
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
    w.on('did-fail-load', (_e, cod, _d, _u, principal) => { if (!principal || cod === -3 || !this.origem) return; this.falhou = true; this.para(); v.setVisible(false); this.avisa('erro'); });
  }
  abre(endereco) {
    this.origem = endereco;
    this.falhou = false;
    this.avisa('abrindo');
    this.vista.setVisible(false);
    this.vista.webContents.loadURL(endereco + '/autoframing').catch(() => {});
  }
  recarrega() { if (this.vista && this.origem) this.abre(this.origem); }

  async grava() {
    if (!this.vista || this.fase !== 'aberta' || this.linhas) return;
    const d = this.vista.webContents.debugger;
    const pedidos = new Map();
    this.linhas = [];
    this.ouve = async (_e, tipo, p) => {
      if (!this.linhas || this.linhas.length > 3000) return;
      const anota = (t) => { this.linhas.push(`${new Date().toISOString().slice(11, 23)} ${esconde(t).slice(0, 3000)}`); };
      if (tipo === 'Network.requestWillBeSent') {
        if (!['XHR', 'Fetch'].includes(p.type)) return;
        pedidos.set(p.requestId, p.request.url);
        anota(`PEDIDO ${p.request.method} ${p.request.url} | cabeçalhos: ${Object.keys(p.request.headers).join(', ')} | corpo: ${p.request.postData ?? ''}`);
      } else if (tipo === 'Network.loadingFinished' && pedidos.has(p.requestId)) {
        const url = pedidos.get(p.requestId); pedidos.delete(p.requestId);
        const r = await d.sendCommand('Network.getResponseBody', { requestId: p.requestId }).catch(() => null);
        if (r && !r.base64Encoded) anota(`RESPOSTA ${url} | ${r.body.slice(0, 2500)}`);
      } else if (tipo === 'Network.webSocketCreated') anota(`WEBSOCKET ${p.url}`);
      else if (tipo === 'Network.webSocketFrameSent') anota(`WS ENVIA (${p.response.opcode}) ${p.response.payloadData.slice(0, 1500)}`);
      else if (tipo === 'Network.webSocketFrameReceived' && p.response.opcode === 1) anota(`WS RECEBE ${p.response.payloadData.slice(0, 600)}`);
    };
    try {
      d.attach('1.3');
      d.on('message', this.ouve);
      await d.sendCommand('Network.enable');
      this.avisa('aberta');
    } catch { this.para(); this.avisa('aberta'); }
  }
  para() {
    const l = this.linhas;
    this.linhas = null;
    if (!l) return null;
    const d = this.vista.webContents.debugger;
    d.off('message', this.ouve);
    try { d.detach(); } catch { /* já solto */ }
    return l;
  }
}
module.exports = { Pagina };
