import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist/index.css';
import './estilo.css';

type Aparelho = { id: string; nome: string };
type Config = { camera: string; som: string; volume: number; mudo: boolean; recorte: number; camIp: string; camPorta: number; posicoes: string[]; nivel: string; verticalSegue: boolean };
type Rosto = { id: number; alvo: boolean; x: number; y: number; l: number; a: number };
type IaEstado = { fase: string; ligada: boolean; canal: boolean; modo: string };
type Ptz = { fase: string; foco: string; brilho: number; contraluz: boolean; ia: boolean | null };
type Aviso = { ev: string; msg?: string; cameras?: Aparelho[]; sons?: Aparelho[]; pico?: number; entrada?: number; fps?: number; cpu?: number; perdidos?: number; camL?: number; camA?: number; fase?: string; versao?: string; pct?: number; gravando?: boolean; total?: number };
type Quadro = { tela: number; l: number; a: number; px: Uint8Array<ArrayBuffer> };
declare global {
  interface Window {
    oc: {
      inicio(): Promise<{ config: Config; motor: Aviso; aparelhos: Aviso | null; versao: string; atualizacao: Aviso; ptz: Ptz; ia: IaEstado }>;
      muda(chave: keyof Config, valor: string | number | boolean | string[]): void;
      ia(acao: string, a: string | number, b?: number): void;
      pagina(acao: string, area?: { x: number; y: number; width: number; height: number } | null): void;
      ptz(acao: string, ...a: (number | boolean)[]): void;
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

// Bolinha que se arrasta e volta ao centro. Repete o pedido enquanto está fora do
// centro, para a câmera saber que a tela segue viva.
function Alavanca({ so, nome, mexe, solta, desligado }: { so?: 'y'; nome: string; mexe: (x: number, y: number) => void; solta: () => void; desligado: boolean }) {
  const base = useRef<HTMLDivElement>(null), bola = useRef<HTMLDivElement>(null);
  const pos = useRef({ x: 0, y: 0 }), t = useRef(0), acao = useRef({ mexe, solta });
  acao.current = { mexe, solta };
  const desenha = () => {
    const b = base.current, k = bola.current;
    if (!b || !k) return;
    k.style.transform = `translate(${pos.current.x * (b.clientWidth - k.offsetWidth) / 2}px, ${pos.current.y * (b.clientHeight - k.offsetHeight) / 2}px)`;
  };
  const poe = (x: number, y: number) => {
    if (so) x = 0;
    const d = Math.hypot(x, y);
    if (d > 1) { x /= d; y /= d; }
    pos.current = { x, y };
    base.current?.classList.add('ativa');
    desenha();
    if (!t.current) { acao.current.mexe(x, y); t.current = window.setInterval(() => acao.current.mexe(pos.current.x, pos.current.y), 80); }
  };
  const fim = () => {
    if (!t.current) return;
    clearInterval(t.current); t.current = 0;
    pos.current = { x: 0, y: 0 };
    base.current?.classList.remove('ativa');
    desenha();
    acao.current.solta();
  };
  const ponto = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), k = bola.current!;
    poe((e.clientX - r.x - r.width / 2) / ((r.width - k.offsetWidth) / 2 || 1), (e.clientY - r.y - r.height / 2) / ((r.height - k.offsetHeight) / 2));
  };
  useEffect(() => { window.addEventListener('blur', fim); return () => { window.removeEventListener('blur', fim); fim(); }; }, []);
  useEffect(() => { if (desligado) fim(); }, [desligado]);
  const teclas: Record<string, [number, number]> = { ArrowLeft: [-0.6, 0], ArrowRight: [0.6, 0], ArrowUp: [0, -0.6], ArrowDown: [0, 0.6] };
  return <div ref={base} className={`alavanca ${so ? 'reta' : 'disco'} ${desligado ? 'apagada' : ''}`} role="button" aria-label={nome} aria-disabled={desligado} tabIndex={desligado ? -1 : 0}
    onPointerDown={(e) => { if (desligado || e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); ponto(e); }}
    onPointerMove={(e) => { if (t.current && e.currentTarget.hasPointerCapture(e.pointerId)) ponto(e); }}
    onPointerUp={fim} onPointerCancel={fim} onLostPointerCapture={fim}
    onKeyDown={(e) => { const k = teclas[e.key]; if (k && !desligado) { e.preventDefault(); poe(...k); } }} onKeyUp={fim} onBlur={fim}>
    {so && <><span className="sinal">+</span><span className="sinal">−</span></>}<div ref={bola} className="bola" /></div>;
}

// Botão que age enquanto está apertado e repete o pedido, para a câmera saber que a tela segue viva.
function Segura({ faz, solta, nome, classe, children, desligado }: { faz: () => void; solta: () => void; nome: string; classe?: string; children: ReactNode; desligado: boolean }) {
  const t = useRef(0);
  const fim = () => { if (t.current) { clearInterval(t.current); t.current = 0; solta(); } };
  const ini = () => { if (t.current) return; faz(); t.current = window.setInterval(faz, 250); };
  useEffect(() => { window.addEventListener('blur', fim); return () => { window.removeEventListener('blur', fim); fim(); }; }, []);
  useEffect(() => { if (desligado) fim(); }, [desligado]);
  return <button className={classe} aria-label={nome} disabled={desligado}
    onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); ini(); } }} onPointerUp={fim} onPointerCancel={fim} onLostPointerCapture={fim}
    onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); ini(); } }} onKeyUp={fim} onBlur={fim}>{children}</button>;
}

function Controle({ ptz, cfg, muda }: { ptz: Ptz; cfg: Config; muda: <K extends keyof Config>(k: K, v: Config[K]) => void }) {
  const [vel, setVel] = useState(3), [ajuste, setAjuste] = useState(false), [ip, setIp] = useState(cfg.camIp), [porta, setPorta] = useState(String(cfg.camPorta));
  const velRef = useRef(vel); velRef.current = vel;
  const oc = window.oc, off = ptz.fase !== 'ligada', para = () => oc.ptz('move', 0, 0, 0, 1);
  const valido = /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split('.').every((n) => Number(n) < 256) && Number(porta) > 0 && Number(porta) < 65536;
  return <div className="g controle">
    <div className="linha entre"><h2>Controle da câmera</h2><span className="linha estado"><span className={`ponto ${ptz.fase === 'ligada' ? 'ok' : ptz.fase === 'semResposta' ? 'ruim' : ''}`} />{ptz.fase === 'ligada' ? 'Conectada' : ptz.fase === 'semResposta' ? 'Sem resposta' : ptz.fase === 'procurando' ? 'Procurando…' : 'Desligada'}</span></div>
    {(ajuste || ptz.fase === 'semResposta') && <form className="ajuste" onSubmit={(e) => { e.preventDefault(); if (!valido) return; if (ip === cfg.camIp) muda('camPorta', Number(porta)); else { if (Number(porta) !== cfg.camPorta) muda('camPorta', Number(porta)); muda('camIp', ip); } setAjuste(false); }}>
      <label>Endereço<input value={ip} onChange={(e) => setIp(e.target.value.trim())} /></label><label>Porta<input value={porta} onChange={(e) => setPorta(e.target.value.trim())} /></label><button disabled={!valido}>Conectar</button></form>}
    <div className="mover"><Alavanca nome="Mover a câmera, arraste ou use as setas" desligado={off} mexe={(x, y) => oc.ptz('move', x, y, 0, velRef.current)} solta={para} />
      <div className="zoom"><span className="m">Zoom</span><Alavanca so="y" nome="Zoom, arraste para cima ou para baixo" desligado={off} mexe={(_x, y) => oc.ptz('move', 0, 0, -y, velRef.current)} solta={para} /></div></div>
    <div className="linha"><label className="linha cresce">Velocidade máxima<input type="range" min={1} max={5} value={vel} onChange={(e) => setVel(Number(e.target.value))} /></label><button disabled={off} onClick={() => oc.ptz('centro')}>Centro</button></div>
    <div className="bloco"><div className="linha entre"><h2>Foco</h2><span className="m">{ptz.foco === 'auto' ? 'Automático' : 'Manual'}</span></div>
      <div className="tres"><Segura nome="Focar mais perto" desligado={off} faz={() => oc.ptz('foca', -1)} solta={() => oc.ptz('foca', 0)}>Perto</Segura><button className={ptz.foco === 'auto' ? 'marcado' : ''} disabled={off} onClick={() => oc.ptz('focoAuto')}>Automático</button><Segura nome="Focar mais longe" desligado={off} faz={() => oc.ptz('foca', 1)} solta={() => oc.ptz('foca', 0)}>Longe</Segura></div></div>
    <div className="bloco"><div className="linha entre"><h2>Brilho</h2><span className="m">{ptz.brilho > 0 ? `+${ptz.brilho}` : ptz.brilho}</span></div>
      <input type="range" aria-label="Brilho" min={-7} max={7} value={ptz.brilho} disabled={off} onChange={(e) => oc.ptz('brilho', Number(e.target.value))} />
      <div className="dois"><button className={ptz.contraluz ? 'marcado' : ''} aria-pressed={ptz.contraluz} disabled={off} onClick={() => oc.ptz('contraluz', !ptz.contraluz)}>Contraluz</button><button disabled={off} onClick={() => { oc.ptz('brilho', 0); oc.ptz('contraluz', false); }}>Voltar ao normal</button></div></div>
    {ptz.fase === 'ligada' && !ajuste && <button className="discreto fim" onClick={() => setAjuste(true)}>{cfg.camIp}, porta {cfg.camPorta}</button>}
  </div>;
}

function Posicoes({ ptz, cfg, muda }: { ptz: Ptz; cfg: Config; muda: <K extends keyof Config>(k: K, v: Config[K]) => void }) {
  const [salvando, setSalvando] = useState(false), [nome, setNome] = useState(''), [qual, setQual] = useState(0), [ultima, setUltima] = useState(0);
  const off = ptz.fase !== 'ligada';
  const sai = () => { setSalvando(false); setQual(0); };
  return <div className="g posicoes">
    <div className="linha entre"><h2>{!salvando ? 'Posições salvas' : qual ? `Salvar na posição ${qual}` : 'Onde salvar a posição de agora?'}</h2>{salvando && <button onClick={sai}>Cancelar</button>}</div>
    {qual ? <form className="linha" onSubmit={(e) => { e.preventDefault(); window.oc.ptz('guarda', qual); muda('posicoes', cfg.posicoes.map((p, i) => i === qual - 1 ? nome.trim() || p : p)); setUltima(qual); sai(); }}>
      <input autoFocus maxLength={24} aria-label="Nome da posição" value={nome} onChange={(e) => setNome(e.target.value)} /><button className="forte" disabled={off}>Salvar por cima</button></form>
      : <div className="seis">{cfg.posicoes.map((p, i) => <button key={i} className={!salvando && ultima === i + 1 ? 'marcado' : ''} disabled={off} onClick={() => { if (salvando) { setQual(i + 1); setNome(p); } else { setUltima(i + 1); window.oc.ptz('vai', i + 1); } }}>{p}</button>)}</div>}
    <div className="linha fim"><span className="m">{qual ? 'O que estava salvo neste número da câmera será trocado.' : 'Memórias 1 a 6 da câmera.'}</span>{!salvando && <button className="direita" disabled={off} onClick={() => setSalvando(true)}>Salvar posição de agora</button>}</div>
  </div>;
}

const LIVRE: Record<string, number> = { calma: 0.26, normal: 0.18, rapida: 0.1 };

// Rostos que a câmera está vendo, em cima da nossa imagem. Clicar troca quem ela segue.
function Rostos({ ia, nivel }: { ia: IaEstado; nivel: string }) {
  const [r, setR] = useState<Rosto[]>([]);
  useEffect(() => window.oc.aoAvisar((m) => { if (m.ev === 'rostos') setR((m as unknown as { rostos: Rosto[] }).rostos); }), []);
  if (ia.modo === 'manual') return null;
  const p = (v: number) => `${v * 100}%`;
  return <div className="rostos">{ia.modo === 'oc' && <div className="livre" style={{ left: p(0.5 - LIVRE[nivel]), right: p(0.5 - LIVRE[nivel]) }} />}
    {r.map((f) => <button key={f.id} className={f.alvo ? 'rosto alvo' : 'rosto'} aria-label={f.alvo ? 'Pessoa que a câmera segue' : 'Seguir esta pessoa'} style={{ left: p(f.x), top: p(f.y), width: p(f.l), height: p(f.a) }} onClick={() => window.oc.ia('escolhe', f.x + f.l / 2, f.y + f.a / 2)} />)}</div>;
}

function Acompanhar({ ia, cfg, muda }: { ia: IaEstado; cfg: Config; muda: <K extends keyof Config>(k: K, v: Config[K]) => void }) {
  const [pediu, setPediu] = useState('');
  useEffect(() => { setPediu(''); }, [ia.modo]);
  useEffect(() => { if (!pediu) return; const t = setTimeout(() => setPediu(''), 5000); return () => clearTimeout(t); }, [pediu]);
  const off = ia.fase !== 'ligada', m = pediu || ia.modo;
  const seg = (n: string, id: string, on: boolean, f: () => void, d: boolean) => <button key={id} className={on ? 'marcado' : ''} aria-pressed={on} disabled={d} onClick={f}>{n}</button>;
  return <div className="g posicoes"><div className="linha entre"><h2>Acompanhar o pregador</h2></div>
    <div className="tres">{[['Manual', 'manual'], ['OC Stream', 'oc'], ['IA da câmera', 'camera']].map(([n, id]) => seg(n, id, m === id, () => { setPediu(id); window.oc.ia('modo', id); }, off))}</div>
    {!off && ia.modo === 'oc' && <div className="tres">{[['Calma', 'calma'], ['Normal', 'normal'], ['Rápida', 'rapida']].map(([n, id]) => seg(n, id, cfg.nivel === id, () => muda('nivel', id), false))}</div>}
    <span className="m">{ia.fase === 'entrar' ? 'Entre com a senha da câmera na aba IA da câmera, só uma vez.' : off ? 'Sem ligação com a IA da câmera.' : ia.modo === 'manual' ? 'Só você move a câmera.' : !ia.canal ? 'Procurando os rostos. Se demorar, abra a aba IA da câmera.' : ia.modo === 'oc' ? 'Só gira se a pessoa sair da moldura. Clique em um rosto para trocar.' : 'A câmera decide sozinha. Clique em um rosto para trocar.'}</span>
    {!off && ia.modo !== 'manual' && <label className="linha fim caixa"><input type="checkbox" checked={cfg.verticalSegue} onChange={(e) => muda('verticalSegue', e.target.checked)} />O vertical desliza junto com a pessoa</label>}
  </div>;
}

function PaginaCamera({ estado, salvos, limpa }: { estado: Aviso; salvos: number | null; limpa: () => void }) {
  const lugar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const manda = () => { const r = lugar.current?.getBoundingClientRect(); if (r) window.oc.pagina('area', { x: r.x, y: r.y, width: r.width, height: r.height }); };
    const o = new ResizeObserver(manda);
    o.observe(lugar.current!); window.addEventListener('resize', manda); manda();
    return () => { o.disconnect(); window.removeEventListener('resize', manda); window.oc.pagina('area', null); };
  }, []);
  const aberta = estado.fase === 'aberta';
  return <div className="pagina">
    <div className="g barraPagina"><span>{estado.gravando ? 'Gravando os comandos. Ligue e desligue a IA, clique em um rosto e depois em outro.' : salvos !== null ? `Arquivo comandos-da-camera.txt salvo em Downloads, com ${salvos} registros.` : 'Página da própria câmera. Entre uma vez e ligue o Enquadramento Automático aqui.'}</span>
      {!estado.gravando && <button onClick={() => { limpa(); window.oc.pagina('recarrega'); }}>Recarregar</button>}
      <button className={estado.gravando ? 'mudo' : ''} disabled={!aberta} onClick={() => { limpa(); window.oc.pagina(estado.gravando ? 'para' : 'grava'); }}>{estado.gravando ? 'Parar e salvar' : 'Gravar comandos'}</button></div>
    <div ref={lugar} className="lugar">{estado.fase === 'erro' ? 'A página da câmera não abriu. Confira o cabo de rede e o endereço na aba Câmera.' : aberta ? '' : 'Abrindo a página da câmera…'}</div>
  </div>;
}

function App() {
  const [pag, setPag] = useState<Aviso>({ ev: 'pagina', fase: 'fechada' });
  const [ia, setIa] = useState<IaEstado>({ fase: 'desligada', ligada: false, canal: false, modo: 'manual' });
  const [salvos, setSalvos] = useState<number | null>(null);
  const [aba, setAba] = useState('Estúdio');
  const [ptz, setPtz] = useState<Ptz>({ fase: 'procurando', foco: 'auto', brilho: 0, contraluz: false, ia: null });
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
      else if (m.ev === 'ia') setIa(m as unknown as IaEstado);
      else if (m.ev === 'rostos') { /* quem desenha ouve direto */ }
      else if (m.ev === 'config') setCfg((m as unknown as { config: Config }).config);
      else if (m.ev === 'pagina') setPag(m);
      else if (m.ev === 'comandosSalvos') setSalvos(m.total ?? 0);
      else if (m.ev === 'camera') setPtz(m as unknown as Ptz);
      else if (m.ev === 'cameraRecusou') setErro('A câmera não aceitou esse ajuste agora. Se for o brilho, deixe a exposição dela em Automático.');
      else if (m.ev !== 'nivel') { setMotor(m); if (m.ev === 'pronto') setErro(''); }
    });
    window.oc.inicio().then((i) => { setCfg(i.config); setMotor(i.motor); setVersao(i.versao); setNova(i.atualizacao); setPtz(i.ptz); setIa(i.ia); if (i.aparelhos) guarda(i.aparelhos); });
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
      <header><h1>OC Stream</h1><nav>{['Estúdio', 'Câmera', 'IA da câmera'].map((n) => <button key={n} aria-current={aba === n ? 'page' : undefined} onClick={() => setAba(n)}>{n}</button>)}</nav>
        <span className="direita linha"><span className={`ponto ${pronto ? 'ok' : motor.ev === 'parado' ? 'ruim' : ''}`} />{pronto ? 'Motor ligado' : motor.ev === 'parado' ? 'Motor parado' : 'Ligando o motor…'}</span>
      </header>

      {(motor.ev === 'parado' || erro) && <div className="alerta" role="alert"><span>{motor.ev === 'parado' ? motor.msg : erro}</span>
        {motor.ev === 'parado' ? <button onClick={() => window.oc.registro()}>Abrir relatório</button> : <button onClick={() => setErro('')}>Fechar</button>}
        {motor.ev === 'parado' && <button className="forte" onClick={() => window.oc.religar()}>Tentar de novo</button>}</div>}

      {['nova', 'baixando', 'instalando', 'falhou'].includes(nova.fase!) && <div className="novidade" role="status">
        <span>{nova.fase === 'nova' ? `Versão ${nova.versao} disponível. O programa fecha e abre sozinho.` : nova.fase === 'baixando' ? `Baixando a versão ${nova.versao}: ${nova.pct}%` : nova.fase === 'instalando' ? 'Instalando. O OC Stream já volta.' : 'O download parou. Confira a internet e tente de novo.'}</span>
        {(nova.fase === 'nova' || nova.fase === 'falhou') && <button className="forte" onClick={() => window.oc.atualizar()}>{nova.fase === 'nova' ? 'Atualizar agora' : 'Tentar de novo'}</button>}</div>}

      {aba === 'IA da câmera' && <PaginaCamera estado={pag} salvos={salvos} limpa={() => setSalvos(null)} />}
      <main hidden={aba === 'IA da câmera'} className={aba === 'Câmera' ? 'camera' : 'estudio'}>
      <section className="telas">
        <figure><figcaption><b>Horizontal</b><span className="m">YouTube, 1920 × 1080</span></figcaption>
          <div className="moldura h"><canvas ref={telas[0]} role="img" aria-label="Imagem horizontal" />{aba === 'Câmera' && <Rostos ia={ia} nivel={cfg.nivel} />}
            {pronto && !temImagem && <p>{!cfg.camera ? 'Escolha a câmera aqui embaixo' : semResposta ? 'A câmera não mandou imagem. Veja se ela está ligada e se o OBS ou o Streamlabs está aberto usando a placa.' : 'Abrindo a câmera…'}</p>}</div></figure>
        <figure><figcaption><b>Vertical</b><span className="m">Instagram</span></figcaption>
          <div className="moldura v"><canvas ref={telas[1]} role="img" aria-label="Imagem vertical, arraste para enquadrar" onPointerDown={pega} onPointerMove={move} onPointerUp={() => { arrasto.current = null; }} onPointerCancel={() => { arrasto.current = null; }} /></div></figure>
      </section>

      {aba === 'Câmera' ? <><div className="baixo"><Acompanhar ia={ia} cfg={cfg} muda={muda} /><Posicoes ptz={ptz} cfg={cfg} muda={muda} /></div><Controle ptz={ptz} cfg={cfg} muda={muda} /></> : <section className="paineis">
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
      </section>}
      </main>

      <footer className="m"><span>{Math.round(estado?.fps ?? 0)} quadros/s</span><span>Processador {(estado?.cpu ?? 0).toFixed(0)}%</span><span>Quadros atrasados: {estado?.perdidos ?? 0}</span><span className="direita">Versão {versao}{nova.fase === 'atual' ? ', atualizada' : ''}</span></footer>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
