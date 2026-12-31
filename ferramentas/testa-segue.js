const assert = require('node:assert/strict');
const test = require('node:test');
const { Segue } = require('../app/segue.js');

// Simula a pessoa andando no palco e a câmera girando (60 ms por quadro).
function simula(pessoa, nivel, seg) {
  const s = new Segue(); let cam = 0, andou = 0, trocas = 0, ant = 0; const xs = [];
  for (let t = 0; t < seg * 1000; t += 60) {
    const cx = 0.5 + pessoa(t / 1000) - cam, f = s.passo(cx < 0 || cx > 1 ? null : cx, t + 1000, nivel);
    if (f) andou++;
    if (Math.sign(f) !== ant) { trocas++; ant = Math.sign(f); }
    cam += f * 0.35 * 0.06; xs.push(cx);
  }
  return { parte: andou / xs.length, trocas, fim: xs.at(-1), fora: xs.filter((x) => x < 0 || x > 1).length };
}
test('gestos e passos curtos não mexem a câmera', () => {
  const r = simula((t) => 0.2 * Math.sin(t * 1.3), 'calma', 60);
  assert.equal(r.parte, 0);
});
test('sair e voltar logo não mexe', () => {
  assert.equal(simula((t) => (t > 3 && t < 4.5 ? 0.32 : 0), 'calma', 10).parte, 0);
});
test('se a pessoa mudar de lugar, vai e centraliza sem balançar', () => {
  for (const n of ['calma', 'normal', 'rapida']) {
    const r = simula((t) => (t > 1 ? 0.35 : 0), n, 12);
    assert.ok(Math.abs(r.fim - 0.5) < 0.08, `${n} terminou em ${r.fim}`);
    assert.ok(r.trocas <= 2, `${n} trocou ${r.trocas}`);
  }
});
test('quem atravessa o palco não some da imagem', () => {
  for (const n of ['calma', 'normal', 'rapida']) assert.equal(simula((t) => Math.min(1.2, Math.max(0, t - 1) * 0.14), n, 20).fora, 0, n);
});
test('para se perder a pessoa', () => {
  const s = new Segue();
  let t = 0; for (; t < 3000; t += 60) s.passo(0.95, t, 'rapida');
  assert.ok(s.passo(null, t, 'rapida') > 0);
  assert.equal(s.passo(null, t + 900, 'rapida'), 0);
});
