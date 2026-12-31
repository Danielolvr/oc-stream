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

// Página parecida com a da câmera: um botão que manda um comando com senha junto.
function criaPagina(porta) {
  // Mesmo formato que a VDL99009 usa.
  const cfg = { enable: false, gesture: false, mode: 1, single_person: { composition_size: 1, pan_lock: false, tilt_lock: false, zoom_lock: true }, multi_person: { z_size: 0.5 } };
  let alvo = 1;
  const quadro = (t) => { const b = Buffer.from(t); return Buffer.concat([b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]), b]); };
  const s = require('node:http').createServer((q, r) => {
    if (q.url.startsWith('/api/') && !q.url.startsWith('/api/ai')) {
      let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
        r.setHeader('Content-Type', 'application/json');
        if (q.method === 'POST' && q.url.endsWith('config')) Object.assign(cfg, JSON.parse(b));
        if (q.method === 'POST' && q.url.endsWith('target')) alvo = JSON.parse(b).x > 960 ? 2 : 1;
        r.end(q.method === 'POST' ? '' : JSON.stringify(q.url.endsWith('config') ? cfg : { power: true, autoframing: cfg.enable }));
      });
      return;
    }
    if (q.method === 'POST') { q.resume(); r.setHeader('Content-Type', 'application/json'); r.end('{"ok":1,"token":"SEGREDO3"}'); return; }
    r.setHeader('Content-Type', 'text/html');
    r.end(`<body style="background:#223;color:#fff;font:20px sans-serif"><meta charset=utf-8><h1>Página de teste da câmera</h1><script>new WebSocket('ws://'+location.host+'/ws/video');setTimeout(()=>new WebSocket('ws://'+location.host+'/ws/rostos'),200)</script><button id="ia" onclick="fetch('/api/ai?token=SEGREDO1',{method:'POST',body:JSON.stringify({cmd:'autoframing',enable:1,password:'SEGREDO2'})})">IA</button>`);
  });
  s.on('upgrade', (q, k) => {
    const h = require('node:crypto').createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    k.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${h}\r\n\r\n`);
    const t = setInterval(() => k.write(q.url.includes('video') ? Buffer.from([0x82, 2, 1, 2]) : quadro(JSON.stringify(cfg.enable ? [{ id: 1, tracked: alvo === 1, geo: [600, 300, 160, 200] }, { id: 2, tracked: alvo === 2, geo: [1080, 235, 130, 170] }] : []))), 60);
    k.on('data', () => {}); k.on('error', () => {}); k.on('close', () => clearInterval(t));
  });
  s.cfg = cfg;
  return s.listen(porta, '127.0.0.1');
}
module.exports = { criaCamera, criaPagina };
if (require.main === module && process.argv[3]) criaPagina(Number(process.argv[3]));
if (require.main === module) criaCamera().abre(Number(process.argv[2]) || 52381).then(() => console.log('câmera de teste ligada'));
