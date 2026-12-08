const LIMIT = 2 * 1024 * 1024;
const invalid = () => Error('模型响应无效或未完整返回');
function contentResult(value) {
  const content = value?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw invalid();
  return { choices: [{ message: { content } }], ...(value.usage && typeof value.usage === 'object' ? { usage: value.usage } : {}) };
}
function parseEventStream(text) {
  let content = '', usage, finished = false, done = false, sawContent = false;
  for (const block of text.replace(/\r\n/g, '\n').split(/\n\n/)) {
    const lines = block.split('\n');
    if (lines.some(line => /^event:\s*error\s*$/.test(line))) throw invalid();
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data) continue;
    if (done) throw invalid();
    if (data.trim() === '[DONE]') { done = true; continue; }
    let value;
    try { value = JSON.parse(data); } catch { throw invalid(); }
    if (!value || value.error) throw invalid();
    if (value.usage && typeof value.usage === 'object') usage = value.usage;
    if (!Array.isArray(value.choices)) throw invalid();
    for (const choice of value.choices) {
      if (choice.index !== 0) throw invalid();
      if (choice.delta?.tool_calls || choice.delta?.function_call) throw invalid();
      const delta = choice.delta?.content;
      if (delta !== null && delta !== undefined) {
        if (typeof delta !== 'string' || (finished && delta)) throw invalid();
        content += delta; sawContent ||= Boolean(delta);
      }
      if (choice.finish_reason !== null && choice.finish_reason !== undefined) {
        if (choice.finish_reason !== 'stop' || finished) throw invalid();
        finished = true;
      }
    }
  }
  if (!done || !finished || !sawContent) throw invalid();
  return contentResult({ choices: [{ message: { content } }], usage });
}
/** Bounded response reader; accepts injected service cancellation/authority gates.
 * Only final answer and accounting survive; model reasoning is never returned. */
async function readFloorplanModelResponse(response, { bounded = value => value, signal, assertCurrent = () => {} } = {}) {
  let iterator, complete = false;
  const check = () => { if (signal?.aborted) throw Error('识别已取消或超时，未修改布局'); assertCurrent(); };
  let rejectAbort;
  const cancelled = new Promise((_, reject) => { rejectAbort = reject; });
  cancelled.catch(() => {});
  const abort = () => rejectAbort(Error('识别已取消或超时，未修改布局'));
  signal?.addEventListener('abort', abort, { once: true });
  try {
    check();
    iterator = response.body[Symbol.asyncIterator]();
    const chunks = []; let size = 0;
    while (true) {
      check();
      const next = await Promise.race([bounded(iterator.next()), cancelled]);
      check();
      if (next.done) { complete = true; break; }
      const chunk = Buffer.from(next.value); size += chunk.length;
      if (size > LIMIT) throw Error('模型返回结果过大');
      chunks.push(chunk);
    }
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)); } catch { throw invalid(); }
    const eventStream = /text\/event-stream/i.test(response.headers?.get?.('content-type') || '') || /^\s*(?:data:|:|event:)/.test(text);
    if (eventStream) return parseEventStream(text);
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw invalid(); }
    if (parsed?.error) throw invalid();
    return contentResult(parsed);
  } finally {
    signal?.removeEventListener('abort', abort);
    if (iterator && !complete) {
      // Do not await a stuck provider iterator while cancelling the request.
      try { Promise.resolve(iterator.return?.()).catch(() => {}); } catch {}
    }
  }
}
module.exports = { readFloorplanModelResponse };
