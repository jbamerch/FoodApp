/**
 * Lightweight Server-Sent Events (SSE) broadcaster for live KDS / OSS screens.
 * Scoped by branchId so multi-branch kitchens only see their own updates.
 */
const clients = new Set();

function subscribe(req, res, branchId = null, orderNumber = null) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const client = {
    res,
    branchId: branchId ? Number(branchId) : null,
    orderNumber: orderNumber ? String(orderNumber).trim().toUpperCase() : null,
  };
  clients.add(client);
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, branchId: client.branchId })}\n\n`);

  const heartbeat = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(client);
  });
}

function broadcast(event, payload) {
  const targetBranch = payload?.branch_id ? Number(payload.branch_id) : null;
  const payloadOrderNum = payload?.order_number ? String(payload.order_number).trim().toUpperCase() : null;
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) {
    if (client.orderNumber) {
      if (payloadOrderNum && client.orderNumber === payloadOrderNum) {
        client.res.write(data);
      }
      continue;
    }
    if (!client.branchId || !targetBranch || client.branchId === targetBranch) {
      client.res.write(data);
    }
  }
}

module.exports = { subscribe, broadcast };
