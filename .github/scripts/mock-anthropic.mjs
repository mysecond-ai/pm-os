// Minimal Anthropic Messages API stand-in so a real Claude Code session can
// run (and fire its hooks) without an API key. Logs every request path.
import http from 'node:http';
const port = Number(process.argv[2] || 8787);
const log = (...a) => console.error('[mock]', ...a);
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    log(req.method, req.url, body.length);
    if (req.url.startsWith('/v1/messages/count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ input_tokens: 10 }));
    }
    if (req.url.startsWith('/v1/messages')) {
      let stream = false, model = 'claude-sonnet-4-5', j = {};
      try { j = JSON.parse(body); stream = !!j.stream; model = j.model || model; } catch {}
      // First main-loop turn: ask for one Write so PostToolUse fires. After the
      // tool result comes back (or for side requests without tools), end.
      const msgs = j.messages || [];
      const last = msgs[msgs.length - 1];
      const sawResult = JSON.stringify(last || {}).includes('tool_result');
      const hasWrite = (j.tools || []).some((t) => t.name === 'Write');
      const wantTool = process.env.MOCK_WRITE && hasWrite && !sawResult;
      const msg = { id: 'msg_mock', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } };
      const text = 'MOCK_OK';
      if (wantTool) {
        const input = { file_path: process.env.MOCK_WRITE, content: 'written by mock\n' };
        log('-> tool_use Write', input.file_path);
        if (!stream) {
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ ...msg, content: [{ type: 'tool_use', id: 'toolu_mock1', name: 'Write', input }], stop_reason: 'tool_use' }));
        }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        const ev = (t, d) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
        ev('message_start', { message: msg });
        ev('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_mock1', name: 'Write', input: {} } });
        ev('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } });
        ev('content_block_stop', { index: 0 });
        ev('message_delta', { delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } });
        ev('message_stop', {});
        return res.end();
      }
      if (!stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ ...msg, content: [{ type: 'text', text }], stop_reason: 'end_turn' }));
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const ev = (t, d) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
      ev('message_start', { message: msg });
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
      ev('message_stop', {});
      return res.end();
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":{"type":"not_found_error","message":"mock"}}');
  });
}).listen(port, '127.0.0.1', () => log('listening', port));
