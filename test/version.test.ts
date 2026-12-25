import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { studio } from './helpers.ts';

const read = (file: string) => readFileSync(join(import.meta.dirname, '..', file), 'utf8');

test('the studio, both packages, the README and the changelog agree on the version', async () => {
  const { version } = JSON.parse(read('package.json'));
  for (const file of ['package-lock.json', 'mac/package.json', 'mac/package-lock.json']) assert.equal(JSON.parse(read(file)).version, version, file);
  assert.equal(/^## (\d+\.\d+\.\d+),/m.exec(read('CHANGELOG.md'))?.[1], version, 'the newest entry in CHANGELOG.md');
  assert.ok(read('README.md').includes(`Status: ${version},`), 'README.md');
  assert.ok(read('documentation/architecture.md').includes(`Version ${version}.`), 'documentation/architecture.md');
  const s = await studio();
  try {
    assert.equal((await s.call('GET', '/api/status')).json().version, version, 'server/app.ts');
  } finally {
    await s.close();
  }
});
