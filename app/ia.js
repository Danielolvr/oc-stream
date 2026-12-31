// IA da câmera Vedo, pela mesma porta que a página dela usa:
//   GET/POST /api/autoframing-config          liga, desliga e trava eixos
//   POST     /api/autoframing-select-target   escolhe a pessoa {x, y} em 1920x1080
//   WebSocket                                  posição de cada rosto [x, y, l, a]
const { EventEmitter } = require('node:events');
const L = 1920, A = 1080;

class Ia extends EventEmitter {
  constructor(sessao) {
    super();
    this.sessao = sessao; this.candidatos = new Set(); this.vez = 0; this.rostos = []; this.quando = 0;
    this.estado = { ev: 'ia', fase: 'desligada', ligada: false, travas: null, canal: false };
  }
  avisa(o) { Object.assign(this.estado, o); this.emit('estado', { ...this.estado }); }

  conecta(base, ws) {
    this.desconecta();
    this.base = base;
    if (ws) this.candidatos.add(ws);
    if (base) this.olha(this.vez);
  }
  desconecta() {
    this.vez++;
    clearTimeout(this.volta);
    this.fechaWs();
    this.candidatos.clear(); this.rostos = [];
    this.avisa({ fase: 'desligada', canal: false });
  }
  fechaWs() { const w = this.ws; this.ws = null; try { w?.close(); } catch { /* já fechado */ } }
  async pede(caminho, corpo) {
    const r = await this.sessao().fetch(this.base + caminho, {
      method: corpo ? 'POST' : 'GET', credentials: 'include', redirect: 'manual', signal: AbortSignal.timeout(3000),
      ...(corpo && { body: JSON.stringify(corpo), headers: { 'Content-Type': 'application/json' } }),
    });
    if (r.status === 401 || r.status === 403 || (r.status >= 300 && r.status < 400)) throw Object.assign(new Error('entrar'), { entrar: true });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  }
  async olha(vez) {
    let fase = 'ligada', s = null, c = null;
    try {
      s = await this.pede('/api/sys-status');
      if (this.estado.fase !== 'ligada' || !this.estado.travas) c = await this.pede('/api/autoframing-config');
    } catch (e) { fase = e.entrar || e instanceof SyntaxError ? 'entrar' : 'semResposta'; }
    if (vez !== this.vez) return;
    const o = { fase };
    if (s) o.ligada = s.autoframing === true;
    if (c) o.travas = this.travas(c);
    if (fase !== 'ligada') { o.travas = null; this.fechaWs(); }
    if (Object.keys(o).some((k) => JSON.stringify(o[k]) !== JSON.stringify(this.estado[k]))) this.avisa(o);
    if (fase === 'ligada' && !this.ws) this.abreWs(vez);
    this.volta = setTimeout(() => this.olha(vez), 2500);
  }
  travas(c) { const p = c.single_person || {}; return { pan: !!p.pan_lock, tilt: !!p.tilt_lock, zoom: !!p.zoom_lock }; }

  achouWs(url) {
    let u; try { u = new URL(url); } catch { return; }
    if (!this.base || u.host !== new URL(this.base).host) return;
    this.candidatos.add(url);
    if (this.estado.fase === 'ligada' && !this.ws) this.abreWs(this.vez);
  }
  // A página abre mais de um canal; fica com o que fala de rostos.
  async abreWs(vez) {
    const url = [...this.candidatos].at(-1);
    if (!url || this.abrindo) return;
    this.abrindo = true;
    const ck = await this.sessao().cookies.get({ url: this.base }).catch(() => []);
    this.abrindo = false;
    if (vez !== this.vez || this.ws) return;
    const w = this.ws = new WebSocket(url, { headers: { ...(ck.length && { Cookie: ck.map((c) => `${c.name}=${c.value}`).join('; ') }), Origin: this.base } });
    w.binaryType = 'arraybuffer';
    const descarta = () => { this.candidatos.delete(url); if (this.ws === w) { this.fechaWs(); this.abreWs(vez); } };
    w.onmessage = (m) => {
      if (this.ws !== w) return;
      if (typeof m.data !== 'string') return descarta(); // canal de vídeo
      let l; try { l = JSON.parse(m.data); } catch { return descarta(); }
      if (!Array.isArray(l)) return;
      this.rostos = l.filter((r) => Array.isArray(r.geo) && r.geo.length === 4 && r.geo.every(Number.isFinite))
        .map((r) => ({ id: r.id, alvo: r.tracked === true, x: r.geo[0] / L, y: r.geo[1] / A, l: r.geo[2] / L, a: r.geo[3] / A }));
      this.quando = Date.now();
      if (this.bom !== url) { this.bom = url; this.emit('canal', url); }
      if (!this.estado.canal) this.avisa({ canal: true });
      this.emit('rostos', this.rostos);
    };
    w.onclose = w.onerror = () => { if (this.ws === w) { this.ws = null; this.rostos = []; this.emit('rostos', []); this.avisa({ canal: false }); } };
  }

  // Lê a configuração inteira, muda só o que interessa e devolve o resto igual.
  configura({ ligada, travas }) {
    this.fila = (this.fila || Promise.resolve()).then(async () => {
      const c = await this.pede('/api/autoframing-config');
      if (!c || typeof c.enable !== 'boolean' || !c.single_person) throw new Error('formato novo');
      if (ligada !== undefined) c.enable = ligada;
      if (ligada) c.mode = 0; // uma pessoa só
      if (travas) Object.assign(c.single_person, { pan_lock: travas.pan, tilt_lock: travas.tilt, zoom_lock: travas.zoom });
      await this.pede('/api/autoframing-config', c);
      this.avisa({ ligada: c.enable, travas: this.travas(c) });
      return true;
    }).catch((e) => { this.emit('falhou', e.message); return false; });
    return this.fila;
  }
  escolhe(x, y) {
    return this.pede('/api/autoframing-select-target', { x: Math.round(x * L), y: Math.round(y * A) }).catch((e) => this.emit('falhou', e.message));
  }
}
module.exports = { Ia };
