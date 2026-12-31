// Controle da câmera por VISCA pela rede (Vedo VDL99009, porta 52381).
// Tenta primeiro VISCA TCP (bytes puros) e depois VISCA over IP (UDP, com
// cabeçalho da Sony), e fica com o que responder.
const { EventEmitter } = require('node:events');
const dgram = require('node:dgram');
const net = require('node:net');

const ESPERA = 700;
const hx = (s) => Buffer.from(s.replace(/\s/g, ''), 'hex');
const lim = (v, a, b) => Math.min(b, Math.max(a, Math.round(Number(v) || 0)));
const PARADO = [1, 1, 3, 3];
const PERGUNTA_ZOOM = hx('81 09 04 47 FF');

class Canal extends EventEmitter {
  constructor() { super(); this.resto = Buffer.alloc(0); }
  recebe(d) {
    this.resto = Buffer.concat([this.resto, d]);
    let i;
    while ((i = this.resto.indexOf(0xff)) >= 0) {
      this.emit('resposta', this.resto.subarray(0, i + 1));
      this.resto = this.resto.subarray(i + 1);
    }
    if (this.resto.length > 256) this.resto = Buffer.alloc(0);
  }
}
class CanalTcp extends Canal {
  constructor(ip, porta) {
    super();
    this.s = net.connect({ host: ip, port: porta });
    this.s.setNoDelay(true);
    this.s.on('data', (d) => this.recebe(d));
    this.s.on('error', () => {});
    this.s.on('close', () => this.emit('caiu'));
  }
  pronto() {
    return new Promise((ok) => {
      const t = setTimeout(() => ok(false), 1500);
      this.s.once('connect', () => { clearTimeout(t); ok(true); });
      this.s.once('close', () => { clearTimeout(t); ok(false); });
    });
  }
  envia(b) { if (!this.s.destroyed) this.s.write(b); }
  fecha() { this.removeAllListeners(); this.s.destroy(); }
}
class CanalUdp extends Canal {
  constructor(ip, porta) {
    super();
    this.ip = ip; this.porta = porta; this.n = 0;
    this.s = dgram.createSocket('udp4');
    this.s.on('message', (d, de) => {
      if (de.address !== ip || d.length < 8 || d[0] !== 0x01) return;
      this.resto = Buffer.alloc(0);
      this.recebe(d.subarray(8));
    });
    this.s.on('error', () => this.emit('caiu'));
    this.manda(0x0200, hx('01')); // zera a contagem na câmera
    this.n = 0;
  }
  async pronto() { return true; }
  manda(tipo, b) {
    const c = Buffer.alloc(8);
    c.writeUInt16BE(tipo, 0); c.writeUInt16BE(b.length, 2); c.writeUInt32BE(this.n, 4);
    this.n = (this.n + 1) >>> 0;
    this.s.send(Buffer.concat([c, b]), this.porta, this.ip, () => {});
  }
  envia(b) { this.manda(b[1] === 0x09 ? 0x0110 : 0x0100, b); }
  fecha() { this.removeAllListeners(); this.s.close(); }
}

class Camera extends EventEmitter {
  constructor() {
    super();
    this.estado = { ev: 'camera', fase: 'desligada', foco: 'auto', brilho: 0, contraluz: false, ia: null };
    this.fila = Promise.resolve(); this.vez = 0; this.movendo = false; this.anda = PARADO; this.zoom = 0;
  }
  avisa(o) { Object.assign(this.estado, o); this.emit('estado', { ...this.estado }); }

  conecta(ip, porta) {
    this.desconecta();
    const vez = ++this.vez;
    if (net.isIPv4(ip)) this.tenta(ip, porta, vez);
    else this.avisa({ fase: 'desligada' });
  }
  desconecta() {
    this.vez++;
    clearTimeout(this.volta); clearInterval(this.pulso); clearTimeout(this.guarda);
    this.canal?.fecha(); this.canal = null; this.movendo = false; this.anda = PARADO; this.zoom = 0; this.fila = Promise.resolve();
  }
  async tenta(ip, porta, vez) {
    this.avisa({ fase: 'procurando' });
    for (const Tipo of [CanalTcp, CanalUdp]) {
      const c = new Tipo(ip, porta);
      if (await c.pronto() && vez === this.vez) {
        this.canal = c;
        if (await this.pergunta(PERGUNTA_ZOOM) && vez === this.vez) { this.entrou(c, ip, porta, vez); return; }
        if (vez === this.vez) this.canal = null;
      }
      c.fecha();
      if (vez !== this.vez) return;
    }
    this.avisa({ fase: 'semResposta' });
    this.volta = setTimeout(() => this.tenta(ip, porta, vez), 5000);
  }
  async entrou(c, ip, porta, vez) {
    const perdeu = () => {
      if (vez !== this.vez || this.canal !== c) return;
      clearInterval(this.pulso); clearTimeout(this.guarda);
      c.fecha(); this.canal = null; this.movendo = false; this.anda = PARADO; this.zoom = 0;
      this.avisa({ fase: 'semResposta' });
      this.volta = setTimeout(() => this.tenta(ip, porta, vez), 1500);
    };
    c.on('caiu', perdeu);
    c.on('resposta', (r) => {
      // 90 6x 41: a câmera entendeu, mas não aceita agora (ex.: exposição manual)
      if ((r[1] & 0xf0) === 0x60 && r.length === 4 && !this.perguntando) this.emit('recusou', r[2]);
    });
    await this.le();
    if (vez !== this.vez || this.canal !== c) return;
    this.avisa({ fase: 'ligada' });
    let falhas = 0;
    this.pulso = setInterval(async () => {
      if (this.movendo) return;
      falhas = (await this.pergunta(PERGUNTA_ZOOM)) ? 0 : falhas + 1;
      if (falhas >= 2) perdeu();
    }, 4000);
  }
  async le() {
    const foco = await this.pergunta(hx('81 09 04 38 FF'));
    const brilho = await this.pergunta(hx('81 09 04 4E FF'));
    const luz = await this.pergunta(hx('81 09 04 33 FF'));
    // O comando da IA muda de marca para marca: só mostra o botão se ela responder.
    const ia = await this.pergunta(hx('81 09 7E 11 54 FF'));
    this.avisa({
      foco: foco?.[2] === 3 ? 'manual' : 'auto',
      brilho: brilho?.length >= 7 ? lim((brilho[4] << 4) + brilho[5] - 7, -7, 7) : 0,
      contraluz: luz?.[2] === 2,
      ia: ia && ia.length === 4 && (ia[2] === 2 || ia[2] === 3) ? ia[2] === 2 : null,
    });
  }

  // Uma pergunta por vez: a resposta (90 50 ...) não diz a qual pertence.
  pergunta(b) {
    const p = this.fila.then(() => new Promise((ok) => {
      const c = this.canal;
      if (!c) return ok(null);
      const fim = (r) => { clearTimeout(t); c.off('resposta', ouve); this.perguntando = false; ok(r); };
      const ouve = (r) => {
        if (r[1] === 0x50 && r.length > 3) fim(Buffer.from(r));
        else if ((r[1] & 0xf0) === 0x60) fim(null);
      };
      const t = setTimeout(() => fim(null), ESPERA);
      this.perguntando = true;
      c.on('resposta', ouve);
      c.envia(b);
    }));
    this.fila = p.catch(() => null);
    return p;
  }
  manda(...bytes) { this.canal?.envia(Buffer.from([0x81, ...bytes, 0xff])); }

  // ---------- movimento ----------
  // A tela repete o pedido enquanto o botão está apertado. Se ela parar de
  // repetir (travou, perdeu o foco), a câmera para sozinha.
  // x, y e z vão de -1 a 1: perto do centro anda devagar, longe anda mais
  // rápido. "vel" (1 a 5) é o teto da velocidade.
  move(x, y, z, vel) {
    const teto = lim(vel, 1, 5) - 1;
    const eixo = (v) => { const n = Math.min(1, Math.abs(Number(v) || 0)); return n < 0.1 ? 0 : Math.sign(v) * ((n - 0.1) / 0.9) ** 1.7 || Math.sign(v) * 1e-6; };
    x = eixo(x); y = eixo(y); z = eixo(z);
    clearTimeout(this.guarda);
    if (!x && !y && !z) return this.para();
    const passo = (v, max) => 1 + Math.round(Math.abs(v) * (max - 1));
    const anda = x || y ? [passo(x, [3, 5, 8, 11, 15][teto]), passo(y, [3, 4, 7, 9, 13][teto]), x < 0 ? 1 : x > 0 ? 2 : 3, y < 0 ? 1 : y > 0 ? 2 : 3] : PARADO;
    const zoom = z ? (z > 0 ? 0x20 : 0x30) + Math.round(Math.abs(z) * [1, 2, 3, 5, 7][teto]) : 0;
    // Só manda o que mudou; trocar de direção não precisa parar antes.
    if (anda.join() !== this.anda.join()) this.manda(0x01, 0x06, 0x01, ...(this.anda = anda));
    if (zoom !== this.zoom) this.manda(0x01, 0x04, 0x07, this.zoom = zoom);
    this.movendo = true;
    this.guarda = setTimeout(() => this.para(), 700);
  }
  para() {
    clearTimeout(this.guarda);
    if (!this.movendo) return;
    this.movendo = false;
    this.anda = PARADO; this.zoom = 0;
    this.manda(0x01, 0x06, 0x01, ...PARADO);
    this.manda(0x01, 0x04, 0x07, 0);
  }
  foca(d) {
    clearTimeout(this.focando);
    if (this.estado.foco !== 'manual') { this.manda(0x01, 0x04, 0x38, 3); this.avisa({ foco: 'manual' }); }
    if (d) { this.manda(0x01, 0x04, 0x08, d > 0 ? 0x22 : 0x32); this.focando = setTimeout(() => this.manda(0x01, 0x04, 0x08, 0), 700); }
    else this.manda(0x01, 0x04, 0x08, 0);
  }
  focoAuto() { this.manda(0x01, 0x04, 0x38, 2); this.avisa({ foco: 'auto' }); }
  brilho(n) {
    const v = lim(n, -7, 7);
    this.manda(0x01, 0x04, 0x3e, v ? 2 : 3);
    this.manda(0x01, 0x04, 0x4e, 0, 0, (v + 7) >> 4, (v + 7) & 15);
    this.avisa({ brilho: v });
  }
  contraluz(on) { this.manda(0x01, 0x04, 0x33, on ? 2 : 3); this.avisa({ contraluz: !!on }); }
  centro() { this.para(); this.manda(0x01, 0x06, 0x04); }
  vai(n) { this.para(); this.manda(0x01, 0x04, 0x3f, 2, lim(n, 0, 254)); }
  guardaPosicao(n) { this.manda(0x01, 0x04, 0x3f, 1, lim(n, 0, 254)); }
  ia(on) { if (this.estado.ia === null) return; this.manda(0x0a, 0x11, 0x54, on ? 2 : 3); this.avisa({ ia: !!on }); }
}

module.exports = { Camera };
