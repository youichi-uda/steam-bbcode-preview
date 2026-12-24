// Run with: node --test test/security.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'bbcode-parser.js'), 'utf8');
const { parse } = vm.runInNewContext(`${source}\nSteamBBCode;`);

// Every tag the parser may produce, exactly as it writes them.
const PLAIN_TAGS = 'b|i|u|del|h1|h2|h3|pre|code|ul|ol|li|table|tr|th|td|blockquote|span|a|div';
const KNOWN_TAG = new RegExp(
  [
    `</?(?:${PLAIN_TAGS})>`,
    '<(?:hr|br)>',
    '<span style="color:(?:[a-z]+|#[0-9a-f]+)">',
    '<span class="spoiler">',
    '<div class="quote-author">',
    '<a href="([^"<>]*)" target="_blank" rel="noopener noreferrer">',
    '<img src="([^"<>]*)" alt="user image" loading="lazy">',
  ].join('|'),
  'gi'
);

const unescape = (value) =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

function assertSafe(input) {
  const html = parse(input);
  const label = `${JSON.stringify(input)} -> ${JSON.stringify(html)}`;
  const rest = html.replace(KNOWN_TAG, (_, href, src) => {
    const url = href ?? src;
    if (url !== undefined) {
      const { protocol } = new URL(unescape(url), 'https://page.example/');
      assert.ok(!/^(?:javascript|data|vbscript):$/.test(protocol), label);
    }
    return '';
  });
  assert.doesNotMatch(rest, /[<>"\0]/, label);
}

const EVIL = 'x onerror=alert(1) y';

test('tags inside an address cannot add attributes', () => {
  const inner = [
    `[url=${EVIL}]t[/url]`, `[url]${EVIL}[/url]`, `[img]${EVIL}[/img]`, `[color=red]${EVIL}[/color]`,
    `[spoiler]${EVIL}[/spoiler]`, `[quote=${EVIL}]t[/quote]`, `[quote]${EVIL}[/quote]`, `[b]${EVIL}[/b]`,
    `[code]${EVIL}[/code]`, `[list][*]${EVIL}[/list]`, `[olist][*]${EVIL}[/olist]`,
    `[table][tr][td]${EVIL}[/td][/tr][/table]`, `[noparse]" ${EVIL}[/noparse]`, '[hr]', '\n',
  ];
  for (const tag of inner) {
    for (const prefix of ['', 'https://a.example/']) {
      assertSafe(`[img]${prefix}${tag}[/img]`);
      assertSafe(`[url]${prefix}${tag}[/url]`);
      assertSafe(`[url=${prefix}${tag}]t[/url]`);
      assertSafe(`[url="${prefix}${tag}"]t[/url]`);
      assertSafe(`[color=${tag}]t[/color]`);
      assertSafe(`[quote=${tag}]t[/quote]`);
    }
  }
});

test('tags that overlap an address cannot add attributes', () => {
  for (const input of [
    `[url=https://a.example/[img]${EVIL}[/img]]t[/url]`,
    `[img]https://a.example/[url=[/img]${EVIL}]t[/url]`,
    `[list][url=https://a.example/[*]${EVIL}]t[/url][/list]`,
    `[url]https://a.example/[td]${EVIL}[/url][/td]`,
    `[quote=[url=https://a.example/]${EVIL}[/quote]t[/url]`,
  ]) {
    assertSafe(input);
  }
});

test('quotes and brackets in an address stay inside the attribute', () => {
  for (const value of [`" ${EVIL}`, `' ${EVIL}`, `"" ${EVIL}`, `"><script>alert(1)</script>`, '<img src=x>']) {
    assertSafe(`[img]${value}[/img]`);
    assertSafe(`[url]${value}[/url]`);
    assertSafe(`[url=${value}]t[/url]`);
    assertSafe(`[quote=${value}]t[/quote]`);
  }
});

test('script addresses are blocked however they are written', () => {
  for (const scheme of ['javascript', 'data', 'vbscript']) {
    for (const address of [
      `${scheme}:alert(1)`, ` ${scheme.toUpperCase()}:alert(1)`, `\x01${scheme}:alert(1)`,
      `${scheme[0]}\t${scheme.slice(1)}:alert(1)`, `${scheme}\n:alert(1)`, `${scheme}\r:alert(1)`,
      `[noparse]${scheme}:alert(1)[/noparse]`, `${scheme[0]}[noparse]${scheme.slice(1)}:[/noparse]alert(1)`,
      `[b]${scheme}:alert(1)[/b]`, `${scheme[0]}[b][/b]${scheme.slice(1)}:alert(1)`, `\0${scheme}:alert(1)`,
      `${scheme[0]}\0${scheme.slice(1)}:alert(1)`,
    ]) {
      assertSafe(`[url]${address}[/url]`);
      assertSafe(`[url=${address}]t[/url]`);
      assertSafe(`[url="${address}"]t[/url]`);
      assertSafe(`[img]${address}[/img]`);
    }
  }
});

test('internal markers in the input mean nothing', () => {
  for (const marker of ['\0NOPARSE_0\0', '\0NOPARSE_9\0', '\0TAG_0\0', '\0' + '0\0', '\0']) {
    assertSafe(`${marker}[noparse]a[/noparse][url=https://a.example/]t[/url]`);
    assert.doesNotMatch(parse(`a${marker}b`), /undefined/);
  }
});

test('random mixes of tags are safe', () => {
  const parts = [
    '[b]', '[/b]', '[code]', '[/code]', '[hr]', '[color=red]', '[/color]', '[url]', '[/url]', '[url=', ']', '[img]', '[/img]',
    '[quote=', '[quote]', '[/quote]', '[spoiler]', '[/spoiler]', '[list]', '[*]', '[/list]', '[table]', '[tr]', '[td]', '[/td]',
    '[/tr]', '[/table]', '[noparse]', '[/noparse]', 'https://a.example/', 'javascript:alert(1)', EVIL, '"', "'", '<', '>', '&', '\n', '\t', '\0',
  ];
  let seed = 1;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 40000; i++) {
    assertSafe(Array.from({ length: 2 + random(12) }, () => parts[random(parts.length)]).join(''));
  }
});

test('normal links and images are unchanged', () => {
  const a = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  const img = (src) => `<img src="${src}" alt="user image" loading="lazy">`;
  assert.equal(parse('[url=https://a.example/?b=1&c=2]t[/url]'), a('https://a.example/?b=1&amp;c=2', 't'));
  assert.equal(parse('[url="https://a.example/"]t[/url]'), a('https://a.example/', 't'));
  assert.equal(parse('[url]https://a.example/[/url]'), a('https://a.example/', 'https://a.example/'));
  assert.equal(parse('[url]//a.example/x[/url]'), a('//a.example/x', '//a.example/x'));
  assert.equal(parse('[url]steam://run/1[/url]'), a('steam://run/1', 'steam://run/1'));
  assert.equal(parse('[img]https://a.example/a.png[/img]'), img('https://a.example/a.png'));
  assert.equal(
    parse('[url=https://a.example/][img]https://a.example/a.png[/img][/url]'),
    a('https://a.example/', img('https://a.example/a.png'))
  );
  assert.equal(parse('[url=https://a.example/][b]t[/b][/url]'), a('https://a.example/', '<b>t</b>'));
  assert.equal(parse('[b][noparse][b]x[/b][/noparse][/b]'), '<b>[b]x[/b]</b>');
});

test('formatting around an address does not break it', () => {
  assert.equal(
    parse('[url][b]https://a.example/[/b][/url]'),
    '<a href="https://a.example/" target="_blank" rel="noopener noreferrer"><b>https://a.example/</b></a>'
  );
  assert.equal(
    parse('[img][url]https://a.example/a.png[/url][/img]'),
    '<img src="https://a.example/a.png" alt="user image" loading="lazy">'
  );
});
