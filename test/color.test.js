// Run with: node --test test/color.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'bbcode-parser.js'), 'utf8');
const { parse } = vm.runInNewContext(`${source}\nSteamBBCode;`);
const span = (color, text) => `<span style="color:${color}">${text}</span>`;

test('named and hex colors', () => {
  assert.equal(parse('[color=red]a[/color]'), span('red', 'a'));
  assert.equal(parse('[COLOR=Red]a[/Color]'), span('Red', 'a'));
  assert.equal(parse('[color=#0f0]a[/color]'), span('#0f0', 'a'));
  assert.equal(parse('[color=#9C9C21 ]a[/color]'), span('#9C9C21', 'a'));
});

test('quoted color', () => {
  assert.equal(parse('[color="red"]a[/color]'), span('red', 'a'));
  assert.equal(parse('[color="#DB7900"]a[/color]'), span('#DB7900', 'a'));
});

test('nested colors', () => {
  assert.equal(
    parse('[color=red]a[color=blue]b[/color]c[/color]'),
    span('red', `a${span('blue', 'b')}c`)
  );
});

test('color combined with other tags', () => {
  assert.equal(parse('[b][color=red]a[/color][/b]'), `<b>${span('red', 'a')}</b>`);
  assert.equal(parse('[color=red][b]a[/b][/color]'), span('red', '<b>a</b>'));
  assert.equal(parse('[list][*][color=red]a[/color][/list]'), `<ul><li>${span('red', 'a')}</li></ul>`);
});

test('unpaired tags stay as text', () => {
  for (const input of ['[color=red]a', 'a[/color]', '[color]a[/color]']) {
    assert.equal(parse(input), input);
  }
});

test('noparse keeps the tag as text', () => {
  assert.equal(parse('[noparse][color=red]a[/color][/noparse]'), '[color=red]a[/color]');
});

test('[style] is not a Steam tag and stays as text', () => {
  assert.equal(parse('[style color=red]a[/style]'), '[style color=red]a[/style]');
});

test('values that are not a plain color never reach the output', () => {
  const values = [
    '', '#12', '#12345', '#ggg', 'red;background:url(//evil.example/x)', 'red" onmouseover="alert(1)',
    "red' onmouseover='alert(1)", 'red onmouseover=alert(1)', '"red;position:fixed"', 'javascript:alert(1)',
    'expression(alert(1))', 'url(//evil.example/x)', 'var(--x)', 'red/**/', 'red\n;top:0', '\\72 ed',
    '&quot;red', '"><img src=x onerror=alert(1)>', `#${'f'.repeat(100000)}`,
  ];
  for (const value of values) {
    assert.equal(parse(`[color=${value}]a[/color]`), 'a', value.slice(0, 40));
  }
});

test('many unclosed tags stay as text', () => {
  const input = '[color=red]'.repeat(5000);
  assert.equal(parse(input), input);
});
