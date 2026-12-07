import assert from 'node:assert/strict';
import test from 'node:test';
import { checkNpmPatch } from './check-npm-patch.mjs';

const manifest = { name: 'project', devDependencies: { tool: '^1.2.3' } };
const lockfile = {
  lockfileVersion: 3,
  packages: {
    '': manifest,
    'node_modules/tool': npmPackage('tool', '1.2.3'),
    'node_modules/@scope/transitive': npmPackage('@scope/transitive', '2.0.0'),
  },
};

function npmPackage(name, version) {
  return {
    version,
    resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').at(-1)}-${version}.tgz`,
    integrity: `sha512-${name}-${version}`,
  };
}

function updateTransitive(version, changes = {}) {
  return {
    ...lockfile,
    packages: {
      ...lockfile.packages,
      'node_modules/@scope/transitive': { ...npmPackage('@scope/transitive', version), ...changes },
    },
  };
}

test('allows an npm patch to both the manifest and lockfile', () => {
  const nextManifest = { ...manifest, devDependencies: { tool: '^1.2.4' } };
  const nextLockfile = updateTransitive('2.0.1');
  nextLockfile.packages[''] = nextManifest;
  nextLockfile.packages['node_modules/tool'] = npmPackage('tool', '1.2.4');
  assert.equal(checkNpmPatch(manifest, nextManifest, lockfile, nextLockfile), undefined);
});

test('allows a lockfile-only transitive patch', () => {
  assert.equal(checkNpmPatch(manifest, manifest, lockfile, updateTransitive('2.0.1')), undefined);
});

test('leaves minor, major, prerelease, and downgrade updates for review', () => {
  for (const version of ['2.1.0', '3.0.0', '2.0.1-rc.1', '1.9.9']) {
    assert.match(checkNpmPatch(manifest, manifest, lockfile, updateTransitive(version)), /patch bump/);
  }
});

test('leaves registry changes and same-version integrity changes for review', () => {
  const moved = updateTransitive('2.0.1', { resolved: 'https://other.example/transitive-2.0.1.tgz' });
  assert.match(checkNpmPatch(manifest, manifest, lockfile, moved), /package source/);
  const rehashed = updateTransitive('2.0.0', { integrity: 'sha512-changed' });
  assert.match(checkNpmPatch(manifest, manifest, lockfile, rehashed), /patch bump/);
});

test('leaves package additions and removals for review', () => {
  const added = updateTransitive('2.0.1');
  added.packages['node_modules/new'] = npmPackage('new', '1.0.0');
  assert.match(checkNpmPatch(manifest, manifest, lockfile, added), /added to or removed/);
  const removed = updateTransitive('2.0.1');
  delete removed.packages['node_modules/tool'];
  assert.match(checkNpmPatch(manifest, manifest, lockfile, removed), /added to or removed/);
});

test('leaves manifest edits outside dependency patches for review', () => {
  const changedRange = { ...manifest, devDependencies: { tool: '~1.2.4' } };
  assert.match(checkNpmPatch(manifest, changedRange, lockfile, updateTransitive('2.0.1')), /declared range/);
  const scripts = { ...manifest, scripts: { postinstall: 'unexpected' } };
  assert.match(checkNpmPatch(manifest, scripts, lockfile, updateTransitive('2.0.1')), /metadata changed/);
});
