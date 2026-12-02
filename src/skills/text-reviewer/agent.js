'use strict';
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { CLI_PROVIDER, CODEX_BIN, AGENT_MODEL } = require('../../config');
const { assertLocalAgent } = require('../../cli-agent');
const { runCodexProcess, buildCodexEnvironment } = require('../../reports/process');
const { isolateAbmTools } = require('../../reports/ABM-tool-isolation');

function createAgentInvoker({ run = runCodexProcess, isolate = isolateAbmTools } = {}) {
  return async ({ prompt, images, cancellation, format }) => {
    assertLocalAgent(CLI_PROVIDER);
    cancellation?.throwIfAborted();
    const directory = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'apollo-reviewer-'));
    try {
      const schema = path.join(directory, 'schema.json'), output = path.join(directory, 'result.json'), captures = [];
      await fs.writeFile(schema, JSON.stringify(format.schema), { flag: 'wx', mode: 0o600 });
      let args = ['exec', '--json', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only',
        '--skip-git-repo-check', '--cd', directory, '--output-schema', schema, '--output-last-message', output];
      for (const [index,image] of images.entries()) {
        const encoded = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(image.url);
        if (!encoded) throw Object.assign(Error('Invalid reviewer image'), {code:'TEXT_REVIEWER_INPUT_INVALID'});
        const file = path.join(directory, 'screen-'+index+'.png');
        await fs.writeFile(file, Buffer.from(encoded[1], 'base64'), {flag:'wx',mode:0o600});
        args.push('--image', file); captures.push({screenId:image.id,file});
      }
      // Claude uses the existing read-only image reader; Codex receives native image attachments.
      for (const feature of ['apps','plugins','remote_plugin','multi_agent']) args.push('--config', 'features.'+feature+'=false');
      if (CLI_PROVIDER === 'codex') args.push('--config', 'features.shell_tool=false');
      args.push('--config', 'web_search="disabled"');
      if (AGENT_MODEL) args.push('--model', AGENT_MODEL);
      args.push('-');
      if (CLI_PROVIDER === 'codex') args = await isolate(CODEX_BIN, args, buildCodexEnvironment(), directory);
      cancellation?.throwIfAborted();
      return await run(args, prompt+'\n\nSCREEN_IMAGES='+JSON.stringify(captures), output, null, 'analyzing_texts', {
        signal:cancellation, workingDirectory:directory, runtimeBudgetMs:120000,
      });
    } finally { await fs.rm(directory, {recursive:true,force:true}); }
  };
}
module.exports = { createAgentInvoker };
