/* eslint-disable @typescript-eslint/no-require-imports -- Runs the existing PAL parser outside Next. */
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, path) => {
  const source = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  module._compile(source.outputText, path);
};
const { parseRequest } = require('../lib/voice/parse.ts');
const rows = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(rows.map(text => parseRequest(text).intent)));
