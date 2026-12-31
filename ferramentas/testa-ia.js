const assert = require('node:assert/strict');
const test = require('node:test');
const { Ia } = require('../app/ia.js');
const { criaPagina } = require('./camera-falsa.js');
const ate = async (f) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('demorou: ' + f); };

test('liga, trava, acha os rostos e troca de pessoa', async () => {
  const s = criaPagina(53210), ia = new Ia(() => ({ fetch, cookies: { get: async () => [] } }));
  ia.conecta('http://127.0.0.1:53210', '');
  await ate(() => ia.estado.fase === 'ligada');
  ia.achouWs('ws://127.0.0.1:53210/ws/rostos'); ia.achouWs('ws://127.0.0.1:53210/ws/video'); ia.achouWs('ws://10.0.0.1/outro');
  assert.equal(ia.candidatos.size, 2);
  assert.ok(await ia.configura({ ligada: true, travas: { pan: true, tilt: true, zoom: true } }));
  assert.deepEqual([s.cfg.enable, s.cfg.mode, s.cfg.single_person.pan_lock, s.cfg.single_person.composition_size, s.cfg.multi_person.z_size], [true, 0, true, 1, 0.5]);
  await ate(() => ia.rostos.length === 2);
  assert.equal(ia.rostos.find((r) => r.alvo).id, 1);
  await ia.escolhe(0.6, 0.3);
  await ate(() => ia.rostos.find((r) => r.alvo)?.id === 2);
  ia.desconecta(); s.closeAllConnections(); s.close();
});
