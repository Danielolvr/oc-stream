const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('oc', {
  inicio: () => ipcRenderer.invoke('inicio'),
  muda: (chave, valor) => ipcRenderer.send('muda', chave, valor),
  estudio: (e, suave) => ipcRenderer.send('estudio', e, suave),
  escolheImagem: () => ipcRenderer.invoke('escolheImagem'),
  listar: () => ipcRenderer.send('listar'),
  religar: () => ipcRenderer.send('religar'),
  ptz: (acao, ...a) => ipcRenderer.send('ptz', acao, ...a),
  pagina: (acao, area) => ipcRenderer.send('pagina', acao, area),
  atualizar: () => ipcRenderer.send('atualizar'),
  registro: () => ipcRenderer.send('registro'),
  aoAvisar: (f) => { const h = (_e, m) => f(m); ipcRenderer.on('aviso', h); return () => ipcRenderer.off('aviso', h); },
  aoVer: (f) => { const h = (_e, q) => { f(q); ipcRenderer.send('viu', q.tela); }; ipcRenderer.on('quadro', h); return () => ipcRenderer.off('quadro', h); },
});
