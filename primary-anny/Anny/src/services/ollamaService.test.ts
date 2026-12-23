import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLocalOllamaEndpoint, isTrustedLanOllamaEndpoint } from './ollamaService';

test('Ollama loopback endpoints are local', () => {
  assert.equal(isLocalOllamaEndpoint('http://127.0.0.1:11434'), true);
  assert.equal(isLocalOllamaEndpoint('http://localhost:11434/'), true);
  assert.equal(isLocalOllamaEndpoint('http://[::1]:11434'), true);
});

test('remote and malformed Ollama endpoints are not local', () => {
  assert.equal(isLocalOllamaEndpoint('http://192.168.1.50:11434'), false);
  assert.equal(isLocalOllamaEndpoint('https://ollama.example.com'), false);
  assert.equal(isLocalOllamaEndpoint('file:///tmp/ollama'), false);
  assert.equal(isLocalOllamaEndpoint('not a url'), false);
});

test('explicit remote Ollama opt-in accepts private LAN addresses only', () => {
  assert.equal(isTrustedLanOllamaEndpoint('http://10.0.0.8:11434'), true);
  assert.equal(isTrustedLanOllamaEndpoint('http://172.16.1.9:11434'), true);
  assert.equal(isTrustedLanOllamaEndpoint('http://192.168.1.50:11434'), true);
  assert.equal(isTrustedLanOllamaEndpoint('http://ollama.local:11434'), true);
  assert.equal(isTrustedLanOllamaEndpoint('http://[fd00::10]:11434'), true);
  assert.equal(isTrustedLanOllamaEndpoint('http://fdomain.example:11434'), false);
  assert.equal(isTrustedLanOllamaEndpoint('https://ollama.example.com'), false);
  assert.equal(isTrustedLanOllamaEndpoint('http://8.8.8.8:11434'), false);
});
