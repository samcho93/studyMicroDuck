// Tiny build-time syntax highlighter (python / js / json / bash). Returns escaped HTML with <span class="t-*">.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const KW = {
  python: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield None True False',
  js: 'async await break case catch class const continue default delete do else export extends finally for from function if import in instanceof let new of return switch this throw try typeof var void while yield null undefined true false',
};
KW.javascript = KW.js;
const BUILTIN = 'print len range list dict str int float abs min max sum round enumerate zip sorted isinstance math np numpy console Math JSON'.split(' ');

export function highlight(code, lang) {
  const kw = KW[lang];
  if (!kw && lang !== 'json' && lang !== 'bash' && lang !== 'sh' && lang !== 'powershell') return esc(code);
  const kws = new Set((kw || 'true false null').split(' '));
  const comment = lang === 'python' || lang === 'bash' || lang === 'sh' || lang === 'powershell' ? '#' : '//';
  let out = '', i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    if (code.startsWith(comment, i) && lang !== 'json') {
      const j = code.indexOf('\n', i); const e = j < 0 ? n : j;
      out += `<span class="t-c">${esc(code.slice(i, e))}</span>`; i = e; continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const triple = lang === 'python' && code.startsWith(c.repeat(3), i);
      const q = triple ? c.repeat(3) : c;
      let j = i + q.length;
      while (j < n && !code.startsWith(q, j)) { if (code[j] === '\\') j++; if (!triple && code[j] === '\n' && c !== '`') break; j++; }
      j = Math.min(n, j + q.length);
      // python f-string / r-string prefix already emitted as identifier char; fine
      out += `<span class="t-s">${esc(code.slice(i, j))}</span>`; i = j; continue;
    }
    if (/[0-9]/.test(c) && !/[\w.]/.test(code[i - 1] || '')) {
      const m = code.slice(i).match(/^(0x[0-9a-fA-F]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?)/);
      out += `<span class="t-n">${m[0]}</span>`; i += m[0].length; continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = code.slice(i).match(/^[A-Za-z_$][\w$]*/)[0];
      if (kws.has(m)) out += `<span class="t-k">${m}</span>`;
      else if (BUILTIN.includes(m)) out += `<span class="t-b">${m}</span>`;
      else if (code[i + m.length] === '(') out += `<span class="t-f">${m}</span>`;
      else out += m;
      i += m.length; continue;
    }
    out += esc(c); i++;
  }
  return out;
}
