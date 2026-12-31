import { Children, Fragment, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist/index.css';
import './estilo.css';

type Aparelho = { id: string; nome: string };
type Fonte = { id: string; tipo: string; nome: string; alvo: string; texto?: string; volume?: number; mudo?: boolean };
type Caixa = { x: number; y: number; l: number; a: number };
type Item = Caixa & { f: string; oculta?: boolean };
type Cena = { id: string; nome: string; itens: Item[] }; // itens de baixo para cima
type Estudio = { fontes: Fonte[]; cenas: Cena[]; ar: string; previa: string };
type Layout = { baixo: number; topo: number[]; base: number[] };
type Config = { estudio: Estudio; layout: Layout; recorte: number; camIp: string; camPorta: number };
type Listas = { cameras: Aparelho[]; sons: Aparelho[]; telas: Aparelho[] };
type Ptz = { fase: string };
type Aviso = { ev: string; id?: string; msg?: string; cameras?: Aparelho[]; sons?: Aparelho[]; telas?: Aparelho[]; pico?: number; entrada?: number; fps?: number; cpu?: number; perdidos?: number; tamanhos?: Record<string, number>; fase?: string; versao?: string; pct?: number };
type Quadro = { tela: number; l: number; a: number; px: Uint8Array<ArrayBuffer> };
declare global {
  interface Window {
    oc: {
      inicio(): Promise<{ config: Config; motor: Aviso; aparelhos: Aviso | null; versao: string; atualizacao: Aviso; ptz: Ptz }>;
      muda(chave: keyof Config, valor: string | number | boolean | Layout): void;
      estudio(e: Estudio, suave?: boolean): void;
      escolheImagem(): Promise<string>;
      pagina(acao: string, area?: { x: number; y: number; width: number; height: number } | null): void;
      ptz(acao: string, ...a: (number | boolean)[]): void;
      listar(): void; religar(): void; atualizar(): void; registro(): void;
      aoAvisar(f: (m: Aviso) => void): () => void;
      aoVer(f: (q: Quadro) => void): () => void;
    };
  }
}

const TESTE = 'teste';

const lim = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const CHEIA: Caixa = { x: 0, y: 0, l: 1, a: 1 };
const TIPOS: { tipo: string; nome: string; caixa: Caixa }[] = [
  { tipo: 'camera', nome: 'Câmera', caixa: CHEIA }, { tipo: 'som', nome: 'Áudio', caixa: CHEIA },
  { tipo: 'tela', nome: 'Tela do computador', caixa: CHEIA }, { tipo: 'imagem', nome: 'Imagem', caixa: { x: 0.72, y: 0.06, l: 0.22, a: 0.22 } },
  { tipo: 'texto', nome: 'Texto', caixa: { x: 0.06, y: 0.76, l: 0.5, a: 0.14 } },
];
const DES: Record<string, string> = {
  mais: 'M12 5v14M5 12h14', menos: 'M5 12h14', sobe: 'M6 15l6-6 6 6', desce: 'M6 9l6 6 6-6', nome: 'M4 20h4L19 9l-4-4L4 16z', ajusta: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 5v6M9 13v6',
  olho: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6', fechado: 'M3 3l18 18M6 7c-2.600 2-4 5-4 5s4 7 10 7c1.700 0 3.200-.5 4.500-1.300M10 5.200A9 9 0 0112 5c6 0 10 7 10 7s-.8 1.500-2.300 3.100',
  som: 'M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 010 6M18.500 6.500a8 8 0 010 11', mudo: 'M4 9v6h4l5 4V5L8 9zM17 9.500l5 5M22 9.500l-5 5',
  camera: 'M3 7h12v10H3zM15 11l6-4v10l-6-4', tela: 'M3 5h18v11H3zM9 20h6M12 16v4', imagem: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6', texto: 'M5 6h14M12 6v13',
};
const Icone = ({ n }: { n: string }) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={DES[n]} /></svg>;
const Bt = ({ n, t, faz, off }: { n: string; t: string; faz: () => void; off?: boolean }) => <button className="ic" title={t} aria-label={t} disabled={off} onClick={faz}><Icone n={n} /></button>;

// A barra mostra o som e também é o volume: arraste o pino.
function Som({ f, muda }: { f: Fonte; muda: (m: Partial<Fonte>) => void }) {
  const barra = useRef<HTMLDivElement>(null), texto = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let ate = 0;
    return window.oc.aoAvisar((m) => {
      if (m.ev !== 'nivel' || m.id !== f.id || !barra.current || !texto.current) return;
      const db = Math.max(-60, m.pico ?? -100);
      if ((m.entrada ?? -100) > -0.5) ate = Date.now() + 1500;
      barra.current.style.transform = `scaleX(${(db + 60) / 60})`;
      barra.current.style.background = db > -3 ? '#ff4b45' : db > -9 ? '#ffb648' : '#43c47a';
      texto.current.textContent = Date.now() < ate ? 'estourando, baixe na mesa' : db <= -60 ? 'sem som' : `${Math.round(db)} dB`;
    });
  }, [f.id]);
  return <div className={f.mudo ? 'som mudo' : 'som'}><button className="ic" aria-pressed={!!f.mudo} aria-label={f.mudo ? 'Ativar o som' : 'Deixar mudo'} title={f.mudo ? 'Ativar o som' : 'Deixar mudo'} onClick={() => muda({ mudo: !f.mudo })}><Icone n={f.mudo ? 'mudo' : 'som'} /></button>
    <div className="somDir"><div className="linha entre"><span className="corta">{f.nome}</span><span className="m" ref={texto}>{f.alvo ? 'sem som' : 'escolha a entrada'}</span></div>
      <div className="trilho"><div ref={barra} className="nivel" /><input type="range" aria-label={`Volume de ${f.nome}`} min={0} max={1} step={0.005} value={f.volume ?? 1} onChange={(e) => muda({ volume: Number(e.target.value) })} /></div></div></div>;
}

// Colunas com divisórias que se arrastam. As partes são proporcionais à janela.
function Colunas({ partes, muda, children }: { partes: number[]; muda: (p: number[], fim: boolean) => void; children: ReactNode }) {
  const base = useRef<HTMLDivElement>(null), ini = useRef<{ x: number; p: number[] } | null>(null), ult = useRef(partes);
  ult.current = partes;
  const anda = (i: number, de: number[], px: number, fim: boolean) => {
    const total = de.reduce((a, b) => a + b, 0), porPx = total / (base.current!.clientWidth || 1), min = 120 * porPx, par = de[i] + de[i + 1];
    const v = lim(de[i] + px * porPx, Math.min(min, par / 2), Math.max(par - min, par / 2)), n = [...de];
    n[i] = v; n[i + 1] = par - v; muda(n, fim);
  };
  const filhos = Children.toArray(children);
  return <div className="colunas" ref={base}>{filhos.map((c, i) => <Fragment key={i}><div className="coluna" style={{ flexGrow: partes[i] ?? 1 }}>{c}</div>
    {i < filhos.length - 1 && <div className="div" role="separator" aria-orientation="vertical" aria-label="Arraste para mudar a largura" tabIndex={0}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); ini.current = { x: e.clientX, p: partes }; }}
      onPointerMove={(e) => { if (ini.current) anda(i, ini.current.p, e.clientX - ini.current.x, false); }}
      onLostPointerCapture={() => { if (ini.current) { ini.current = null; muda(ult.current, true); } }}
      onKeyDown={(e) => { const d = { ArrowLeft: -20, ArrowRight: 20 }[e.key]; if (d) { e.preventDefault(); anda(i, partes, d, true); } }} />}</Fragment>)}</div>;
}

function Janela({ titulo, fecha, children }: { titulo: string; fecha: () => void; children: ReactNode }) {
  const d = useRef<HTMLDialogElement>(null);
  useEffect(() => { d.current!.showModal(); }, []);
  return <dialog ref={d} aria-label={titulo} onClose={fecha} onClick={(e) => { if (e.target === e.currentTarget) fecha(); }}><div className="janela"><div className="linha entre"><h2>{titulo}</h2><button className="discreto" onClick={fecha}>Fechar</button></div>{children}</div></dialog>;
}

function Ajustes({ f, fontes, listas, muda, enche, fecha }: { f: Fonte; fontes: Fonte[]; listas: Listas; muda: (m: Partial<Fonte>) => void; enche: () => void; fecha: () => void }) {
  useEffect(() => { window.oc.listar(); }, []); // procura aparelho ligado agora há pouco
  const l = ({ camera: listas.cameras, som: listas.sons, tela: listas.telas } as Record<string, Aparelho[]>)[f.tipo];
  const usada = (id: string) => f.tipo !== 'tela' && fontes.find((o) => o.id !== f.id && o.tipo === f.tipo && o.alvo === id);
  return <Janela titulo={f.nome} fecha={fecha}>
    <label>Nome<input value={f.nome} maxLength={40} onChange={(e) => muda({ nome: e.target.value })} /></label>
    {l && <label>{f.tipo === 'camera' ? 'Câmera ou placa de captura' : f.tipo === 'som' ? 'Entrada de som' : 'Qual tela'}<select autoFocus value={f.alvo} onChange={(e) => muda({ alvo: e.target.value })}>
      <option value="">Escolher…</option>
      {l.map((a) => { const u = usada(a.id); return <option key={a.id} value={a.id} disabled={!!u}>{a.id === 'default' ? 'Entrada padrão do Windows' : a.nome}{u ? ` (já usada em ${u.nome})` : ''}</option>; })}
      {f.tipo !== 'tela' && <option value={TESTE}>{f.tipo === 'som' ? 'Som de teste' : 'Imagem de teste'}</option>}
      {f.alvo && f.alvo !== TESTE && !l.some((a) => a.id === f.alvo) && <option value={f.alvo}>Desconectada (a última usada)</option>}</select></label>}
    {f.tipo === 'texto' && <label>Texto<textarea autoFocus rows={3} value={f.texto ?? ''} onChange={(e) => muda({ texto: e.target.value })} /></label>}
    {f.tipo === 'imagem' && <div className="linha"><button onClick={async () => { const a = await window.oc.escolheImagem(); if (a) muda({ alvo: a }); }}>Escolher imagem</button><span className="m corta">{f.alvo.split('/').pop()}</span></div>}
    {f.tipo !== 'som' && f.tipo !== 'texto' && <button className="esq" onClick={enche}>Encher a tela</button>}
  </Janela>;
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

// 1 a 6: um toque vai para a posição; segurar grava a posição de agora por cima.
const SEGURAR = 900;
function Numero({ n, desligado }: { n: number; desligado: boolean }) {
  const [fase, setFase] = useState<'' | 'segurando' | 'gravou'>('');
  const t = useRef(0), gravou = useRef(false);
  const ini = () => { if (desligado || t.current) return; gravou.current = false; setFase('segurando'); t.current = window.setTimeout(() => { t.current = 0; gravou.current = true; window.oc.ptz('guarda', n); setFase('gravou'); setTimeout(() => setFase(''), 1400); }, SEGURAR); };
  const fim = () => { if (!t.current) return; clearTimeout(t.current); t.current = 0; setFase(''); };
  useEffect(() => fim, []);
  return <button className={`num ${fase}`} disabled={desligado} aria-label={`Posição ${n}. Segure para gravar a posição de agora`} title="Toque: ir. Segure: gravar a posição de agora."
    onPointerDown={(e) => { if (e.button === 0) ini(); }} onPointerUp={fim} onPointerLeave={fim} onPointerCancel={fim}
    onKeyDown={(e) => { if (e.key === 'Enter' && !e.repeat) ini(); }} onKeyUp={fim} onBlur={fim}
    onClick={() => { if (gravou.current) { gravou.current = false; return; } window.oc.ptz('vai', n); }}>{fase === 'gravou' ? 'Gravou' : n}</button>;
}

function Controle({ ptz, cfg, muda }: { ptz: Ptz; cfg: Config; muda: (k: 'camIp' | 'camPorta', v: never) => void }) {
  const [ajuste, setAjuste] = useState(false), [ip, setIp] = useState(cfg.camIp), [porta, setPorta] = useState(String(cfg.camPorta));
  const oc = window.oc, off = ptz.fase !== 'ligada', para = () => oc.ptz('move', 0, 0, 0, 1);
  const valido = /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split('.').every((n) => Number(n) < 256) && Number(porta) > 0 && Number(porta) < 65536;
  const estado = ({ ligada: 'Conectada', semResposta: 'Sem resposta', procurando: 'Procurando…' } as Record<string, string>)[ptz.fase] ?? 'Desligada';
  return <div className="g">
    <div className="linha entre topo"><h2>Mover a câmera</h2><button className="discreto linha" onClick={() => setAjuste(!ajuste)}><span className={`ponto ${ptz.fase === 'ligada' ? 'ok' : ptz.fase === 'semResposta' ? 'ruim' : ''}`} />{ajuste ? 'Fechar' : estado}</button></div>
    {ajuste ? <form className="ajuste" onSubmit={(e) => { e.preventDefault(); if (!valido) return; if (Number(porta) !== cfg.camPorta || ip === cfg.camIp) muda('camPorta', Number(porta) as never); if (ip !== cfg.camIp) muda('camIp', ip as never); setAjuste(false); }}>
      <label>Endereço<input value={ip} onChange={(e) => setIp(e.target.value.trim())} /></label><label>Porta<input value={porta} onChange={(e) => setPorta(e.target.value.trim())} /></label><button disabled={!valido}>Conectar</button></form>
    : <div className="caixaMover"><div className="mover"><Alavanca nome="Mover a câmera, arraste ou use as setas" desligado={off} mexe={(x, y) => oc.ptz('move', x, y, 0, 3)} solta={para} />
      <Alavanca so="y" nome="Zoom, arraste para cima ou para baixo" desligado={off} mexe={(_x, y) => oc.ptz('move', 0, 0, -y, 3)} solta={para} />
      <div className="numeros">{[1, 2, 3, 4, 5, 6].map((n) => <Numero key={n} n={n} desligado={off} />)}</div></div></div>}
  </div>;
}

function PaginaCamera({ fase }: { fase: string }) {
  const lugar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const manda = () => { const r = lugar.current?.getBoundingClientRect(); if (r) window.oc.pagina('area', { x: r.x, y: r.y, width: r.width, height: r.height }); };
    const o = new ResizeObserver(manda);
    o.observe(lugar.current!); window.addEventListener('resize', manda); manda();
    return () => { o.disconnect(); window.removeEventListener('resize', manda); window.oc.pagina('area', null); };
  }, []);
  return <div ref={lugar} className="lugar">{fase === 'erro' ? <div className="erroPagina"><span>A página da câmera não abriu. Confira o cabo de rede.</span><button onClick={() => window.oc.pagina('recarrega')}>Tentar de novo</button></div> : fase === 'aberta' ? '' : 'Abrindo a página da câmera…'}</div>;
}

function App() {
  const [pag, setPag] = useState<Aviso>({ ev: 'pagina', fase: 'fechada' });
  const [aba, setAba] = useState('Estúdio');
  const [ptz, setPtz] = useState<Ptz>({ fase: 'procurando' });
  const [cfg, setCfg] = useState<Config | null>(null);
  const [motor, setMotor] = useState<Aviso>({ ev: 'ligando' });
  const [listas, setListas] = useState<Listas>({ cameras: [], sons: [], telas: [] });
  const [estado, setEstado] = useState<Aviso | null>(null);
  const [erro, setErro] = useState('');
  const [versao, setVersao] = useState('');
  const [nova, setNova] = useState<Aviso>({ ev: 'atualizacao', fase: 'procurando' });
  const [sel, setSel] = useState('');
  const [aberto, setAberto] = useState(''); // '', 'mais' ou a fonte em ajuste
  const [renomeia, setRenomeia] = useState('');
  const telas = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const arrasto = useRef<{ x: number; r: number } | null>(null);
  const caixa = useRef<{ x: number; y: number; i: Item; cresce: boolean } | null>(null);
  const atual = useRef<Config | null>(null);
  atual.current = cfg;

  useEffect(() => {
    const guarda = (m: Aviso) => setListas({ cameras: m.cameras ?? [], sons: m.sons ?? [], telas: m.telas ?? [] });
    const tira = window.oc.aoAvisar((m) => {
      if (m.ev === 'nivel') return;
      if (m.ev === 'aparelhos') guarda(m);
      else if (m.ev === 'estado') setEstado(m);
      else if (m.ev === 'erro') setErro(m.msg ?? '');
      else if (m.ev === 'atualizacao') setNova(m);
      else if (m.ev === 'pagina') setPag(m);
      else if (m.ev === 'camera') setPtz(m as unknown as Ptz);
      else { setMotor(m); if (m.ev === 'pronto') setErro(''); }
    });
    window.oc.inicio().then((i) => { setCfg(i.config); setMotor(i.motor); setVersao(i.versao); setNova(i.atualizacao); setPtz(i.ptz); if (i.aparelhos) guarda(i.aparelhos); });
    return tira;
  }, []);

  useEffect(() => window.oc.aoVer((q) => {
    const c = telas[q.tela]?.current;
    if (!c) return;
    if (c.width !== q.l || c.height !== q.a) { c.width = q.l; c.height = q.a; }
    c.getContext('2d', { alpha: false })!.putImageData(new ImageData(new Uint8ClampedArray(q.px.buffer, q.px.byteOffset, q.px.byteLength), q.l, q.a), 0, 0);
  }), []);

  if (!cfg) return null;
  const muda = <K extends 'layout' | 'recorte' | 'camIp' | 'camPorta'>(k: K, v: Config[K], grava = true) => { setCfg((c) => c && { ...c, [k]: v }); if (grava) window.oc.muda(k, v); };
  const est = cfg.estudio, cena = est.cenas.find((c) => c.id === est.previa) ?? est.cenas[0];
  // Parte sempre do mais novo: arrastar gera pedidos mais rápido do que a tela redesenha.
  const poe = (faz: (e: Estudio) => Estudio, suave = false) => {
    const n = { ...atual.current!, estudio: faz(atual.current!.estudio) };
    atual.current = n; setCfg(n); window.oc.estudio(n.estudio, suave);
  };
  const naCena = (faz: (i: Item[]) => Item[]) => poe((e) => {
    const cenas = e.cenas.map((c) => c.id === e.previa ? { ...c, itens: faz(c.itens) } : c), usadas = new Set(cenas.flatMap((c) => c.itens.map((i) => i.f)));
    return { ...e, cenas, fontes: e.fontes.filter((f) => usadas.has(f.id)) };
  });
  const mudaFonte = (id: string, m: Partial<Fonte>) => poe((e) => ({ ...e, fontes: e.fontes.map((f) => f.id === id ? { ...f, ...m } : f) }));
  const mudaItem = (id: string, m: Partial<Item>) => naCena((l) => l.map((i) => i.f === id ? { ...i, ...m } : i));
  const move = <T,>(l: T[], i: number, d: number) => { const n = [...l], j = i + d; if (j >= 0 && j < n.length) [n[i], n[j]] = [n[j], n[i]]; return n; };
  const novoId = (p: string, l: { id: string }[]) => { let n = 1; while (l.some((o) => o.id === p + n)) n++; return p + n; };
  const corta = (suave: boolean) => { if (est.ar !== est.previa) poe((e) => ({ ...e, ar: e.previa, previa: e.ar }), suave); };
  const novaCena = () => {
    const id = novoId('c', est.cenas);
    // Já nasce com o áudio da cena atual, para o culto não ficar mudo na troca.
    poe((e) => ({ ...e, previa: id, cenas: [...e.cenas, { id, nome: `Cena ${e.cenas.length + 1}`, itens: cena.itens.filter((i) => e.fontes.find((f) => f.id === i.f)?.tipo === 'som') }] }));
    setSel(''); setRenomeia(id);
  };
  const tiraCena = () => { if (est.cenas.length > 1 && cena.id !== est.ar) poe((e) => { const cenas = e.cenas.filter((c) => c.id !== cena.id), u = new Set(cenas.flatMap((c) => c.itens.map((i) => i.f))); return { ...e, cenas, previa: e.ar, fontes: e.fontes.filter((f) => u.has(f.id)) }; }); };
  const cria = (t: typeof TIPOS[number]) => {
    const id = novoId('f', est.fontes), n = est.fontes.filter((f) => f.tipo === t.tipo).length;
    poe((e) => ({ ...e, fontes: [...e.fontes, { id, tipo: t.tipo, nome: n ? `${t.nome} ${n + 1}` : t.nome, alvo: '', ...(t.tipo === 'som' ? { volume: 1, mudo: false } : t.tipo === 'texto' ? { texto: 'Digite aqui' } : {}) }], cenas: e.cenas.map((c) => c.id === e.previa ? { ...c, itens: [...c.itens, { f: id, ...t.caixa }] } : c) }));
    setSel(id); setAberto(id);
  };
  const fonte = (id: string) => est.fontes.find((f) => f.id === id);
  const pronto = motor.ev === 'pronto';
  const selItem = cena.itens.find((i) => i.f === sel), selI = cena.itens.findIndex((i) => i.f === sel), cenaI = est.cenas.indexOf(cena);
  const doAr = est.cenas.find((c) => c.id === est.ar)?.itens ?? [];
  const sons = est.fontes.filter((f) => f.tipo === 'som' && [...doAr, ...cena.itens].some((i) => i.f === f.id));
  const camDaCena = cena.itens.map((i) => fonte(i.f)).find((f) => f?.tipo === 'camera'), semImagem = camDaCena && !estado?.tamanhos?.[camDaCena.id];
  const cheia = (i: Item) => i.l > 0.99 && i.a > 0.99;

  const pega = (e: PointerEvent<HTMLCanvasElement>) => { e.currentTarget.setPointerCapture(e.pointerId); arrasto.current = { x: e.clientX, r: cfg.recorte }; };
  const desliza = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!arrasto.current) return;
    const sobra = e.currentTarget.clientHeight * 16 / 9 - e.currentTarget.clientWidth;
    if (sobra > 0) muda('recorte', lim(arrasto.current.r - (e.clientX - arrasto.current.x) / sobra, 0, 1));
  };
  // Prévia: clique escolhe a fonte; a escolhida se arrasta, e o canto muda o tamanho.
  const toca = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), x = (e.clientX - r.x) / r.width, y = (e.clientY - r.y) / r.height;
    const canto = (e.target as HTMLElement).className === 'canto';
    const em = canto ? selItem : [...cena.itens].reverse().find((i) => !i.oculta && fonte(i.f)?.tipo !== 'som' && x >= i.x && x <= i.x + i.l && y >= i.y && y <= i.y + i.a);
    setSel(em?.f ?? '');
    if (!em || (!canto && (em.f !== sel || cheia(em)))) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    caixa.current = { x, y, i: em, cresce: canto };
  };
  const arrasta = (e: PointerEvent<HTMLDivElement>) => {
    const c = caixa.current;
    if (!c) return;
    const r = e.currentTarget.getBoundingClientRect(), dx = (e.clientX - r.x) / r.width - c.x, dy = (e.clientY - r.y) / r.height - c.y;
    if (c.cresce) { const k = Math.max(0.05 / c.i.l, (c.i.l + dx) / c.i.l); mudaItem(c.i.f, { l: c.i.l * k, a: c.i.a * k }); return; }
    const gruda = (v: number, t: number) => [0, 1 - t, (1 - t) / 2].find((a) => Math.abs(v - a) < 0.012) ?? v;
    mudaItem(c.i.f, { x: gruda(c.i.x + dx, c.i.l), y: gruda(c.i.y + dy, c.i.a) });
  };
  const altura = (v: number) => Math.round(lim(v, 170, Math.max(170, window.innerHeight - 300)));
  const teclaAltura = (e: KeyboardEvent) => { const d = { ArrowUp: 20, ArrowDown: -20 }[e.key]; if (d) { e.preventDefault(); muda('layout', { ...cfg.layout, baixo: altura(cfg.layout.baixo + d) }); } };

  return (
    <div className="app">
      <header><h1>OC Stream</h1><nav>{['Estúdio', 'IA da câmera'].map((n) => <button key={n} aria-current={aba === n ? 'page' : undefined} onClick={() => setAba(n)}>{n}</button>)}</nav>
        <span className="direita linha m"><span>Ainda não transmite nem grava</span><span title={`${Math.round(estado?.fps ?? 0)} quadros por segundo, ${estado?.perdidos ?? 0} atrasados`} className="linha"><span className={`ponto ${pronto ? 'ok' : motor.ev === 'parado' ? 'ruim' : ''}`} />{pronto ? `Processador ${(estado?.cpu ?? 0).toFixed(0)}%` : motor.ev === 'parado' ? 'Motor parado' : 'Ligando…'}</span><span>{versao}</span>
          {nova.fase === 'nova' || nova.fase === 'falhou' ? <button className="forte" title="O programa fecha e abre sozinho" onClick={() => window.oc.atualizar()}>{nova.fase === 'nova' ? `Atualizar para a ${nova.versao}` : 'Atualização falhou, tentar de novo'}</button> : nova.fase === 'baixando' ? <b>Baixando {nova.pct}%</b> : nova.fase === 'instalando' && <b>Instalando…</b>}</span>
      </header>

      {(motor.ev === 'parado' || erro) && <div className="alerta" role="alert"><span>{motor.ev === 'parado' ? motor.msg : erro}</span>
        {motor.ev === 'parado' ? <button onClick={() => window.oc.registro()}>Abrir relatório</button> : <button onClick={() => setErro('')}>Fechar</button>}
        {motor.ev === 'parado' && <button className="forte" onClick={() => window.oc.religar()}>Tentar de novo</button>}</div>}

      {aba === 'IA da câmera' && <PaginaCamera fase={pag.fase!} />}
      <main hidden={aba !== 'Estúdio'}>
        <section className="cima"><Colunas partes={cfg.layout.topo} muda={(topo, fim) => muda('layout', { ...cfg.layout, topo }, fim)}>
          <figure><figcaption><span className="corta">Prévia: {cena.nome}</span></figcaption><div className="vaga"><div className="moldura h" onPointerDown={toca} onPointerMove={arrasta} onLostPointerCapture={() => { caixa.current = null; }}>
            <canvas ref={telas[2]} role="img" aria-label="Prévia da próxima cena" />
            {pronto && semImagem && <p>{camDaCena.alvo ? 'Esperando a imagem da câmera. Se o OBS ou o Streamlabs estiver aberto, feche.' : <button onPointerDown={(e) => e.stopPropagation()} onClick={() => setAberto(camDaCena.id)}>Escolher a câmera</button>}</p>}
            {pronto && !cena.itens.some((i) => fonte(i.f)?.tipo !== 'som') && <p><button onPointerDown={(e) => e.stopPropagation()} onClick={() => setAberto('mais')}>Adicionar fonte</button></p>}
            {selItem && fonte(sel)?.tipo !== 'som' && !selItem.oculta && <div className="caixa" style={{ left: `${selItem.x * 100}%`, top: `${selItem.y * 100}%`, width: `${selItem.l * 100}%`, height: `${selItem.a * 100}%` }}><i className="canto" /></div>}</div></div></figure>
          <figure><figcaption><span className="corta vivo">No ar: {est.cenas.find((c) => c.id === est.ar)?.nome}</span><span className="linha cortes"><button className="forte" disabled={est.ar === est.previa} onClick={() => corta(false)}>Cortar</button><button disabled={est.ar === est.previa} onClick={() => corta(true)}>Suave</button></span></figcaption>
            <div className="vaga"><div className="moldura h"><canvas ref={telas[0]} role="img" aria-label="Imagem no ar, horizontal" /></div></div></figure>
          <figure><figcaption><span className="corta">Vertical no ar</span></figcaption><div className="vaga"><div className="moldura v"><canvas ref={telas[1]} role="img" title="Arraste para enquadrar" aria-label="Imagem vertical, arraste para enquadrar" onPointerDown={pega} onPointerMove={desliza} onLostPointerCapture={() => { arrasto.current = null; }} /></div></div></figure>
        </Colunas></section>

        <div className="div deitada" role="separator" aria-orientation="horizontal" aria-label="Arraste para mudar a altura" tabIndex={0} onKeyDown={teclaAltura}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) muda('layout', { ...cfg.layout, baixo: altura(e.currentTarget.parentElement!.getBoundingClientRect().bottom - e.clientY - 5) }, false); }}
          onLostPointerCapture={() => window.oc.muda('layout', atual.current!.layout)} />

        <section className="baixo" style={{ height: cfg.layout.baixo }}><Colunas partes={cfg.layout.base} muda={(base, fim) => muda('layout', { ...cfg.layout, base }, fim)}>
          <div className="g"><div className="topo linha"><h2>Cenas</h2></div>
            <ul>{est.cenas.map((c) => <li key={c.id} className={`${c.id === cena.id ? 'sel' : ''} ${c.id === est.ar ? 'ar' : ''}`}>{renomeia === c.id
              ? <input autoFocus aria-label="Nome da cena" defaultValue={c.nome} maxLength={40} onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} onBlur={(e) => { const n = e.target.value.trim(); setRenomeia(''); if (n) poe((x) => ({ ...x, cenas: x.cenas.map((o) => o.id === c.id ? { ...o, nome: n } : o) })); }} />
              : <button className="nome" title="Um clique: prévia. Dois cliques: no ar." aria-pressed={c.id === cena.id} onClick={() => { setSel(''); poe((e) => ({ ...e, previa: c.id })); }} onDoubleClick={() => poe((e) => e.ar === c.id ? e : { ...e, ar: c.id, previa: e.ar })}><span className="corta">{c.nome}</span></button>}</li>)}</ul>
            <div className="barraIc"><Bt n="mais" t="Nova cena" faz={novaCena} /><Bt n="menos" t={cena.id === est.ar ? 'A cena que está no ar não pode ser apagada' : 'Apagar a cena'} off={est.cenas.length < 2 || cena.id === est.ar} faz={tiraCena} /><Bt n="nome" t="Mudar o nome" faz={() => setRenomeia(cena.id)} /><span className="direita" />
              <Bt n="sobe" t="Subir" off={cenaI < 1} faz={() => poe((e) => ({ ...e, cenas: move(e.cenas, cenaI, -1) }))} /><Bt n="desce" t="Descer" off={cenaI >= est.cenas.length - 1} faz={() => poe((e) => ({ ...e, cenas: move(e.cenas, cenaI, 1) }))} /></div></div>
          <div className="g"><div className="topo linha"><h2 className="corta">Fontes de {cena.nome}</h2></div>
            <ul>{[...cena.itens].reverse().map((i) => { const f = fonte(i.f); return f && <li key={i.f} className={i.f === sel ? 'sel' : ''}><button className="nome" aria-pressed={i.f === sel} onClick={() => setSel(i.f)} onDoubleClick={() => setAberto(i.f)}><Icone n={f.tipo} /><span className="corta">{f.nome}</span></button><Bt n={i.oculta ? 'fechado' : 'olho'} t={i.oculta ? 'Mostrar' : 'Esconder'} faz={() => mudaItem(i.f, { oculta: !i.oculta })} /></li>; })}</ul>
            <div className="barraIc"><Bt n="mais" t="Adicionar fonte" faz={() => setAberto('mais')} /><Bt n="menos" t="Tirar da cena" off={!selItem} faz={() => { naCena((l) => l.filter((i) => i.f !== sel)); setSel(''); }} /><Bt n="ajusta" t="Escolher aparelho e ajustar" off={!selItem} faz={() => setAberto(sel)} /><span className="direita" />
              <Bt n="sobe" t="Trazer para a frente" off={selI < 0 || selI === cena.itens.length - 1} faz={() => naCena((l) => move(l, selI, 1))} /><Bt n="desce" t="Levar para trás" off={selI < 1} faz={() => naCena((l) => move(l, selI, -1))} /></div></div>
          <div className="g"><div className="topo linha"><h2>Áudio</h2></div><div className="sons">{sons.map((f) => <Som key={f.id + f.alvo} f={f} muda={(m) => mudaFonte(f.id, m)} />)}{!sons.length && <span className="m">Nenhum áudio nesta cena.</span>}</div></div>
          <Controle ptz={ptz} cfg={cfg} muda={muda} />
        </Colunas></section>
      </main>

      {aberto === 'mais' && <Janela titulo="Adicionar fonte" fecha={() => setAberto('')}>
        <div className="tipos">{TIPOS.map((t) => <button key={t.tipo} onClick={() => cria(t)}><Icone n={t.tipo} />{t.nome}</button>)}</div>
        {est.fontes.some((f) => !cena.itens.some((i) => i.f === f.id)) && <><h2>Já criadas em outras cenas</h2><div className="tipos">{est.fontes.filter((f) => !cena.itens.some((i) => i.f === f.id)).map((f) => <button key={f.id} onClick={() => { naCena((l) => { const n = { f: f.id, ...TIPOS.find((t) => t.tipo === f.tipo)!.caixa }; return f.tipo === 'camera' ? [n, ...l] : [...l, n]; }); setSel(f.id); setAberto(''); }}><Icone n={f.tipo} /><span className="corta">{f.nome}</span></button>)}</div></>}</Janela>}
      {aberto && aberto !== 'mais' && fonte(aberto) && <Ajustes key={aberto} f={fonte(aberto)!} fontes={est.fontes} listas={listas} muda={(m) => mudaFonte(aberto, m)} enche={() => mudaItem(aberto, CHEIA)} fecha={() => setAberto('')} />}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
