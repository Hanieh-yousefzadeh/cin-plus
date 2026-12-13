import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';

export function replaceMediaProcess(executable, replacement) {
  const spawn = childProcess.spawn;
  const wrapped = mock.method(childProcess, 'spawn', (command, args, options) => {
    if (command !== executable) return spawn(command, args, options);
    const [program, ...parameters] = replacement;
    return spawn(program, parameters, options);
  });
  syncBuiltinESMExports();
  return () => {
    wrapped.mock.restore();
    syncBuiltinESMExports();
  };
}
