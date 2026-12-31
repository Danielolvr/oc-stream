// OC Stream: janela do programa. Abre o motor, repassa as imagens e guarda as escolhas.
const { app, BrowserWindow, ipcMain, Menu, session, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const readline = require('node:readline');
const { Camera } = require('./camera.js');
const { Pagina } = require('./pagina.js');
const { Ia } = require('./ia.js');
const { Segue } = require('./segue.js');

const PADRAO = { camera: '', som: '', volume: 1, mudo: false, recorte: 0.5, camIp: '192.168.1.118', camPorta: 52381, posicoes: ['Púlpito', 'Palco todo', 'Louvor', 'Close', 'Posição 5', 'Posição 6'], camWs: '', nivel: 'calma', verticalSegue: true };
const DO_MOTOR = ['camera', 'som', 'volume', 'mudo', 'recorte'];
const TESTE = process.env.OC_TESTE; // pasta onde o teste automático grava o resultado
if (TESTE) app.setPath('userData', path.join(TESTE, 'dados'));

const recursos = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
const motorExe = app.isPackaged ? path.join(recursos, 'motor/bin/64bit/motor.exe') : path.join(recursos, 'motor/pronto/bin/64bit/motor.exe');
const imagemTeste = app.isPackaged ? path.join(recursos, 'teste.png') : path.join(recursos, 'assets/teste.png');

let janela, motor, servidor, config, saindo = false, quedas = 0, estadoMotor = { ev: 'ligando' }, aparelhos = null;

const arqConfig = () => path.join(app.getPath('userData'), 'config.json');
function leConfig() {
  try { return { ...PADRAO, ...JSON.parse(fs.readFileSync(arqConfig(), 'utf8')) }; } catch { return { ...PADRAO }; }
}
let salvar;
function gravaConfig() {
  clearTimeout(salvar);
  salvar = setTimeout(gravaJa, 300);
}
function gravaJa() {
  clearTimeout(salvar);
  const tmp = arqConfig() + '.tmp'; // troca inteira: queda de luz não corrompe
  try { fs.writeFileSync(tmp, JSON.stringify(config)); fs.renameSync(tmp, arqConfig()); } catch (e) { console.error(e); }
}

const avisa = (m) => { if (janela && !janela.isDestroyed()) janela.webContents.send('aviso', m); };
const manda = (c) => { if (motor?.stdin.writable) motor.stdin.write(JSON.stringify(c) + '\n'); };

// ---------- imagens ----------
const ocupado = [0, 0], guardado = [null, null];
function entregaQuadro(q) {
  if (!janela || janela.isDestroyed()) return;
  // Uma imagem por vez em cada tela. Se a interface atrasar, só a mais nova espera.
  if (ocupado[q.tela] && Date.now() - ocupado[q.tela] < 1000) { guardado[q.tela] = q; return; }
  ocupado[q.tela] = Date.now();
  janela.webContents.send('quadro', q);
}
function recebeQuadros(sock) {
  let partes = [], total = 0;
  sock.on('data', (d) => {
    partes.push(d); total += d.length;
    while (total >= 20) {
      if (partes[0].length < 20) partes = [Buffer.concat(partes)];
      const c = partes[0];
      if (c.readUInt32LE(0) !== 0x3143434f) { sock.destroy(); return; }
      const n = c.readUInt32LE(16);
      if (total < 20 + n) return;
      const b = partes.length > 1 ? Buffer.concat(partes) : c;
      const px = new Uint8Array(n);
      px.set(b.subarray(20, 20 + n));
      entregaQuadro({ tela: b.readUInt32LE(4), l: b.readUInt32LE(8), a: b.readUInt32LE(12), px });
      const resto = b.subarray(20 + n);
      partes = resto.length ? [resto] : []; total = resto.length;
    }
  });
  sock.on('error', () => {});
}

// ---------- motor ----------
function ligaMotor() {
  estadoMotor = { ev: 'ligando' };
  avisa(estadoMotor);
  const cano = `\\\\.\\pipe\\oc-stream-${process.pid}-${Date.now()}`;
  servidor?.close();
  servidor = net.createServer(recebeQuadros).listen(cano, () => {
    const dados = app.getPath('userData');
    motor = spawn(motorExe, [cano, path.join(dados, 'motor'), path.join(dados, 'motor.log'), imagemTeste], { cwd: path.dirname(motorExe), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const inicio = Date.now(), este = motor;
    let falha = '';
    motor.stdin.on('error', () => {});
    motor.stderr.on('data', (d) => console.error(String(d)));
    motor.on('error', (e) => { falha = e.message; caiu(este, inicio, falha); });
    readline.createInterface({ input: motor.stdout }).on('line', (l) => {
      let m; try { m = JSON.parse(l); } catch { return; }
      if (m.ev === 'pronto') {
        estadoMotor = m;
        for (const [cmd, v] of [['volume', { v: config.volume }], ['mudo', { v: config.mudo }], ['recorte', { x: config.recorte }], ['camera', { id: config.camera }], ['som', { id: config.som }]]) manda({ cmd, ...v });
      }
      if (m.ev === 'aparelhos') aparelhos = m;
      if (m.ev === 'erro') falha = m.msg;
      avisa(m);
      if (TESTE) teste.aviso(m);
    });
    motor.on('exit', () => caiu(este, inicio, falha));
  });
}
function caiu(este, inicio, falha) {
  if (motor !== este) return;
  motor = null;
  if (saindo) return;
  if (Date.now() - inicio > 60000) quedas = 0;
  if (++quedas <= 3) { setTimeout(ligaMotor, 1000); return; }
  estadoMotor = { ev: 'parado', msg: falha || 'O motor fechou sozinho.' };
  avisa(estadoMotor);
}
function desligaMotor() {
  return new Promise((fim) => {
    const m = motor;
    if (!m) return fim();
    const t = setTimeout(() => m.kill(), 5000);
    m.once('exit', () => { clearTimeout(t); fim(); });
    manda({ cmd: 'sair' });
  });
}

// ---------- câmera ----------
const ptz = new Camera();
ptz.on('estado', (e) => avisa(e));
ptz.on('recusou', () => avisa({ ev: 'cameraRecusou' }));
ipcMain.on('ptz', (_e, acao, ...a) => {
  if (ptz.estado.fase !== 'ligada') return;
  // Quem está no comando é a pessoa: o acompanhamento espera ela terminar.
  if (['move', 'centro', 'vai'].includes(acao)) { pausa = Date.now() + (acao === 'move' ? 3000 : 6000); segue.zera(); }
  const n = Number(a[0]);
  if (acao === 'move') ptz.move(Number(a[0]) || 0, Number(a[1]) || 0, Number(a[2]) || 0, Number(a[3]) || 3);
  else if (acao === 'foca') ptz.foca(n || 0);
  else if (acao === 'focoAuto') ptz.focoAuto();
  else if (acao === 'brilho') ptz.brilho(n);
  else if (acao === 'contraluz') ptz.contraluz(a[0] === true);
  else if (acao === 'centro') ptz.centro();
  else if (acao === 'vai' && n >= 1 && n <= 6) ptz.vai(n);
  else if (acao === 'guarda' && n >= 1 && n <= 6) ptz.guardaPosicao(n);
  else if (acao === 'ia') ptz.ia(a[0] === true);
});

// ---------- acompanhamento ----------
const ia = new Ia(() => session.fromPartition('persist:camera'));
const segue = new Segue();
let modo = 'manual', pausa = 0, vert = null;
const modoAgora = (e) => (!e.ligada ? 'manual' : modo === 'oc' ? 'oc' : e.travas?.pan ? 'manual' : 'camera');
const avisaIa = () => avisa({ ...ia.estado, modo: modoAgora(ia.estado) });
ia.on('estado', (e) => {
  if (!e.ligada && e.fase === 'ligada' && modo === 'oc' && !trocando) { modo = 'manual'; solta(); }
  avisaIa();
  if (e.fase === 'ligada' && !e.canal && !ia.candidatos.size) pagina?.espia(enderecoPagina());
});
ia.on('canal', (u) => { config.camWs = u.split('?')[0]; gravaConfig(); pagina?.descansa(); });
ia.on('falhou', () => avisa({ ev: 'erro', msg: 'A câmera não aceitou o pedido da IA. Entre de novo na aba IA da câmera e tente outra vez.' }));
ia.on('rostos', (r) => { avisa({ ev: 'rostos', rostos: r }); });
function solta() { segue.zera(); ptz.para(); vert = null; manda({ cmd: 'recorte', x: config.recorte }); }
let trocando = false;
async function trocaModo(m) {
  if (trocando || !['manual', 'oc', 'camera'].includes(m) || ia.estado.fase !== 'ligada') return;
  trocando = true;
  // No modo OC Stream a câmera só acha os rostos; quem gira é o programa.
  const ok = await ia.configura(m === 'manual' ? { ligada: false } : { ligada: true, travas: { pan: m === 'oc', tilt: true, zoom: true } });
  trocando = false;
  if (!ok) return avisaIa();
  modo = m; pausa = 0; solta(); avisaIa();
}
setInterval(() => {
  const ativo = modoAgora(ia.estado) !== 'manual' && ia.estado.fase === 'ligada';
  if (!ativo) return;
  const agora = Date.now(), alvo = agora - ia.quando < 1000 ? ia.rostos.find((r) => r.alvo) : null;
  const cx = alvo ? alvo.x + alvo.l / 2 : null;
  if (modo === 'oc' && agora > pausa) {
    const f = segue.passo(cx, agora, config.nivel);
    if (f) ptz.move(f, 0, 0, 3); else if (ptz.movendo) ptz.para();
  }
  if (config.verticalSegue && cx !== null) {
    // O recorte do Instagram desliza com a pessoa, com folga e sem tranco.
    const quer = Math.min(1, Math.max(0, (cx - 0.1582) / 0.6836));
    vert ??= { x: config.recorte, vai: false };
    const d = quer - vert.x;
    if (Math.abs(d) > 0.07) vert.vai = true; else if (Math.abs(d) < 0.01) vert.vai = false;
    if (vert.vai) { vert.x += d * 0.09; manda({ cmd: 'recorte', x: vert.x }); }
  }
}, 40);
ipcMain.on('ia', (_e, acao, a, b) => {
  if (acao === 'modo') trocaModo(a);
  else if (acao === 'escolhe' && a >= 0 && a <= 1 && b >= 0 && b <= 1) { segue.zera(); ia.escolhe(a, b); }
});

// ---------- página da câmera ----------
let pagina;
const enderecoPagina = () => `http://${config.camIp}${TESTE && process.env.OC_TESTE_PAGINA ? ':' + process.env.OC_TESTE_PAGINA : ''}`;
ipcMain.on('pagina', (_e, acao, area) => {
  if (!pagina || !net.isIPv4(config.camIp)) return;
  if (acao === 'area') {
    const n = area && ['x', 'y', 'width', 'height'].map((k) => Math.round(Number(area[k])));
    pagina.mostra(n && n.every((v) => v >= 0 && v < 10000) ? { x: n[0], y: n[1], width: n[2], height: n[3] } : null, enderecoPagina());
  } else if (acao === 'recarrega') pagina.recarrega();
  else if (acao === 'grava') pagina.grava();
  else if (acao === 'para') salvaComandos();
});
function salvaComandos() {
  const l = pagina.para();
  pagina.avisa(pagina.fase);
  if (!l) return;
  const arq = path.join(TESTE || app.getPath('downloads'), 'comandos-da-camera.txt');
  try {
    fs.writeFileSync(arq, `OC Stream ${app.getVersion()}, ${l.length} registros\r\n` + l.join('\r\n'));
    avisa({ ev: 'comandosSalvos', total: l.length });
    if (!TESTE) shell.showItemInFolder(arq);
  } catch { avisa({ ev: 'erro', msg: 'Não consegui salvar o arquivo na pasta Downloads.' }); }
}

// ---------- atualização ----------
let versaoNova = { ev: 'atualizacao', fase: 'procurando' };
function fase(f, extra) { versaoNova = { ev: 'atualizacao', fase: f, ...extra }; avisa(versaoNova); }
function ligaAtualizacao() {
  if (!app.isPackaged) return;
  // Só baixa quando a pessoa pede: nada de internet ou reinício no meio do culto.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  const feed = process.env.OC_TESTE_FEED;
  if (TESTE && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(feed || '')) autoUpdater.setFeedURL({ provider: 'generic', url: feed });
  autoUpdater.on('update-available', (i) => { fase('nova', { versao: i.version }); if (TESTE && feed) atualiza(); });
  autoUpdater.on('update-not-available', () => fase('atual'));
  autoUpdater.on('download-progress', (p) => fase('baixando', { versao: versaoNova.versao, pct: Math.round(p.percent) }));
  autoUpdater.on('error', (e) => { console.error(e); fase(versaoNova.fase === 'baixando' ? 'falhou' : 'semResposta', { versao: versaoNova.versao }); });
  autoUpdater.on('update-downloaded', async () => {
    fase('instalando', { versao: versaoNova.versao });
    saindo = true;
    gravaJa();
    await desligaMotor(); // solta os arquivos do motor antes de trocar
    autoUpdater.quitAndInstall(true, true);
  });
  const procura = () => { if (!['baixando', 'instalando'].includes(versaoNova.fase)) autoUpdater.checkForUpdates().catch(() => {}); };
  procura();
  setInterval(procura, 4 * 3600 * 1000);
}
function atualiza() {
  if (!['nova', 'falhou'].includes(versaoNova.fase)) return;
  fase('baixando', { versao: versaoNova.versao, pct: 0 });
  autoUpdater.downloadUpdate().catch(() => {});
}
ipcMain.on('atualizar', atualiza);

// ---------- pedidos da tela ----------
ipcMain.handle('inicio', () => ({ config, motor: estadoMotor, aparelhos, versao: app.getVersion(), atualizacao: versaoNova, ptz: ptz.estado, ia: { ...ia.estado, modo: modoAgora(ia.estado) } }));
ipcMain.on('viu', (_e, t) => {
  if (t !== 0 && t !== 1) return;
  ocupado[t] = 0;
  const q = guardado[t]; guardado[t] = null;
  if (q) entregaQuadro(q);
  if (TESTE) teste.viu[t]++;
});
ipcMain.on('muda', (_e, chave, valor) => {
  if (!(chave in PADRAO) || typeof valor !== typeof PADRAO[chave]) return;
  if (chave === 'camIp' && valor !== '' && !net.isIPv4(valor)) return;
  if (chave === 'camPorta' && !(Number.isInteger(valor) && valor > 0 && valor < 65536)) return;
  if (chave === 'posicoes') {
    if (!Array.isArray(valor) || valor.length !== 6) return;
    valor = valor.map((v, i) => String(v).trim().slice(0, 24) || `Posição ${i + 1}`);
  }
  if (chave === 'nivel' && !['calma', 'normal', 'rapida'].includes(valor)) return;
  if (chave === 'camWs') return;
  config[chave] = valor;
  gravaConfig();
  if (chave === 'recorte' && vert && config.verticalSegue) { config.verticalSegue = false; vert = null; avisa({ ev: 'config', config }); }
  if (chave === 'verticalSegue' && !valor) { vert = null; manda({ cmd: 'recorte', x: config.recorte }); }
  if (chave === 'camIp') { modo = 'manual'; config.camWs = ''; ia.conecta(net.isIPv4(valor) ? enderecoPagina() : '', ''); }
  if (chave === 'camIp' || chave === 'camPorta') ptz.conecta(config.camIp, config.camPorta);
  if (!DO_MOTOR.includes(chave)) return;
  const c = { camera: { id: valor }, som: { id: valor }, volume: { v: valor }, mudo: { v: valor }, recorte: { x: valor } }[chave];
  manda({ cmd: chave, ...c });
});
ipcMain.on('listar', () => manda({ cmd: 'listar' }));
ipcMain.on('religar', () => { if (!motor) { quedas = 0; ligaMotor(); } });
ipcMain.on('registro', () => shell.showItemInFolder(path.join(app.getPath('userData'), 'motor.log')));

// ---------- teste automático (só com OC_TESTE) ----------
const teste = {
  viu: [0, 0], niveis: [], estados: [], erros: [],
  aviso(m) {
    if (m.ev === 'nivel') this.niveis.push(m.pico);
    if (m.ev === 'estado') this.estados.push(m);
    if (m.ev === 'erro') this.erros.push(m.msg);
  },
  async roda() {
    const espera = (ms) => new Promise((r) => setTimeout(r, ms));
    const foto = async (n) => fs.writeFileSync(path.join(TESTE, n), (await janela.webContents.capturePage()).toPNG());
    for (let i = 0; i < 60 && (this.viu[0] < 30 || this.viu[1] < 30 || this.niveis.length < 20); i++) await espera(1000);
    await espera(3000);
    await foto('tela-1.png');
    const antes = [...this.viu];
    await espera(5000);
    const fps = this.viu.map((v, i) => (v - antes[i]) / 5);
    config.recorte = 0.78; manda({ cmd: 'recorte', x: 0.78 }); janela.webContents.reload();
    await espera(4000);
    await foto('tela-2.png');
    await janela.webContents.executeJavaScript("[...document.querySelectorAll('nav button')].find((b) => b.textContent === 'Câmera').click()");
    await espera(1500);
    await foto('tela-3.png');
    await janela.webContents.executeJavaScript("[...document.querySelectorAll('nav button')].find((b) => b.textContent === 'IA da câmera').click()");
    await espera(3000);
    await foto('tela-4.png');
    await espera(1500);
    const v = pagina.vista.webContents;
    fs.writeFileSync(path.join(TESTE, 'pagina.png'), (await v.capturePage()).toPNG());
    await pagina.grava();
    await v.executeJavaScript("document.querySelector('#ia').click()", true);
    await espera(1500);
    salvaComandos();
    const area = pagina.vista.getBounds();
    await janela.webContents.executeJavaScript("[...document.querySelectorAll('nav button')].find((b) => b.textContent === 'Câmera').click()");
    await trocaModo('oc');
    await espera(1500);
    await janela.webContents.executeJavaScript("document.querySelector('.rosto').click()");
    await espera(2500);
    await foto('tela-5.png');
    const fakeIa = await ia.pede('/api/autoframing-config');
    fs.writeFileSync(path.join(TESTE, 'resultado.json'), JSON.stringify({ motor: estadoMotor, camera: ptz.estado, ia: { ...ia.estado, modo, rostos: ia.rostos.length, camera: fakeIa }, pagina: { fase: pagina.fase, area }, aparelhos, previaFps: fps, niveis: this.niveis.slice(-5), estado: this.estados.at(-1), erros: this.erros, quedas }, null, 2));
    app.quit();
  },
};

// ---------- janela ----------
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (janela) { if (janela.isMinimized()) janela.restore(); janela.focus(); } });
  app.whenReady().then(() => {
    config = leConfig();
    if (TESTE) config = { ...config, camera: 'teste', som: 'teste', camIp: '127.0.0.1', camPorta: Number(process.env.OC_TESTE_CAMERA) || 1 };
    Menu.setApplicationMenu(null);
    janela = new BrowserWindow({
      width: 1440, height: 900, minWidth: 1100, minHeight: 700, backgroundColor: '#0b0c0f', title: 'OC Stream', show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    janela.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    janela.webContents.on('will-navigate', (e) => e.preventDefault());
    janela.webContents.on('did-start-loading', () => { ocupado.fill(0); });
    janela.once('ready-to-show', () => { if (!TESTE) janela.maximize(); janela.show(); });
    janela.loadFile(path.join(__dirname, '../ui/dist/index.html'));
    pagina = new Pagina(janela);
    pagina.on('estado', avisa);
    pagina.on('ws', (u) => ia.achouWs(u));
    if (net.isIPv4(config.camIp)) ia.conecta(enderecoPagina(), config.camWs);
    ligaMotor();
    ligaAtualizacao();
    ptz.conecta(config.camIp, config.camPorta);
    if (TESTE && !process.env.OC_TESTE_FEED) teste.roda();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (e) => {
    if (saindo) return;
    e.preventDefault();
    saindo = true;
    gravaJa();
    ptz.para();
    // Devolve a câmera destravada, para a página dela funcionar sem o programa.
    const devolve = modo === 'oc' ? Promise.race([ia.configura({ ligada: false, travas: { pan: false, tilt: true, zoom: true } }), new Promise((r) => setTimeout(r, 2000))]) : null;
    modo = 'manual';
    setTimeout(() => ptz.desconecta(), 200);
    Promise.all([desligaMotor(), devolve]).then(() => { servidor?.close(); app.exit(0); });
  });
}
