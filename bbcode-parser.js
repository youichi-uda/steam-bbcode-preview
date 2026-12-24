/**
 * Steam BBCode Parser
 * Converts Steam-flavored BBCode to HTML with XSS protection.
 */
const SteamBBCode = (() => {
  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Finished pieces of HTML are swapped for \x00n\x00 markers until the end, so that
  // later steps cannot change them. parse() removes \x00 from the input first.
  function stash(blocks, html) {
    blocks.push(html);
    return `\x00${blocks.length - 1}\x00`;
  }

  function restore(html, blocks) {
    return html.replace(/\x00(\d+)\x00/g, (_, i) => blocks[i]);
  }

  // Extract [noparse] blocks before processing
  function extractNoparse(text) {
    const blocks = [];
    const replaced = text.replace(/\[noparse\]([\s\S]*?)\[\/noparse\]/gi, (_, content) => {
      return stash(blocks, escapeHtml(content));
    });
    return { text: replaced, blocks };
  }

  // Only allow CSS named colors and hex values. Blocks attribute/style injection.
  const COLOR_HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  const COLOR_NAME = /^[a-z]+$/i;

  function sanitizeColor(value) {
    // Quotes are already escaped to &quot; at this point
    const trimmed = value.trim().replace(/^&quot;([\s\S]*)&quot;$/, '$1').trim();
    if (COLOR_HEX.test(trimmed) || COLOR_NAME.test(trimmed)) {
      return trimmed;
    }
    return null;
  }

  // [color=red]text[/color], [color=#DB7900]text[/color], nesting allowed.
  // An invalid color keeps the text and drops the tag; an unpaired tag stays as text.
  function parseColors(html) {
    const out = [];
    const open = [];
    let last = 0;
    for (const match of html.matchAll(/\[color=([^\[\]]*)\]|\[\/color\]/gi)) {
      out.push(html.slice(last, match.index));
      last = match.index + match[0].length;
      if (match[1] !== undefined) {
        open.push({ index: out.length, value: match[1] });
        out.push(match[0]);
      } else if (open.length > 0) {
        const tag = open.pop();
        const color = sanitizeColor(tag.value);
        out[tag.index] = color ? `<span style="color:${color}">` : '';
        out.push(color ? '</span>' : '');
      } else {
        out.push(match[0]);
      }
    }
    out.push(html.slice(last));
    return out.join('');
  }

  // Returns an address that is safe inside a quoted attribute. The value is escaped
  // text, but earlier steps may already have put tags or markers into it.
  function sanitizeUrl(value, blocks) {
    const url = restore(value, blocks).replace(/<[^>]*>/g, '').trim();
    // Browsers ignore control characters and spaces before the scheme, and line breaks
    // and tabs inside it
    const scheme = url.replace(/[\x00-\x20]/g, '');
    if (/^(javascript|data|vbscript):/i.test(scheme)) {
      return '#';
    }
    return url;
  }

  function parseLists(html) {
    // Process [olist] → <ol>
    html = html.replace(/\[olist\]([\s\S]*?)\[\/olist\]/gi, (_, content) => {
      const items = content
        .split(/\[\*\]/)
        .filter(item => item.trim() !== '')
        .map(item => `<li>${item.trim()}</li>`)
        .join('');
      return `<ol>${items}</ol>`;
    });

    // Process [list] → <ul>
    html = html.replace(/\[list\]([\s\S]*?)\[\/list\]/gi, (_, content) => {
      const items = content
        .split(/\[\*\]/)
        .filter(item => item.trim() !== '')
        .map(item => `<li>${item.trim()}</li>`)
        .join('');
      return `<ul>${items}</ul>`;
    });

    return html;
  }

  function parseTables(html) {
    html = html.replace(/\[table\]([\s\S]*?)\[\/table\]/gi, (_, content) => {
      let inner = content;
      inner = inner.replace(/\[tr\]([\s\S]*?)\[\/tr\]/gi, (_, row) => {
        let cells = row;
        cells = cells.replace(/\[th\]([\s\S]*?)\[\/th\]/gi, (_, c) => `<th>${c.trim()}</th>`);
        cells = cells.replace(/\[td\]([\s\S]*?)\[\/td\]/gi, (_, c) => `<td>${c.trim()}</td>`);
        return `<tr>${cells}</tr>`;
      });
      return `<table>${inner}</table>`;
    });
    return html;
  }

  function parse(bbcode) {
    if (!bbcode) return '';

    // 1. Extract noparse blocks
    const { text, blocks } = extractNoparse(bbcode.replace(/\x00/g, ''));
    const link = (url) =>
      stash(blocks, `<a href="${sanitizeUrl(url, blocks)}" target="_blank" rel="noopener noreferrer">`);

    // 2. HTML-escape everything (XSS protection)
    let html = escapeHtml(text);

    // 3. Simple tag replacements
    const simpleTags = [
      [/\[b\]([\s\S]*?)\[\/b\]/gi, '<b>$1</b>'],
      [/\[i\]([\s\S]*?)\[\/i\]/gi, '<i>$1</i>'],
      [/\[u\]([\s\S]*?)\[\/u\]/gi, '<u>$1</u>'],
      [/\[strike\]([\s\S]*?)\[\/strike\]/gi, '<del>$1</del>'],
      [/\[h1\]([\s\S]*?)\[\/h1\]/gi, '<h1>$1</h1>'],
      [/\[h2\]([\s\S]*?)\[\/h2\]/gi, '<h2>$1</h2>'],
      [/\[h3\]([\s\S]*?)\[\/h3\]/gi, '<h3>$1</h3>'],
      [/\[code\]([\s\S]*?)\[\/code\]/gi, '<pre><code>$1</code></pre>'],
      [/\[hr\]\[\/hr\]/gi, '<hr>'],
      [/\[hr\]/gi, '<hr>'],
    ];

    for (const [pattern, replacement] of simpleTags) {
      html = html.replace(pattern, replacement);
    }

    // 4. Color tags
    html = parseColors(html);

    // 5. URL tags
    // [url=http://...]text[/url]
    html = html.replace(/\[url=(&quot;|&#039;)?([\s\S]*?)\1?\]([\s\S]*?)\[\/url\]/gi, (_, _q, url, text) => {
      return `${link(url)}${text}</a>`;
    });
    // [url]http://...[/url]
    html = html.replace(/\[url\]([\s\S]*?)\[\/url\]/gi, (_, url) => {
      return `${link(url)}${url}</a>`;
    });

    // 6. Quote
    html = html.replace(/\[quote=([\s\S]*?)\]([\s\S]*?)\[\/quote\]/gi, (_, author, content) => {
      return `<blockquote><div class="quote-author">${author} said:</div>${content}</blockquote>`;
    });
    html = html.replace(/\[quote\]([\s\S]*?)\[\/quote\]/gi, (_, content) => {
      return `<blockquote>${content}</blockquote>`;
    });

    // 7. Spoiler
    html = html.replace(/\[spoiler\]([\s\S]*?)\[\/spoiler\]/gi, (_, content) => {
      return `<span class="spoiler">${content}</span>`;
    });

    // 8. Image
    html = html.replace(/\[img\]([\s\S]*?)\[\/img\]/gi, (_, src) => {
      return stash(blocks, `<img src="${sanitizeUrl(src, blocks)}" alt="user image" loading="lazy">`);
    });

    // 9. Lists
    html = parseLists(html);

    // 10. Tables
    html = parseTables(html);

    // 11. Convert newlines to <br> (but not inside pre/code)
    html = convertNewlines(html);

    // 12. Restore noparse blocks, links and images
    html = restore(html, blocks);

    return html;
  }

  function convertNewlines(html) {
    // Split by <pre>...</pre> and only convert newlines outside pre blocks
    const parts = html.split(/(<pre[\s\S]*?<\/pre>)/gi);
    return parts.map((part, i) => {
      if (i % 2 === 1) return part; // Inside <pre>, keep as-is
      let result = part.replace(/\n/g, '<br>');
      // Remove <br> inside table/list structure (between tags like <table><br><tr>)
      result = result.replace(/(<table>)(\s*<br>\s*)*/gi, '$1');
      result = result.replace(/(\s*<br>\s*)*(<\/table>)/gi, '$2');
      result = result.replace(/(<tr>)(\s*<br>\s*)*/gi, '$1');
      result = result.replace(/(\s*<br>\s*)*(<\/tr>)/gi, '$2');
      result = result.replace(/(<\/tr>)(\s*<br>\s*)*/gi, '$1');
      result = result.replace(/(<\/th>)(\s*<br>\s*)*(<th>)/gi, '$1$3');
      result = result.replace(/(<\/td>)(\s*<br>\s*)*(<td>)/gi, '$1$3');
      // Remove <br> directly before/after block elements
      const blocks = 'table|thead|tbody|tr|th|td|ul|ol|li|blockquote|h[1-6]|hr|pre';
      result = result.replace(new RegExp(`(<br>\\s*)+(<(?:${blocks})[\\s>])`, 'gi'), '$2');
      result = result.replace(new RegExp(`(<\\/(?:${blocks})>)(\\s*<br>)+`, 'gi'), '$1');
      return result;
    }).join('');
  }

  return { parse };
})();
