import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { URL, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const dependencySections = new Set([
  'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies',
]);
const release = '(0|[1-9]\\d*)';
const stableVersion = new RegExp(`^([~^]?)${release}\\.${release}\\.${release}$`);

function isPatch(previous, next, allowRange = false) {
  if (typeof previous !== 'string' || typeof next !== 'string') return false;
  const before = stableVersion.exec(previous);
  const after = stableVersion.exec(next);
  return before?.[0] === previous && after?.[0] === next && (allowRange || before[1] === '') &&
    before[1] === after[1] && before[2] === after[2] && before[3] === after[3] &&
    BigInt(before[4]) < BigInt(after[4]);
}

function checkDependencyDeclarations(before, after) {
  const metadata = (entry) => Object.fromEntries(
    Object.entries(entry).filter(([key]) => !dependencySections.has(key)),
  );
  if (!isDeepStrictEqual(metadata(before), metadata(after))) {
    return 'Package metadata changed.';
  }
  for (const section of dependencySections) {
    const previous = before[section] ?? {};
    const next = after[section] ?? {};
    if (!isDeepStrictEqual(Object.keys(previous).sort(), Object.keys(next).sort())) {
      return `Dependencies were added to or removed from ${section}.`;
    }
    for (const [name, range] of Object.entries(previous)) {
      if (range !== next[name] && !isPatch(range, next[name], true)) {
        return `The declared range change for ${name} is outside the patch policy.`;
      }
    }
  }
}

function tarballSource({ resolved, version, integrity }) {
  if (!resolved || !integrity || !URL.canParse(resolved)) return;
  const url = new URL(resolved);
  const suffix = `-${version}.tgz`;
  if (url.protocol === 'https:' && !url.username && !url.password &&
      !url.search && !url.hash && resolved.endsWith(suffix)) {
    return resolved.slice(0, -suffix.length);
  }
}

export function checkNpmPatch(baseManifest, headManifest, baseLockfile, headLockfile) {
  const { packages: before, ...baseMetadata } = baseLockfile;
  const { packages: after, ...headMetadata } = headLockfile;
  if (baseLockfile.lockfileVersion !== 3 || !before?.[''] || !after?.[''] ||
      !isDeepStrictEqual(baseMetadata, headMetadata)) {
    return 'Lockfile format or metadata changed.';
  }
  const declarationIssue = checkDependencyDeclarations(baseManifest, headManifest) ??
    checkDependencyDeclarations(before[''], after['']);
  if (declarationIssue) return declarationIssue;
  if (!isDeepStrictEqual(Object.keys(before).sort(), Object.keys(after).sort())) {
    return 'Packages were added to or removed from the lockfile.';
  }
  let updated = false;
  for (const [path, previous] of Object.entries(before)) {
    if (path === '') continue;
    const next = after[path];
    if (isDeepStrictEqual(previous, next)) continue;
    if (!isPatch(previous.version, next.version)) {
      return `${path} changed without a forward patch bump.`;
    }
    const source = tarballSource(previous);
    if (!source || source !== tarballSource(next) || previous.name !== next.name ||
        previous.link || next.link || previous.inBundle || next.inBundle) {
      return `The package source for ${path} changed or could not be verified.`;
    }
    updated = true;
  }
  if (!updated) return 'No resolved package received a patch bump.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (directory, file) => JSON.parse(readFileSync(join(directory, file), 'utf8'));
  const [, , base, head] = process.argv;
  const reason = checkNpmPatch(
    read(base, 'package.json'), read(head, 'package.json'),
    read(base, 'package-lock.json'), read(head, 'package-lock.json'),
  );
  if (reason) {
    process.stdout.write(`${reason}\n`);
    process.exitCode = 1;
  }
}
