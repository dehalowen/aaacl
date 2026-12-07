import 'dotenv/config';
import { spawn, spawnSync } from 'node:child_process';
import { parseEnv } from '../src/config/env.js';

function runStep(label: string, command: string, args: string[]): void {
  console.log(`[launch] ${label}...`);
  const res = spawnSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    console.error(`[launch] failed during: ${label} (exit ${res.status ?? 1})`);
    process.exit(res.status ?? 1);
  }
}

async function pollHealth(url: string, attempts = 20): Promise<void> {
  for (let i = 1; i <= attempts; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const body = (await res.json()) as { status?: string; db?: string };
        console.log(
          `[launch] /health ok (status=${body.status ?? 'ok'}, db=${body.db ?? 'unknown'})`,
        );
        return;
      }
    } catch {
      // keep waiting for HTTP listener
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.warn(`[launch] /health did not respond within ${attempts}s`);
}

async function main(): Promise<void> {
  console.log('[launch] validating environment (secrets are never printed)...');
  const env = parseEnv();

  const missing: string[] = [];
  if (!env.DATABASE_URL) missing.push('DATABASE_URL');
  if (!env.DISCORD_BOT_TOKEN) missing.push('DISCORD_BOT_TOKEN');
  if (!env.DISCORD_CLIENT_ID) missing.push('DISCORD_CLIENT_ID');
  if (env.FOUNDER_IDS.length === 0) missing.push('FOUNDER_IDS');

  if (missing.length > 0) {
    console.error(
      `[launch] missing required .env keys: ${missing.join(', ')}`,
    );
    process.exit(1);
  }

  runStep('prisma generate', 'npx', ['prisma', 'generate']);
  runStep('prisma migrate deploy', 'npx', ['prisma', 'migrate', 'deploy']);
  runStep('typescript build', 'npm', ['run', 'build']);

  if (env.DISCORD_BOT_TOKEN && env.DISCORD_CLIENT_ID) {
    runStep('deploy slash commands', 'npm', ['run', 'commands:deploy']);
  }

  const port = Number(process.env.PORT) || env.PORT || env.API_PORT;
  console.log(`[launch] starting aacl-bot on port ${port}...`);

  const child = spawn(process.execPath, ['dist/index.js'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=384',
    },
  });

  void pollHealth(`http://127.0.0.1:${port}/health`);

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

void main();
