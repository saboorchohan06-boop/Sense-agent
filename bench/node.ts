// bench/node.ts
// The few Node.js parts the PC bench needs (files, folders, command-line arguments).
// Why this way: the app's tsconfig only knows React Native's types, not Node's. Asking Node for
// its built-in modules at run time (process.getBuiltinModule, Node 20.16+) keeps `npx tsc` clean
// without adding Node types to the whole app.
const g: any = globalThis;

export const proc: any = g.process;
if (!proc?.getBuiltinModule) {
  throw new Error('The bench needs Node.js 20.16 or newer (process.getBuiltinModule). Check with: node --version');
}
export const fs: any = proc.getBuiltinModule('node:fs');
export const path: any = proc.getBuiltinModule('node:path');
export const crypto: any = proc.getBuiltinModule('node:crypto');

export function readText(file: string): string {
  return fs.readFileSync(file, 'utf8');
}

export function writeText(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

export function appendText(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, text, 'utf8');
}

export const exists = (file: string): boolean => fs.existsSync(file);

// "--server http://x --limit 20 --taps" → { server: 'http://x', limit: '20', taps: 'true' }
export function args(): Record<string, string> {
  const out: Record<string, string> = {};
  const list: string[] = proc.argv.slice(2);
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = list[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else out[key] = 'true';
  }
  return out;
}

export const print = (line: string): void => {
  proc.stdout.write(`${line}\n`);
};
