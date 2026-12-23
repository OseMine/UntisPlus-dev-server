import { spawn } from 'node:child_process';

const children = ['tsx watch src/index.ts', 'vite --mode development'].map((cmd) =>
  spawn(cmd, { stdio: 'inherit', shell: true }),
);

const stop = () => {
  for (const child of children) child.kill();
  process.exit();
};

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) child.on('exit', stop);
