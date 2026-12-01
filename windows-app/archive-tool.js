'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');
function archiveCommand(args, platform = process.platform, directory = __dirname) {
  if (platform !== 'win32') return { binary: '/usr/bin/tar', args };
  return { binary: path.resolve(directory, '../../runtime/python/python.exe'),
    args: ['-I', '-X', 'utf8', path.join(directory, 'archive-tool.py'), ...args] };
}

function spawnTar(args, options = {}, platform = process.platform, run = spawnSync) {
  const command = archiveCommand(args, platform);
  const env = { ...(options.env || process.env) };
  if (platform === 'win32') delete env.LC_ALL;
  const result = run(command.binary, command.args, { ...options, env, encoding: 'utf8',
    timeout: 120000, maxBuffer: options.maxBuffer || 16 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) {
    const code = result.error ? 'WINDOWS_ARCHIVE_TOOL_UNAVAILABLE'
      : result.status === 66 ? 'KNOWLEDGE_ARCHIVE_UNSAFE' : 'KNOWLEDGE_ARCHIVE_INVALID';
    const detail = String(result.stderr || '').trim();
    throw Object.assign(Error(code), { code, details: { stage: args[0], toolStatus: result.status,
      spawnCode: /^[A-Z_]+$/.test(result.error?.code || '') ? result.error.code : null,
      reason: /^[A-Z_]{1,80}$/.test(detail) ? detail : 'ARCHIVE_OPERATION_FAILED' } });
  }
  return result;
}
module.exports = { archiveCommand, spawnTar };
