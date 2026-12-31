// Tira do texto o que identifica ou dá acesso: senhas, usuários, tokens, sessões.
const NOMES = '[\\w-]*(?:pass|pwd|senha|token|auth(?!o)|session|sess_?id|user|login|secret|cookie|nonce|digest|key)[\\w-]*';
const regras = [
  [new RegExp(`("${NOMES}"\\s*:\\s*)("(?:[^"\\\\]|\\\\.)*"|[^,}\\]\\s]+)`, 'gi'), '$1"***"'],
  [new RegExp(`(\\\\"${NOMES}\\\\"\\s*:\\s*)(\\\\".*?\\\\"|[^,}\\]\\s]+)`, 'gi'), '$1***'],
  [new RegExp(`([?&;\\s]|^)(${NOMES}=)[^&;\\s|]*`, 'gi'), '$1$2***'],
  [new RegExp(`(<(${NOMES})>)[^<]*`, 'gi'), '$1***'],
  [/\/\/[^/@\s]+@/g, '//***@'],
  [/\b(Basic|Bearer|Digest)\s+[\w+/=.,"-]+/gi, '$1 ***'],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '***'],
];
module.exports = { esconde: (t) => regras.reduce((s, [r, por]) => s.replace(r, por), String(t)) };
