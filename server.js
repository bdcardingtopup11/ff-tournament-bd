const WebSocket = require("ws");

const PORT = process.env.PORT || 8080;
const wss = new WebSocket.Server({ port: PORT });

const owners = new Map();

function getOwnerMap(ownerEmail) {
  if (!owners.has(ownerEmail)) {
    owners.set(ownerEmail, new Map());
  }
  return owners.get(ownerEmail);
}

function broadcastDevices(ownerEmail) {
  const map = getOwnerMap(ownerEmail);
  const list = [];
  for (const [deviceId, info] of map.entries()) {
    list.push({
      deviceId,
      role: info.role,
      signedInEmail: info.signedInEmail,
      battery: info.battery ?? null,
      online: info.ws && info.ws.readyState === WebSocket.OPEN,
      lastSeen: info.lastSeen
    });
  }

  for (const info of map.values()) {
    if (info.role === "admin" && info.ws.readyState === WebSocket.OPEN) {
      info.ws.send(JSON.stringify({ type: "device_list", devices: list }));
    }
  }
}

wss.on("connection", (ws) => {
  let meta = null;

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    const ownerEmail = (msg.ownerEmail || "").trim().toLowerCase();
    if (!ownerEmail) return;

    if (msg.type === "register") {
      const role = msg.role === "admin" ? "admin" : "client";
      const deviceId = msg.deviceId || `${role}-${Date.now()}`;
      meta = { role, ownerEmail, deviceId };

      const map = getOwnerMap(ownerEmail);
      map.set(deviceId, {
        role,
        signedInEmail: msg.signedInEmail || "unknown",
        battery: msg.battery ?? null,
        lastSeen: Date.now(),
        ws
      });

      broadcastDevices(ownerEmail);
      return;
    }

    if (!meta) return;

    const map = getOwnerMap(meta.ownerEmail);
    const current = map.get(meta.deviceId);
    if (current) {
      current.lastSeen = Date.now();
      if (typeof msg.battery === "number") current.battery = msg.battery;
    }

    if (msg.type === "heartbeat") {
      broadcastDevices(meta.ownerEmail);
      return;
    }

    if (msg.type === "command" && meta.role === "admin") {
      const target = map.get(msg.deviceId);
      if (target && target.ws.readyState === WebSocket.OPEN) {
        target.ws.send(JSON.stringify({
          type: "command",
          deviceId: msg.deviceId,
          action: msg.action,
          payload: msg.payload || null
        }));
      }
      return;
    }

    if (msg.type === "command_ack" && meta.role === "client") {
      for (const info of map.values()) {
        if (info.role === "admin" && info.ws.readyState === WebSocket.OPEN) {
          info.ws.send(JSON.stringify({
            type: "command_ack",
            deviceId: meta.deviceId,
            action: msg.action,
            status: msg.status
          }));
        }
      }
    }
  });

  ws.on("close", () => {
    if (!meta) return;
    const map = getOwnerMap(meta.ownerEmail);
    map.delete(meta.deviceId);
    broadcastDevices(meta.ownerEmail);
  });
});

console.log(`WebSocket server running on port ${PORT}`);
