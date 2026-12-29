import { startApp } from './app';

startApp({
  env: process.env,
  cwd: process.cwd(),
  signals: process,
  exit: (code) => process.exit(code),
  writeError: (text) => process.stderr.write(text),
});
