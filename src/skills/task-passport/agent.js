'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { CLI_PROVIDER, CODEX_BIN, AGENT_MODEL } = require('../../config');
const { assertLocalAgent } = require('../../cli-agent');
const { runCodexProcess, buildCodexEnvironment } = require('../../reports/process');
const { isolateAbmTools } = require('../../reports/ABM-tool-isolation');
const { EXECUTION_TIMEOUT_MS } = require('./profile');

function createAgentInvoker({ run = runCodexProcess, isolate = isolateAbmTools } = {}) {
  return async ({ prompt, images=[], cancellation, format }) => {
    assertLocalAgent(CLI_PROVIDER);
    cancellation?.throwIfAborted();
    const directory = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'apollo-passport-'));
    try {
      const schema = path.join(directory, 'schema.json'), output = path.join(directory, 'result.json');
      await fs.writeFile(schema, JSON.stringify(format.schema), { flag: 'wx', mode: 0o600 });
      let args = ['exec', '--json', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only',
        '--skip-git-repo-check', '--cd', directory, '--output-schema', schema, '--output-last-message', output];
      const captures=[];
      for (const [index,image] of images.entries()) {
        const match=/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(image.url);
        if(!match)throw Object.assign(Error('Invalid passport image'),{code:'TASK_PASSPORT_INPUT_INVALID'});
        const file=path.join(directory,'screen-'+index+'.png');
        await fs.writeFile(file,Buffer.from(match[1],'base64'),{flag:'wx',mode:0o600});
        args.push('--image',file);captures.push({screenId:image.id,file});
      }
      for (const feature of ['shell_tool', 'apps', 'plugins', 'remote_plugin', 'multi_agent']) {
        // The Claude adapter needs its existing read-only tools to open attached PNGs.
        if (feature === 'shell_tool' && CLI_PROVIDER === 'claude' && captures.length) continue;
        args.push('--config', 'features.' + feature + '=false');
      }
      args.push('--config', 'web_search="disabled"');
      if (AGENT_MODEL) args.push('--model', AGENT_MODEL);
      args.push('-');
      if (CLI_PROVIDER === 'codex') args = await isolate(CODEX_BIN, args, buildCodexEnvironment(), directory);
      cancellation?.throwIfAborted();
      return await run(args, prompt+(captures.length?'\n\nSCREEN_IMAGES='+JSON.stringify(captures):''), output, null, 'analyzing_texts', {
        signal: cancellation, workingDirectory: directory, runtimeBudgetMs: EXECUTION_TIMEOUT_MS,
      });
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  };
}

module.exports = { createAgentInvoker };
