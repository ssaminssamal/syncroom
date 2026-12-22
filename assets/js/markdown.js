// ═══════════════════════════════════════════════════════════
//  Tiny, safe markdown renderer (escape first, no raw HTML)
// ═══════════════════════════════════════════════════════════
export function escapeHtml(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeReg(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function inline(text, memberNames) {
  let t = text;
  // inline code first → keep placeholders
  const codes = [];
  t = t.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0001C${codes.length - 1}\u0001`; });
  // links [label](url) — http(s) only
  t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    return `<a href="${url.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  // bold, italic
  t = t.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[\s(])\*([^*\n]+?)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');
  t = t.replace(/(^|[\s(])_([^_\n]+?)_(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');
  // @mentions
  if (memberNames && memberNames.length) {
    const names = [...memberNames].sort((a, b) => b.length - a.length).map(escapeReg);
    const re = new RegExp(`@(${names.join('|')}|모두|전원)(?![가-힣A-Za-z0-9_])`, 'g');
    t = t.replace(re, '<span class="mention">@$1</span>');
  }
  // restore code
  t = t.replace(/\u0001C(\d+)\u0001/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  return t;
}

export function renderMarkdown(src = '', opts = {}) {
  const memberNames = opts.memberNames || [];
  let text = String(src).replace(/\r\n?/g, '\n');

  // fenced code blocks
  const blocks = [];
  text = text.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    blocks.push(code.replace(/\n$/, ''));
    return `\u0002CODE${blocks.length - 1}\u0002`;
  });

  const lines = escapeHtml(text).split('\n');
  const out = [];
  let i = 0;
  const listRe = /^\s*[-*•]\s+(.*)$/;
  const olRe = /^\s*(\d{1,2})[.)]\s+(.*)$/;

  while (i < lines.length) {
    const line = lines[i];

    // code placeholder
    const cm = line.match(/^\u0002CODE(\d+)\u0002\s*$/);
    if (cm) {
      out.push(`<pre><code>${escapeHtml(blocks[Number(cm[1])])}</code></pre>`);
      i++; continue;
    }
    if (!line.trim()) { i++; continue; }

    // heading
    const hm = line.match(/^(#{1,4})\s+(.*)$/);
    if (hm) {
      const level = hm[1].length;
      out.push(`<h${level}>${inline(hm[2], memberNames)}</h${level}>`);
      i++; continue;
    }
    // hr
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

    // blockquote (group)
    if (/^&gt;\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^&gt;\s?/.test(lines[i])) { buf.push(lines[i].replace(/^&gt;\s?/, '')); i++; }
      out.push(`<blockquote>${inline(buf.join('<br>'), memberNames)}</blockquote>`);
      continue;
    }

    // unordered list (group)
    if (listRe.test(line)) {
      const items = [];
      while (i < lines.length && listRe.test(lines[i])) {
        let item = lines[i].match(listRe)[1];
        i++;
        // lazy continuation
        while (i < lines.length && lines[i].trim() && !listRe.test(lines[i]) && !olRe.test(lines[i]) && !/^(#{1,4})\s+/.test(lines[i]) && !/^&gt;/.test(lines[i]) && !/^\u0002CODE/.test(lines[i])) {
          item += '\n' + lines[i]; i++;
        }
        items.push(`<li>${inline(item, memberNames).replace(/\n/g, '<br>')}</li>`);
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // ordered list (group)
    if (olRe.test(line)) {
      const items = [];
      while (i < lines.length && olRe.test(lines[i])) {
        let item = lines[i].match(olRe)[2];
        i++;
        while (i < lines.length && lines[i].trim() && !olRe.test(lines[i]) && !listRe.test(lines[i]) && !/^(#{1,4})\s+/.test(lines[i]) && !/^&gt;/.test(lines[i]) && !/^\u0002CODE/.test(lines[i])) {
          item += '\n' + lines[i]; i++;
        }
        items.push(`<li>${inline(item, memberNames).replace(/\n/g, '<br>')}</li>`);
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // paragraph (collect consecutive plain lines)
    const para = [];
    while (i < lines.length && lines[i].trim() &&
      !/^(#{1,4})\s+/.test(lines[i]) && !listRe.test(lines[i]) && !olRe.test(lines[i]) &&
      !/^&gt;\s?/.test(lines[i]) && !/^\u0002CODE/.test(lines[i]) && !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i])) {
      para.push(lines[i]); i++;
    }
    if (para.length) out.push(`<p>${inline(para.join('<br>'), memberNames)}</p>`);
  }
  return out.join('\n');
}

// Strip markdown for previews (quotes, room list snippets)
export function stripMd(s = '') {
  return String(s)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_~]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
