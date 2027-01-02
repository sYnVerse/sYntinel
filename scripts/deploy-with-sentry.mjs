import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function resolveGitSha() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

const isWin = process.platform === 'win32';
const FRONTEND_DIR = path.resolve('dist/syntinel-angular/browser');
const SENTRY_BIN = path.resolve('node_modules/.bin', isWin ? 'sentry.cmd' : 'sentry');
const hasSentryToken = Boolean(process.env.SENTRY_AUTH_TOKEN?.trim());
const release =
  process.env.SENTRY_RELEASE?.trim() ||
  process.env.GITHUB_SHA?.trim() ||
  process.env.WORKERS_CI_COMMIT_SHA?.trim() ||
  resolveGitSha();
const frontendProject =
  process.env.SENTRY_PROJECT_FRONTEND?.trim() ||
  process.env.SENTRY_PROJECT?.trim() ||
  'syntinel-frontend';
const serverProject =
  process.env.SENTRY_PROJECT_SERVER?.trim() ||
  process.env.SENTRY_PROJECT?.trim() ||
  'syntinel-server';

function run(cmd, args, extraEnv = {}) {
  const result = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: isWin,
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited with code ${result.status ?? 1}`);
  }
}

function removeSourceMaps(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      removeSourceMaps(full);
    } else if (entry.endsWith('.map')) {
      rmSync(full, { force: true });
    }
  }
}

function injectAndUploadSourceMaps(dir, project) {
  run(SENTRY_BIN, ['sourcemaps', 'inject', dir], { SENTRY_PROJECT: project });
  const args = ['sourcemaps', 'upload', dir];
  if (release) {
    args.push('--release', release);
  }
  run(SENTRY_BIN, args, { SENTRY_PROJECT: project });
}

try {
  const buildArgs = ['scripts/build-prod.mjs'];
  if (hasSentryToken) {
    buildArgs.push('--sourcemaps');
  }
  run('node', buildArgs, release ? { SENTRY_RELEASE: release } : {});

  if (hasSentryToken) {
    injectAndUploadSourceMaps(FRONTEND_DIR, frontendProject);
  }
} finally {
  // Never expose .map files in dist/syntinel-angular/browser
  removeSourceMaps(FRONTEND_DIR);
}

if (hasSentryToken) {
  const workerOutDir = mkdtempSync(path.join(os.tmpdir(), 'syntinel-worker-'));
  try {
    run('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', workerOutDir]);
    injectAndUploadSourceMaps(workerOutDir, serverProject);
    // Deploy the exact Debug-ID-injected Worker bundle
    const deployArgs = [
      'wrangler',
      'deploy',
      path.join(workerOutDir, 'workers.js'),
      '--config',
      'wrangler.jsonc',
      '--no-bundle',
    ];
    if (release) {
      deployArgs.push('--var', `SENTRY_RELEASE:${release}`);
    }
    run('npx', deployArgs);
  } finally {
    rmSync(workerOutDir, { recursive: true, force: true });
  }
} else {
  const deployArgs = ['wrangler', 'deploy'];
  if (release) {
    deployArgs.push('--var', `SENTRY_RELEASE:${release}`);
  }
  run('npx', deployArgs);
}
