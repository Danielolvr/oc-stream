// Câmera VISCA de mentira para os testes: responde em TCP e UDP e anota os comandos.
const dgram = require('node:dgram');
const net = require('node:net');

function criaCamera({ tcp = true, udp = true, ia = true } = {}) {
  const e = { recebidos: [], zoom: 0, foco: 2, brilho: 7, luz: 3, ia: 3 };
  const responde = (m) => {
    const h = m.toString('hex');
    if (m[1] === 0x09) {
      const r = { '81090447ff': '905000000000ff', '81090438ff': `90500${e.foco}ff`, '8109044eff': `905000000${(e.brilho >> 4).toString(16)}0${(e.brilho & 15).toString(16)}ff`, '81090433ff': `90500${e.luz}ff`, '81097e1154ff': ia ? `90500${e.ia}ff` : '906002ff' }[h];
      return [Buffer.from(r || '906002ff', 'hex')];
    }
    e.recebidos.push(h);
    if (h.startsWith('81010438')) e.foco = m[4];
    if (h.startsWith('8101044e')) e.brilho = (m[6] << 4) + m[7];
    if (h.startsWith('81010433')) e.luz = m[4];
    if (h.startsWith('810a1154')) e.ia = m[4];
    return [Buffer.from('9041ff', 'hex'), Buffer.from('9051ff', 'hex')];
  };
  const socks = new Set();
  const t = net.createServer((s) => {
    socks.add(s); s.on('close', () => socks.delete(s)); s.on('error', () => {});
    let b = Buffer.alloc(0);
    s.on('data', (d) => { b = Buffer.concat([b, d]); let i; while ((i = b.indexOf(255)) >= 0) { for (const r of responde(b.subarray(0, i + 1))) s.write(r); b = b.subarray(i + 1); } });
  });
  const u = dgram.createSocket('udp4');
  u.on('message', (d, de) => { if (d.readUInt16BE(0) === 0x0200) return; for (const r of responde(d.subarray(8))) { const c = Buffer.from(d.subarray(0, 8)); c.writeUInt16BE(0x0111, 0); c.writeUInt16BE(r.length, 2); u.send(Buffer.concat([c, r]), de.port, de.address); } });
  return {
    e,
    abre: (porta) => Promise.all([tcp && new Promise((ok) => t.listen(porta, '127.0.0.1', ok)), udp && new Promise((ok) => u.bind(porta, '127.0.0.1', ok))]),
    derruba: () => { for (const s of socks) s.destroy(); },
    fecha: () => { for (const s of socks) s.destroy(); if (tcp) t.close(); if (udp) u.close(); },
  };
}
module.exports = { criaCamera };
// Página parecida com a da câmera: um botão que manda um comando com senha junto.
function criaPagina(porta) {
  return require('node:http').createServer((q, r) => {
    if (q.method === 'POST') { q.resume(); r.setHeader('Content-Type', 'application/json'); r.end('{"ok":1,"token":"SEGREDO3"}'); return; }
    r.setHeader('Content-Type', 'text/html');
    r.end(`<body style="background:#223;color:#fff;font:20px sans-serif"><h1>Página de teste da câmera</h1><button id="ia" onclick="fetch('/api/ai?token=SEGREDO1',{method:'POST',body:JSON.stringify({cmd:'autoframing',enable:1,password:'SEGREDO2'})})">IA</button>`);
  }).listen(porta, '127.0.0.1');
}
if (require.main === module && process.argv[3]) criaPagina(Number(process.argv[3]));
if (require.main === module) criaCamera().abre(Number(process.argv[2]) || 52381).then(() => console.log('câmera de teste ligada'));
