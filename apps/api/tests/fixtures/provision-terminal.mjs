import { pathToFileURL } from 'node:url';

// Emulate the interactive guard for a pipe-based test without changing the CLI.
Object.defineProperty(process.stdin, 'isTTY', { value: true });
const [, , entry, ...args] = process.argv;
process.argv = [process.execPath, entry, ...args];
await import(pathToFileURL(entry).href);
