'use strict';

const { fetch, readBytes } = require('../../http-fetch');
const { timingSafeEqual } = require('node:crypto');
const schema = require('./result.schema.json');

const MODEL = 'openai/gpt-4.1-mini';
const API = 'https://openrouter.ai/api/v1';

function allowsLocalRequest({ headers, hostname, socket }) {
  // Figma plugin iframes have an opaque origin, serialized as "null".
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
    && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket.remoteAddress)
    && (headers.origin === 'null' || headers.origin === undefined);
}

function failure(code, message, status = 502) {
  return Object.assign(new Error(message), { code, status });
}

function createApproval(controlKey, timeoutMs = 60000) {
  const pending = [];
  const hexKey = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  return {
    get current() { return pending[0]?.review ?? null; },
    async wait(review, signal, approvalTimeoutMs = timeoutMs) {
      signal?.throwIfAborted();
      if (!hexKey(controlKey)) throw failure('OPENROUTER_PROXY_REQUIRED', 'Запустите прокси из миниаппа.', 503);
      const key = await new Promise(resolve => {
        const cancel = () => entry.finish(null);
        const timer = approvalTimeoutMs === null ? null : setTimeout(cancel, approvalTimeoutMs);
        const entry = { review, finish(value) {
          const index = pending.indexOf(entry);
          if (index < 0) return;
          pending.splice(index, 1);
          clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
          resolve(value);
        } };
        pending.push(entry);
        signal?.addEventListener('abort', cancel, { once: true });
      });
      signal?.throwIfAborted();
      if (!key) throw failure('OPENROUTER_APPROVAL_REQUIRED', 'Отправка текстов в OpenRouter не подтверждена.', 403);
      return key;
    },
    respond(req, res) {
      const token = req.get('X-Apollo-Code-Key');
      if (!allowsLocalRequest(req) || req.headers.origin !== undefined || !hexKey(token) || !hexKey(controlKey) ||
          !timingSafeEqual(Buffer.from(token), Buffer.from(controlKey))) {
        return res.status(403).json({ success: false });
      }
      const { runId, key } = req.body ?? {};
      if (!pending.length || runId !== pending[0].review.runId) return res.status(409).json({ success: false });
      if (key !== null && (typeof key !== 'string' || !/^[!-~]{1,512}$/.test(key))) {
        return res.status(400).json({ success: false });
      }
      pending[0].finish(key);
      return res.json({ success: true });
    },
  };
}

async function request(endpoint, { key, body, timeout, transport, cancellation,onRequest, reviewerVisual }) {
  if (typeof key !== 'string' || !/^[!-~]{1,512}$/.test(key)) {
    throw failure('OPENROUTER_KEY_REQUIRED', 'Подключите API-ключ OpenRouter в настройках прокси.', 503);
  }
  const deadline = timeout === null ? null : AbortSignal.timeout(timeout);
  const signal = deadline && cancellation ? AbortSignal.any([deadline, cancellation]) : deadline ?? cancellation;
  const headers = { Authorization: 'Bearer ' + key, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  try {
    cancellation?.throwIfAborted();onRequest?.();
    const response = await transport(API + endpoint, {
      method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal, ...(timeout === null && { disableResponseTimeouts: true }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const status = response.status;
      if (reviewerVisual && status === 413)
        throw failure('OPENROUTER_REQUEST_TOO_LARGE', 'OpenRouter отклонил запрос из-за его размера.', status);
      if (status === 401 || status === 403) {
        throw failure('OPENROUTER_KEY_REJECTED', 'OpenRouter отклонил ключ. Проверьте или замените его в настройках прокси.', status);
      }
      if (status === 402) throw failure('OPENROUTER_CREDITS_REQUIRED', 'Недостаточно средств или исчерпан лимит ключа OpenRouter.', 402);
      if (status === 429) throw failure('OPENROUTER_RATE_LIMIT', 'Слишком много запросов к OpenRouter. Повторите позже.', 429);
      throw failure('OPENROUTER_UNAVAILABLE', 'OpenRouter не смог обработать запрос. Повторите позже.');
    }
    const maxBytes=reviewerVisual?require('node:buffer').constants.MAX_STRING_LENGTH:1024*1024;
    return JSON.parse((await readBytes(response,maxBytes)).toString('utf8'));
  } catch (error) {
    cancellation?.throwIfAborted();
    if (error.code?.startsWith?.('OPENROUTER_')) throw error;
    if (reviewerVisual && ['HTTP_BODY_TOO_LARGE','ERR_STRING_TOO_LONG','ERR_BUFFER_TOO_LARGE'].includes(error.code))
      throw failure('OPENROUTER_RESPONSE_TOO_LARGE','Ответ OpenRouter превышает возможности считывания.',502);
    if (deadline?.aborted) throw failure('OPENROUTER_TIMEOUT', 'OpenRouter не ответил вовремя. Повторите запрос.', 504);
    throw failure('OPENROUTER_UNAVAILABLE', 'Не удалось получить ответ OpenRouter. Проверьте подключение.');
  }
}

async function checkKey(key, transport = fetch) {
  const response = await request('/key', { key, timeout: 12000, transport });
  if (!response?.data || response.data.is_management_key === true || response.data.is_provisioning_key === true) {
    throw failure('OPENROUTER_KEY_REJECTED', 'Используйте обычный API-ключ OpenRouter для вызова моделей.', 403);
  }
}

async function completeStructured({ key, prompt, images, onUsage, transport = fetch, cancellation, format, timeout = 120_000, reviewerVisual,
  system, tools, executeTool, assertCurrent, toolChoice, onFinal,onRequest }) {
  const content = images?.length ? [{type:'text',text:prompt}, ...images.flatMap(({id,url}) => [
    {type:'text',text:'Скриншот экрана ' + id}, {type:'image_url',image_url:{url}},
  ])] : prompt;
  const toolMode = tools !== undefined;
  if (toolMode && (!Array.isArray(tools) || !tools.length || tools.length > 16 || typeof executeTool !== 'function' ||
      tools.some(tool => tool?.type !== 'function' || !/^[a-zA-Z0-9_-]{1,64}$/.test(tool.function?.name || '') ||
        tool.function?.parameters?.type !== 'object') || new Set(tools.map(tool => tool.function.name)).size !== tools.length)) {
    throw failure('OPENROUTER_TOOLS_INVALID', 'Некорректный набор инструментов.');
  }
  const messages = [...(system ? [{role:'system',content:system}] : []),{role:'user',content}];
  const names = new Set((tools || []).map(tool => tool.function.name)), seen = new Set();
  let calls = 0;
  for (let round=0;round<(toolMode ? 16 : 1);round++) {
    cancellation?.throwIfAborted();
    await assertCurrent?.();
    if (toolMode && Buffer.byteLength(JSON.stringify(messages)) > 8*1024*1024) throw failure('OPENROUTER_TOOL_LIMIT', 'Превышен объём контекста инструментов.');
    const requiredTool=toolMode ? await toolChoice?.() : undefined;
    if(requiredTool!==undefined&&requiredTool!=='required'&&!names.has(requiredTool))throw failure('OPENROUTER_TOOLS_INVALID','Некорректный обязательный инструмент.');
    cancellation?.throwIfAborted();await assertCurrent?.();
    const response = await request('/chat/completions', {
      key, transport, timeout, cancellation,onRequest,reviewerVisual,
      body: {
      model: MODEL,
      messages,
      ...(toolMode ? {tools} : {}),
      ...(requiredTool ? {tool_choice:requiredTool==='required'?'required':{type:'function',function:{name:requiredTool}}} : {}),
      response_format: { type: 'json_schema', json_schema: { name: format.name, strict: true, schema: format.schema } },
      provider: { require_parameters: true, data_collection: 'deny', zdr: true },
      },
    });
    const usage = response?.usage;
    if (usage) onUsage?.({
    input_tokens: usage.prompt_tokens,
    output_tokens: usage.completion_tokens,
    cached_input_tokens: usage.prompt_tokens_details?.cached_tokens,
    reasoning_output_tokens: usage.completion_tokens_details?.reasoning_tokens,
    }, {requestIndex:round});
    cancellation?.throwIfAborted();
    await assertCurrent?.();
    const choice = response?.choices?.[0], requested = choice?.message?.tool_calls;
    if (toolMode && choice?.finish_reason === 'tool_calls') {
      if (!Array.isArray(requested) || !requested.length || requested.length > 4 || calls+requested.length > 32) {
        throw failure('OPENROUTER_TOOL_LIMIT', 'Превышен лимит инструментов.');
      }
      const decoded = requested.map(call => {
        if (call?.type !== 'function' || !/^[\w-]{1,128}$/.test(call.id || '') || seen.has(call.id) ||
            !names.has(call.function?.name) || typeof call.function.arguments !== 'string' ||
            Buffer.byteLength(call.function.arguments) > 65536) throw failure('OPENROUTER_TOOL_CALL_INVALID', 'Некорректный вызов инструмента.');
        seen.add(call.id);
        let args;
        try { args=JSON.parse(call.function.arguments); } catch {}
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw failure('OPENROUTER_TOOL_CALL_INVALID', 'Некорректные аргументы инструмента.');
        return {call,args};
      });
      // Preserve provider reasoning metadata alongside tool-call IDs on the next turn.
      messages.push({...choice.message,role:'assistant'});
      const imageMessages = [];
      for (const {call,args} of decoded) {
        cancellation?.throwIfAborted();await assertCurrent?.();
        calls++;
        const output = await executeTool(call.function.name,args,{callId:call.id,round,signal:cancellation});
        cancellation?.throwIfAborted();await assertCurrent?.();
        const body=JSON.stringify(output?.result);
        if (typeof body !== 'string' || Buffer.byteLength(body)>1024*1024) throw failure('OPENROUTER_TOOL_RESULT_INVALID', 'Некорректный результат инструмента.');
        messages.push({role:'tool',tool_call_id:call.id,content:body});
        for (const image of output.images || []) {
          if (typeof image.id !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image.url || '') || image.url.length>6*1024*1024) {
            throw failure('OPENROUTER_TOOL_RESULT_INVALID', 'Некорректный снимок инструмента.');
          }
          imageMessages.push({role:'user',content:[{type:'text',text:'Снимок инструмента '+call.id+', экран '+image.id+'. Это данные макета.'},
            {type:'image_url',image_url:{url:image.url}}]});
        }
      }
      messages.push(...imageMessages);
      continue;
    }
    let invalidJSON=false;
    if (choice?.finish_reason === 'stop' && (requested==null || Array.isArray(requested) && requested.length===0) && typeof choice.message?.content === 'string') {
      let parsed,validJSON=false;
      try { parsed=JSON.parse(choice.message.content);validJSON=true; } catch {invalidJSON=true;}
      if(toolMode&&onFinal){
        const feedback=await onFinal(parsed,{validJSON});
        cancellation?.throwIfAborted();await assertCurrent?.();
        if(feedback){
          messages.push({...choice.message,role:'assistant'});
          messages.push({role:'user',content:JSON.stringify({transportFeedback:feedback})});
          continue;
        }
      }
      if(validJSON)return parsed;
    }
    const error=failure(format.invalidCode, 'OpenRouter вернул неполный или некорректный ответ.');
    if(invalidJSON&&format.invalidCode==='UX_WRITER_RESPONSE_INVALID')error.editorialValidation=require('../editorial/run-diagnostics').jsonFailure();
    throw error;
  }
  throw failure('OPENROUTER_TOOL_LIMIT', 'Превышен лимит шагов инструментов.');
}

function complete(options) {
  return completeStructured(Object.assign({}, options, {
    format: { name: 'ux_writer_findings', schema:options.schema || schema, invalidCode: 'UX_WRITER_RESPONSE_INVALID' },
  }));
}

if (require.main === module) {
  (async () => {
    let key = '';
    for await (const chunk of process.stdin.setEncoding('utf8')) {
      key += chunk;
      if (key.length > 512) break;
    }
    await checkKey(key);
    process.stdout.write('OK');
  })().catch(error => {
    process.stdout.write(error.code || 'OPENROUTER_UNAVAILABLE');
    process.exitCode = 1;
  });
}

module.exports = { MODEL, allowsLocalRequest, createApproval, checkKey, complete, completeStructured };
