// The IPC channel closes even when the host is forcibly terminated.
import { spawn } from 'node:child_process';
const child = spawn('tailscale', process.argv.slice(2), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr);
const stop = () => { if (child.exitCode === null && child.signalCode === null) child.kill(); };
process.on('disconnect', stop);
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('error', () => process.exit(1));
child.on('exit', code => process.exit(code ?? 1));
