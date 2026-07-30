#!/usr/bin/env node
import { main } from '../src/cli/main.mjs';

main(process.argv.slice(2)).then(
  (code) => process.exit(typeof code === 'number' ? code : 0),
  (error) => {
    process.stderr.write(`plumb: ${error?.message ?? error}\n`);
    if (process.env.PLUMB_DEBUG) process.stderr.write(`${error?.stack ?? ''}\n`);
    process.exit(1);
  },
);
