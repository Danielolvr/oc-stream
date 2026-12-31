import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist/index.css';
import './estilo.css';

type Aparelho = { id: string; nome: string };
type Config = { camera: string; som: string; volume: number; mudo: boolean; recorte: number };
type Aviso = { ev: string; msg?: string; cameras?: Aparelho[]; sons?: Aparelho[]; pico?: number; entrada?: number; fps?: number; cpu?: number; perdidos?: number; camL?: number; camA?: number; fase?: string; versao?: string; pct?: number };
type Quadro = { tela: number; l: number; a: number; px: Uint8Array<ArrayBuffer> };
declare global {
  interface Window {
    oc: {
      inicio(): Promise<{ config: Config; motor: Aviso; aparelhos: Aviso | null; versao: string; atualizacao: Aviso }>;
      muda(chave: keyof Config, valor: string | number | boolean): void;
      listar(): void; religar(): void; atualizar(): void; registro(): void;
      aoAvisar(f: (m: Aviso) => void): () => void;
      aoVer(f: (q: Quadro) => void): () => void;
    };
  }
}

const TESTE = 'teste';

function Medidor({ mudo }: { mudo: boolean }) {
  const barra = useRef<HTMLDivElement>(null), texto = useRef<HTMLSpanElement>(null), estouro = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let ate = 0;
    return window.oc.aoAvisar((m) => {
      if (m.ev !== 'nivel' || !barra.current || !texto.current || !estouro.current) return;
      const db = Math.max(-60, m.pico ?? -100);
      if ((m.entrada ?? -100) > -0.5) ate = Date.now() + 1500;
      barra.current.style.transform = `scaleX(${(db + 60) / 60})`;
      barra.current.style.background = db > -3 ? '#ff4b45' : db > -9 ? '#ffb648' : '#43c47a';
      texto.current.textContent = db <= -60 ? 'sem som' : `${Math.round(db)} dB`;
      estouro.current.hidden = Date.now() > ate;
    });
  }, []);
  return (
    <div className={mudo ? 'medidor apagado' : 'medidor'}>
      <div className="trilho"><div ref={barra} className="barra" /></div>
      <div className="linha m"><span ref={texto}>sem som</span><span ref={estouro} className="estouro" hidden>Som estourando, baixe na mesa</span></div>
    </div>
  );
}

function App() {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [motor, setMotor] = useState<Aviso>({ ev: 'ligando' });
  const [lista, setLista] = useState<{ cameras: Aparelho[]; sons: Aparelho[] }>({ cameras: [], sons: [] });
  const [estado, setEstado] = useState<Aviso | null>(null);
  const [erro, setErro] = useState('');
  const [versao, setVersao] = useState('');
  const [nova, setNova] = useState<Aviso>({ ev: 'atualizacao', fase: 'procurando' });
  const telas = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const arrasto = useRef<{ x: number; r: number } | null>(null);
  const camDesde = useRef(Date.now());

  useEffect(() => {
    const guarda = (m: Aviso) => setLista({ cameras: m.cameras ?? [], sons: m.sons ?? [] });
    const tira = window.oc.aoAvisar((m) => {
      if (m.ev === 'aparelhos') guarda(m);
      else if (m.ev === 'estado') setEstado(m);
      else if (m.ev === 'erro') setErro(m.msg ?? '');
      else if (m.ev === 'atualizacao') setNova(m);
      else if (m.ev !== 'nivel') { setMotor(m); if (m.ev === 'pronto') setErro(''); }
    });
    window.oc.inicio().then((i) => { setCfg(i.config); setMotor(i.motor); setVersao(i.versao); setNova(i.atualizacao); if (i.aparelhos) guarda(i.aparelhos); });
    return tira;
  }, []);

  useEffect(() => window.oc.aoVer((q) => {
    const c = telas[q.tela]?.current;
    if (!c) return;
    if (c.width !== q.l || c.height !== q.a) { c.width = q.l; c.height = q.a; }
    c.getContext('2d', { alpha: false })!.putImageData(new ImageData(new Uint8ClampedArray(q.px.buffer, q.px.byteOffset, q.px.byteLength), q.l, q.a), 0, 0);
  }), []);

  if (!cfg) return null;
  const muda = <K extends keyof Config>(k: K, v: Config[K]) => {
    if (k === 'camera') { camDesde.current = Date.now(); setErro(''); setEstado((e) => e && { ...e, camL: 0, camA: 0 }); }
    if (k === 'som') setErro('');
    setCfg((c) => c && { ...c, [k]: v });
    window.oc.muda(k, v);
  };
  const pronto = motor.ev === 'pronto';
  const temImagem = !!estado?.camL;
  const semResposta = !!cfg.camera && !temImagem && Date.now() - camDesde.current > 6000;
  const sumiu = (id: string, l: Aparelho[]) => !!id && id !== TESTE && !l.some((a) => a.id === id);
  const opcoes = (id: string, l: Aparelho[], t: string) => <>
    <option value="">Escolher…</option>
    {l.map((a) => <option key={a.id} value={a.id}>{a.id === 'default' ? 'Entrada padrão do Windows' : a.nome}</option>)}
    <option value={TESTE}>{t}</option>
    {sumiu(id, l) && <option value={id}>Desconectada (a última usada)</option>}
  </>;

  const pega = (e: PointerEvent<HTMLCanvasElement>) => { e.currentTarget.setPointerCapture(e.pointerId); arrasto.current = { x: e.clientX, r: cfg.recorte }; };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!arrasto.current) return;
    const prop = temImagem ? estado!.camL! / estado!.camA! : 16 / 9;
    const sobra = e.currentTarget.clientHeight * prop - e.currentTarget.clientWidth;
    if (sobra > 0) muda('recorte', Math.min(1, Math.max(0, arrasto.current.r - (e.clientX - arrasto.current.x) / sobra)));
  };

  return (
    <div className="app">
      <header><h1>OC Stream</h1><span className="m">Estúdio</span>
        <span className="direita linha"><span className={`ponto ${pronto ? 'ok' : motor.ev === 'parado' ? 'ruim' : ''}`} />{pronto ? 'Motor ligado' : motor.ev === 'parado' ? 'Motor parado' : 'Ligando o motor…'}</span>
      </header>

      {(motor.ev === 'parado' || erro) && <div className="alerta" role="alert"><span>{motor.ev === 'parado' ? motor.msg : erro}</span>
        <button onClick={() => window.oc.registro()}>Abrir relatório</button>
        {motor.ev === 'parado' && <button className="forte" onClick={() => window.oc.religar()}>Tentar de novo</button>}</div>}

      {['nova', 'baixando', 'instalando', 'falhou'].includes(nova.fase!) && <div className="novidade" role="status">
        <span>{nova.fase === 'nova' ? `Versão ${nova.versao} disponível. O programa fecha e abre sozinho.` : nova.fase === 'baixando' ? `Baixando a versão ${nova.versao}: ${nova.pct}%` : nova.fase === 'instalando' ? 'Instalando. O OC Stream já volta.' : 'O download parou. Confira a internet e tente de novo.'}</span>
        {(nova.fase === 'nova' || nova.fase === 'falhou') && <button className="forte" onClick={() => window.oc.atualizar()}>{nova.fase === 'nova' ? 'Atualizar agora' : 'Tentar de novo'}</button>}</div>}

      <section className="telas">
        <figure><figcaption><b>Horizontal</b><span className="m">YouTube, 1920 × 1080</span></figcaption>
          <div className="moldura h"><canvas ref={telas[0]} role="img" aria-label="Imagem horizontal" />
            {pronto && !temImagem && <p>{!cfg.camera ? 'Escolha a câmera aqui embaixo' : semResposta ? 'A câmera não mandou imagem. Veja se ela está ligada e se o OBS ou o Streamlabs está aberto usando a placa.' : 'Abrindo a câmera…'}</p>}</div></figure>
        <figure><figcaption><b>Vertical</b><span className="m">Instagram</span></figcaption>
          <div className="moldura v"><canvas ref={telas[1]} role="img" aria-label="Imagem vertical, arraste para enquadrar" onPointerDown={pega} onPointerMove={move} onPointerUp={() => { arrasto.current = null; }} onPointerCancel={() => { arrasto.current = null; }} /></div></figure>
      </section>

      <section className="paineis">
        <div className="g"><h2>Câmera</h2>
          <select aria-label="Câmera" value={cfg.camera} disabled={!pronto} onChange={(e) => muda('camera', e.target.value)}>{opcoes(cfg.camera, lista.cameras, 'Imagem de teste')}</select>
          <span className="m">{temImagem ? `Recebendo ${estado!.camL} × ${estado!.camA}` : 'Sem imagem'}</span>
          <button className="fim" disabled={!pronto} onClick={() => window.oc.listar()}>Procurar aparelhos de novo</button></div>
        <div className="g"><h2>Enquadramento do vertical</h2>
          <input type="range" aria-label="Posição do vertical" min={0} max={1} step={0.002} value={cfg.recorte} onChange={(e) => muda('recorte', Number(e.target.value))} />
          <div className="linha entre m"><span>Esquerda</span><span>Direita</span></div>
          <span className="m">Você também pode arrastar a imagem vertical com o mouse.</span>
          <button className="fim" onClick={() => muda('recorte', 0.5)}>Centralizar</button></div>
        <div className="g"><h2>Áudio</h2>
          <select aria-label="Entrada de som" value={cfg.som} disabled={!pronto} onChange={(e) => muda('som', e.target.value)}>{opcoes(cfg.som, lista.sons, 'Som de teste')}</select>
          <Medidor key={cfg.som} mudo={cfg.mudo} />
          <div className="linha fim"><input type="range" aria-label="Volume" min={0} max={1} step={0.01} value={cfg.volume} onChange={(e) => muda('volume', Number(e.target.value))} />
            <button className={cfg.mudo ? 'mudo' : ''} aria-pressed={cfg.mudo} onClick={() => muda('mudo', !cfg.mudo)}>{cfg.mudo ? 'Ativar' : 'Mudo'}</button></div></div>
        <div className="g"><h2>Ainda não tem nesta versão</h2>
          <span className="m">Transmitir, gravar, cenas, GC, Holyrics e seguir o pregador. Entram nas próximas atualizações.</span></div>
      </section>

      <footer className="m"><span>{Math.round(estado?.fps ?? 0)} quadros/s</span><span>Processador {(estado?.cpu ?? 0).toFixed(0)}%</span><span>Quadros atrasados: {estado?.perdidos ?? 0}</span><span className="direita">Versão {versao}{nova.fase === 'atual' ? ', atualizada' : ''}</span></footer>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
