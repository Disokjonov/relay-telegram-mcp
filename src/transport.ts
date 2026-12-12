export const hosts = ["pluto", "venus", "aurora", "vesta", "flora"].map(dc => dc + ".web.telegram.org");
export async function openSocket(host: string, signal: AbortSignal, request = fetch) {
  if (!hosts.includes(host)) throw new Error("Unsupported data center");
  const result = await request("https://" + host + "/apiws", {
    headers: {Upgrade:"websocket","Sec-WebSocket-Protocol":"binary"}, redirect:"manual", signal
  });
  const ws = (result as Response & {webSocket?: any}).webSocket;
  if (result.status !== 101 || !ws || result.headers.get("Sec-WebSocket-Protocol")?.toLowerCase() !== "binary") {
    if (ws) { ws.accept(); ws.close(1000); }
    throw new Error("upgrade=" + result.status + ", socket=" + Boolean(ws) + ", binary=" + (result.headers.get("Sec-WebSocket-Protocol") === "binary"));
  }
  ws.accept();
  if (signal.aborted) { ws.close(1000); throw new Error("Timed out"); }
  return ws;
}
