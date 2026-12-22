import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLocalOllamaEndpoint } from './ollamaService';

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
