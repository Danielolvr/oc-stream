// Decide quando e com que força girar a câmera para seguir a pessoa.
// A pessoa anda livre dentro de uma moldura; a câmera só sai do lugar se ela
// ficar fora por um tempo, e então vai até centralizar.
const NIVEIS = {
  calma: { livre: 0.26, espera: 2000, max: 0.55 },
  normal: { livre: 0.18, espera: 1000, max: 0.7 },
  rapida: { livre: 0.1, espera: 300, max: 1 },
};
const BORDA = 0.4; // quase saindo da imagem: não espera
const CHEGOU = 0.04;
const SUMIU = 800;

class Segue {
  constructor() { this.zera(); }
  zera() { this.indo = 0; this.desde = 0; this.forca = 0; this.visto = 0; this.x = null; this.t = 0; }
  // cx: centro da pessoa, de 0 a 1. Devolve o giro, de -1 a 1.
  passo(cx, agora, nivel) {
    const n = NIVEIS[nivel] || NIVEIS.calma;
    if (cx === null) {
      if (agora - this.visto > SUMIU) { this.indo = 0; this.desde = 0; this.forca = 0; this.x = null; }
      return this.forca;
    }
    const dt = Math.min(200, Math.max(1, agora - this.t)); this.t = agora; this.visto = agora;
    // Tira o tremor do detector.
    this.x = this.x === null ? cx : this.x + (cx - this.x) * (1 - Math.exp(-dt / 120));
    const d = this.x - 0.5, m = Math.abs(d);
    if (!this.indo) {
      if (m <= n.livre) this.desde = 0;
      else {
        this.desde ||= agora;
        if (agora - this.desde >= n.espera || m >= BORDA) this.indo = Math.sign(d);
      }
    } else if (m < CHEGOU || Math.sign(d) !== this.indo) { this.indo = 0; this.desde = 0; }
    const quer = this.indo ? this.indo * Math.min(n.max, 0.2 + m * 1.6) : 0;
    // Arranca aos poucos; para mais rápido.
    const taxa = dt / (quer ? 500 : 180);
    this.forca += Math.max(-taxa, Math.min(taxa, quer - this.forca));
    if (!quer && Math.abs(this.forca) < 0.12) this.forca = 0;
    return this.forca;
  }
}
module.exports = { Segue, NIVEIS };
