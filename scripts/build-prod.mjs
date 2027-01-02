import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function resolveGitSha() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

const isWin = process.platform === 'win32';
const ENV_PROD_PATH = path.resolve('src/environments/environment.production.ts');
const NG_BIN = path.resolve('node_modules/.bin', isWin ? 'ng.cmd' : 'ng');
const withSourceMaps = process.argv.includes('--sourcemaps');
const dsn = (
  process.env.SYNTINEL_FRONTEND_SENTRY_DSN ||
  process.env.SENTRY_DSN_FRONTEND ||
  ''
).trim();
const sentryEnvironment = (
  process.env.SYNTINEL_FRONTEND_SENTRY_ENVIRONMENT ||
  process.env.SENTRY_ENVIRONMENT ||
  ''
).trim();
const sentryRelease = (
  process.env.SENTRY_RELEASE ||
  process.env.GITHUB_SHA ||
  process.env.WORKERS_CI_COMMIT_SHA ||
  resolveGitSha()
).trim();

const originalContent = readFileSync(ENV_PROD_PATH, 'utf8');
let patched = false;

function restoreEnvFile() {
  if (!patched) return;
  writeFileSync(ENV_PROD_PATH, originalContent, 'utf8');
  patched = false;
}

const onSignal = (signal) => {
  restoreEnvFile();
  process.exit(signal === 'SIGINT' ? 130 : 143);
};

process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

try {
  if (dsn || sentryEnvironment || sentryRelease) {
    let nextContent = originalContent;
    if (dsn) {
      const dsnRe = /(sentryDsn:\s*)(['"])[^'"]*\2/;
      if (!dsnRe.test(nextContent)) {
        throw new Error('Could not locate sentryDsn field in environment.production.ts');
      }
      nextContent = nextContent.replace(dsnRe, `$1${JSON.stringify(dsn)}`);
    }
    if (sentryEnvironment) {
      const envRe = /(sentryEnvironment:\s*)(['"])[^'"]*\2/;
      if (!envRe.test(nextContent)) {
        throw new Error('Could not locate sentryEnvironment field in environment.production.ts');
      }
      nextContent = nextContent.replace(envRe, `$1${JSON.stringify(sentryEnvironment)}`);
    }
    if (sentryRelease) {
      const releaseRe = /(sentryRelease:\s*)(['"])[^'"]*\2/;
      if (!releaseRe.test(nextContent)) {
        throw new Error('Could not locate sentryRelease field in environment.production.ts');
      }
      nextContent = nextContent.replace(releaseRe, `$1${JSON.stringify(sentryRelease)}`);
    }
    writeFileSync(ENV_PROD_PATH, nextContent, 'utf8');
    patched = true;
  }

  const configuration = withSourceMaps ? 'production,sourcemaps' : 'production';
  const result = spawnSync(NG_BIN, ['build', '--configuration', configuration], {
    stdio: 'inherit',
    shell: isWin,
  });

  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
  }
} finally {
  restoreEnvFile();
  process.off('SIGINT', onSignal);
  process.off('SIGTERM', onSignal);
}
