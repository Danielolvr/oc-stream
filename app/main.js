// OC Stream: janela do programa. Abre o motor, repassa as imagens e guarda as escolhas.
const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const readline = require('node:readline');
const { Camera } = require('./camera.js');
const { Pagina } = require('./pagina.js');

const PADRAO = { estudio: null, layout: { baixo: 270, topo: [1, 1, 0.36], base: [0.8, 1, 1, 1.35] }, recorte: 0.5, camIp: '192.168.1.118', camPorta: 52381 };

const recursos = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
const motorExe = app.isPackaged ? path.join(recursos, 'motor/bin/64bit/motor.exe') : path.join(recursos, 'motor/pronto/bin/64bit/motor.exe');
const imagemTeste = app.isPackaged ? path.join(recursos, 'teste.png') : path.join(recursos, 'assets/teste.png');

let janela, motor, servidor, config, saindo = false, quedas = 0, estadoMotor = { ev: 'ligando' }, aparelhos = null;

const arqConfig = () => path.join(app.getPath('userData'), 'config.json');
function leConfig() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(arqConfig(), 'utf8')); } catch { /* primeira vez */ }
  c = { ...PADRAO, ...c };
  if (!c.estudio) {
    // Primeira vez com cenas: aproveita a câmera e o som que já estavam escolhidos.
    const v = c.volume > 0 ? Math.max(0, 1 + 20 * Math.log10(c.volume) / 60) : c.volume === 0 ? 0 : 1;
    const fontes = [{ id: 'f1', tipo: 'camera', nome: 'Câmera', alvo: c.camera || '' }, { id: 'f2', tipo: 'som', nome: 'Mesa de som', alvo: c.som || '', volume: v, mudo: !!c.mudo }];
    const cheia = { x: 0, y: 0, l: 1, a: 1 };
    c.estudio = { fontes, cenas: [{ id: 'c1', nome: 'Câmera', itens: [{ f: 'f1', ...cheia }, { f: 'f2', ...cheia }] }], ar: 'c1', previa: 'c1' };
  }
  for (const k of ['camera', 'som', 'volume', 'mudo']) delete c[k];
  return c;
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
const ocupado = [0, 0, 0], guardado = [null, null, null];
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
        mandaEstudio();
      }
      if (m.ev === 'aparelhos') aparelhos = m;
      if (m.ev === 'erro') falha = m.msg;
      avisa(m);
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
ipcMain.on('ptz', (_e, acao, ...a) => {
  if (ptz.estado.fase !== 'ligada') return;
  const n = Number(a[0]);
  if (acao === 'move') ptz.move(Number(a[0]) || 0, Number(a[1]) || 0, Number(a[2]) || 0, Number(a[3]) || 3);
  else if (acao === 'vai' && n >= 1 && n <= 6) ptz.vai(n);
  else if (acao === 'guarda' && n >= 1 && n <= 6) ptz.guardaPosicao(n);
});

// ---------- página da câmera ----------
let pagina;
const enderecoPagina = () => `http://${config.camIp}`;
ipcMain.on('pagina', (_e, acao, area) => {
  if (!pagina || !net.isIPv4(config.camIp)) return;
  if (acao === 'area') {
    const n = area && ['x', 'y', 'width', 'height'].map((k) => Math.round(Number(area[k])));
    pagina.mostra(n && n.every((v) => v >= 0 && v < 10000) ? { x: n[0], y: n[1], width: n[2], height: n[3] } : null, enderecoPagina());
  } else if (acao === 'recarrega') pagina.recarrega();
});
// ---------- atualização ----------
let versaoNova = { ev: 'atualizacao', fase: 'procurando' };
function fase(f, extra) { versaoNova = { ev: 'atualizacao', fase: f, ...extra }; avisa(versaoNova); }
function ligaAtualizacao() {
  if (!app.isPackaged) return;
  // Só baixa quando a pessoa pede: nada de internet ou reinício no meio do culto.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('update-available', (i) => { fase('nova', { versao: i.version }); });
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
ipcMain.handle('inicio', () => ({ config, motor: estadoMotor, aparelhos, versao: app.getVersion(), atualizacao: versaoNova, ptz: ptz.estado }));
ipcMain.on('viu', (_e, t) => {
  if (![0, 1, 2].includes(t)) return;
  ocupado[t] = 0;
  const q = guardado[t]; guardado[t] = null;
  if (q) entregaQuadro(q);
});
ipcMain.on('muda', (_e, chave, valor) => {
  if (!(chave in PADRAO) || chave === 'estudio' || typeof valor !== typeof PADRAO[chave] || valor === null) return;
  if (chave === 'camIp' && valor !== '' && !net.isIPv4(valor)) return;
  if (chave === 'camPorta' && !(Number.isInteger(valor) && valor > 0 && valor < 65536)) return;
  config[chave] = valor;
  gravaConfig();
  if (chave === 'camIp' || chave === 'camPorta') ptz.conecta(config.camIp, config.camPorta);
  if (chave === 'recorte') manda({ cmd: 'recorte', x: valor });
});
// O motor recebe o estúdio inteiro e mexe só no que mudou.
const mandaEstudio = (suave = false) => manda({ cmd: 'estudio', ...config.estudio, recorte: config.recorte, suave });
ipcMain.on('estudio', (_e, novo, suave) => {
  if (!novo || !Array.isArray(novo.fontes) || !Array.isArray(novo.cenas) || !novo.cenas.length) return;
  config.estudio = novo;
  gravaConfig();
  mandaEstudio(suave === true);
});
ipcMain.handle('escolheImagem', async () => {
  const r = await dialog.showOpenDialog(janela, { title: 'Escolher imagem', properties: ['openFile'], filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }] });
  return r.canceled ? '' : r.filePaths[0].replaceAll('\\', '/');
});
ipcMain.on('listar', () => manda({ cmd: 'listar' }));
ipcMain.on('religar', () => { if (!motor) { quedas = 0; ligaMotor(); } });
ipcMain.on('registro', () => shell.showItemInFolder(path.join(app.getPath('userData'), 'motor.log')));

// ---------- janela ----------
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (janela) { if (janela.isMinimized()) janela.restore(); janela.focus(); } });
  app.whenReady().then(() => {
    config = leConfig();
    Menu.setApplicationMenu(null);
    janela = new BrowserWindow({
      width: 1440, height: 900, minWidth: 1100, minHeight: 700, backgroundColor: '#0b0c0f', title: 'OC Stream', show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    janela.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    janela.webContents.on('will-navigate', (e) => e.preventDefault());
    janela.webContents.on('did-start-loading', () => { ocupado.fill(0); });
    janela.once('ready-to-show', () => { janela.maximize(); janela.show(); });
    janela.loadFile(path.join(__dirname, '../ui/dist/index.html'));
    pagina = new Pagina(janela);
    pagina.on('estado', avisa);
    ligaMotor();
    ligaAtualizacao();
    ptz.conecta(config.camIp, config.camPorta);
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (e) => {
    if (saindo) return;
    e.preventDefault();
    saindo = true;
    gravaJa();
    ptz.para();
    setTimeout(() => ptz.desconecta(), 200);
    desligaMotor().then(() => { servidor?.close(); app.exit(0); });
  });
}
