const assert = require('node:assert/strict');
const test = require('node:test');
const { Camera } = require('../app/camera.js');
const { criaCamera } = require('./camera-falsa.js');

const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const ate = async (f, ms = 6000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('demorou: ' + f); await dorme(20); } };
let porta = 53100;

async function monta(op) {
  const falsa = criaCamera(op), p = porta++, cam = new Camera();
  await falsa.abre(p);
  cam.conecta('127.0.0.1', p);
  await ate(() => cam.estado.fase === 'ligada');
  return { falsa, cam, p, fim: () => { cam.desconecta(); falsa.fecha(); } };
}

for (const [nome, op] of [['TCP', { udp: false }], ['UDP', { tcp: false }]]) {
  test(`comandos por ${nome}`, async () => {
    const { falsa, cam, fim } = await monta(op);
    const r = falsa.e.recebidos;
    cam.move(-1, 0, 0, 3); await dorme(60);
    assert.deepEqual(r, ['8101060108010103ff']);
    cam.move(-1, 0, 0, 3); cam.move(-0.3, 0, 0, 3); cam.move(0.05, 0, 0, 3); await dorme(60);
    assert.deepEqual(r.slice(1), ['8101060102010103ff', '8101060101010303ff', '8101040700ff']);
    r.length = 0;
    cam.move(0, 0, 1, 3); await dorme(50); cam.move(0, 0, -0.2, 3); await dorme(50); cam.para(); await dorme(50);
    assert.deepEqual(r, ['8101040723ff', '8101040730ff', '8101060101010303ff', '8101040700ff']);
    r.length = 0;
    cam.brilho(3); cam.contraluz(true); cam.vai(2); cam.guardaPosicao(4); cam.centro(); cam.foca(1); await dorme(80);
    assert.deepEqual(r, ['8101043e02ff', '8101044e0000000aff', '8101043302ff', '8101043f0202ff', '8101043f0104ff', '81010604ff', '8101043803ff', '8101040822ff']);
    assert.equal(cam.estado.ia, false);
    cam.ia(true); await dorme(50);
    assert.equal(falsa.e.ia, 2);
    fim();
  });
}
test('para sozinha se a tela parar de pedir', async () => {
  const { falsa, cam, fim } = await monta();
  cam.move(1, -1, 0, 2); await dorme(1000);
  assert.deepEqual(falsa.e.recebidos, ['8101060105040201ff', '8101060101010303ff', '8101040700ff']);
  fim();
});
test('lê o que já está ajustado e esconde a IA sem resposta', async () => {
  const falsa = criaCamera({ ia: false }), cam = new Camera();
  Object.assign(falsa.e, { foco: 3, brilho: 9, luz: 2 });
  await falsa.abre(porta); cam.conecta('127.0.0.1', porta++);
  await ate(() => cam.estado.fase === 'ligada');
  assert.deepEqual([cam.estado.foco, cam.estado.brilho, cam.estado.contraluz, cam.estado.ia], ['manual', 2, true, null]);
  cam.desconecta(); falsa.fecha();
});
test('volta depois que a câmera cai', async () => {
  const { falsa, cam, fim } = await monta({ udp: false });
  falsa.derruba(); await ate(() => cam.estado.fase === 'semResposta');
  await ate(() => cam.estado.fase === 'ligada');
  fim();
});
test('quanto mais longe do centro, mais rápido, sem passar do teto', async () => {
  const { falsa, cam, fim } = await monta();
  for (const x of [0.12, 0.4, 0.6, 0.8, 1, 5]) { cam.move(x, 0, 0, 3); await dorme(20); }
  const v = falsa.e.recebidos.map((h) => parseInt(h.slice(8, 10), 16));
  assert.deepEqual(v, [...v].sort((a, b) => a - b));
  assert.deepEqual([v[0], v.at(-1)], [1, 8]);
  fim();
});
