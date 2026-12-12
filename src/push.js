// 新邮件 WebSocket 推送（v1.0.22，借 smail 的形态自研）：
// 一个全局 Durable Object 只广播「有新信」信号（不带收件人/主题/验证码等任何内容），
// 前端收到信号后走原来的 /api/check + 列表接口拉数据，可见性仍由接口按登录态判定，
// 所以游客和注册用户共用一条广播也不会串信。没绑 DO 的部署（旧版/演示直传包）
// 代码自动降级为原来的 30 秒轮询，功能不受影响。
// 免费额度口径：DO 用 SQLite 存储类（免费档可用）+ WebSocket 休眠 API，
// 空闲连接不占 CPU；连接数封顶防滥用，超限直接拒、前端回落轮询。
const MAX_SOCKETS = 200;

export class MailPush {
  constructor(ctx) {
    this.ctx = ctx;
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/notify' && request.method === 'POST') {
      let n = 0;
      for (const ws of this.ctx.getWebSockets()) {
        try { ws.send('{"type":"mail"}'); n++; } catch { /* 坏连接忽略 */ }
      }
      return new Response(JSON.stringify({ ok: true, sent: n }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (request.headers.get('Upgrade') === 'websocket') {
      if (this.ctx.getWebSockets().length >= MAX_SOCKETS) {
        return new Response('too many connections', { status: 503 });
      }
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]); // 休眠 API：空闲不计 CPU
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response('not found', { status: 404 });
  }
  // 客户端不发业务消息；ping 回 pong 供前端探活
  webSocketMessage(ws, message) {
    if (message === 'ping') { try { ws.send('pong'); } catch { /* 忽略 */ } }
  }
  webSocketClose() { /* 休眠 API 自动回收 */ }
  webSocketError() { /* 同上 */ }
}

// 收信后广播（失败静默，绝不影响入库）；env 没绑 MAIL_PUSH 时直接返回
export async function notifyNewMail(env) {
  try {
    if (!env.MAIL_PUSH) return;
    const stub = env.MAIL_PUSH.get(env.MAIL_PUSH.idFromName('global'));
    await stub.fetch('https://mail-push/notify', { method: 'POST' });
  } catch { /* 推送失败前端还有轮询兜底 */ }
}
