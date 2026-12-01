import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldCopy, checkApiBase, injectHtml } from './web.mjs';

test('leaves staff screens and the service worker out of the store app', () => {
  for (const p of ['desk.html', 'js/desk.js', 'js/desk/agency.js', 'sw.js']) assert.equal(shouldCopy(p), false, p);
  for (const p of ['index.html', 'privacy.html', 'js/app.js', 'js/core/native.js', 'css/app.css', 'data/phrases.json']) assert.equal(shouldCopy(p), true, p);
});

test('needs an https API address', () => {
  assert.equal(checkApiBase('https://api.example.com/api/'), 'https://api.example.com/api');
  assert.throws(() => checkApiBase('http://api.example.com/api'));
  assert.throws(() => checkApiBase('not a url'));
});

test('injects the API address once and the plugin bundle', () => {
  const html = '<!DOCTYPE html><html><head><meta name="api-base" content="/old"><title>x</title></head></html>';
  const out = injectHtml(html, 'https://api.example.com/api');
  assert.equal((out.match(/name="api-base"/g) || []).length, 1);
  assert.match(out, /content="https:\/\/api\.example\.com\/api"/);
  assert.match(out, /js\/native-plugins\.js/);
  assert.doesNotMatch(injectHtml(html, 'https://a.b/api', { plugins: false }), /native-plugins/);
});
