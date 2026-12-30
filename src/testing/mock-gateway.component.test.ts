import WebSocket from 'ws';
import { MockGateway } from './mock-gateway';

const TOKEN = 'mock-token-SECRET-42';

function connect(url: string, token?: string): Promise<{ ws: WebSocket; status?: number; first?: unknown }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
    ws.once('unexpected-response', (_req, res) => {
      resolve({ ws, status: res.statusCode });
      ws.terminate();
    });
    ws.once('error', () => resolve({ ws }));
    ws.once('message', (data) => resolve({ ws, first: JSON.parse(data.toString()) }));
  });
}

const nextMessage = (ws: WebSocket) =>
  new Promise<Record<string, unknown>>((resolve) => ws.once('message', (d) => resolve(JSON.parse(d.toString()))));

describe('MockGateway (technical-architecture 7.2, BitBrat api-gateway.ts at ee2c386)', () => {
  let gw: MockGateway;
  const open: WebSocket[] = [];
  beforeEach(async () => {
    gw = new MockGateway({ token: TOKEN });
    await gw.start();
  });
  afterEach(async () => {
    for (const ws of open.splice(0)) ws.terminate();
    await gw.close();
  });

  it('rejects an upgrade without a bearer token, or with a wrong one, with HTTP 401', async () => {
    expect((await connect(gw.url)).status).toBe(401);
    expect((await connect(gw.url, 'wrong')).status).toBe(401);
    expect(gw.upgrades.map((u) => u.accepted)).toEqual([false, false]);
    expect(gw.connections).toBe(0);
  });

  it('destroys upgrades on any path other than /ws/v1', async () => {
    const r = await connect(gw.url.replace('/ws/v1', '/other'), TOKEN);
    expect(r.status).toBeUndefined();
    expect(gw.connections).toBe(0);
  });

  it('sends connection.ready with the configured permissions and records the upgrade', async () => {
    gw.permissions = ['chat:send'];
    const r = await connect(`${gw.url}?x=1`, TOKEN);
    open.push(r.ws);
    expect(r.first).toMatchObject({ type: 'connection.ready', payload: { user_id: 'sc-link-owner', permissions: ['chat:send'] } });
    expect(gw.upgrades[0]).toMatchObject({ url: '/ws/v1?x=1', accepted: true });
    expect(gw.upgrades[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('can withhold connection.ready', async () => {
    gw.withholdReady = true;
    const ws = new WebSocket(gw.url, { headers: { Authorization: `Bearer ${TOKEN}` } });
    open.push(ws);
    let got = false;
    ws.on('message', () => (got = true));
    await gw.waitFor(() => gw.connections === 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(got).toBe(false);
  });

  it('records frames, ignores heartbeats, and answers a failed id with chat.error echoing it', async () => {
    const { ws } = await connect(gw.url, TOKEN);
    open.push(ws);
    gw.failId('bad-1', 'boom');
    ws.send(JSON.stringify({ type: 'heartbeat' }));
    ws.send(JSON.stringify({ type: 'event.inject.v2', payload: {}, metadata: { id: 'ok-1' } }));
    ws.send(JSON.stringify({ type: 'event.inject.v2', payload: {}, metadata: { id: 'bad-1' } }));
    ws.send('not json');
    const err = await nextMessage(ws);
    expect(err).toMatchObject({ type: 'chat.error', payload: { message: 'boom' }, metadata: { id: 'bad-1' } });
    await gw.waitFor(() => gw.received.length === 4);
    expect(gw.receivedIds()).toEqual(['ok-1', 'bad-1']);
    expect(gw.received[3]).toEqual({ connection: 0, raw: 'not json' });
  });

  it('rejects event.inject.v2 without event:inject like ingress.ts', async () => {
    gw.permissions = [];
    const { ws } = await connect(gw.url, TOKEN);
    open.push(ws);
    ws.send(JSON.stringify({ type: 'event.inject.v2', payload: {}, metadata: { id: 'x' } }));
    expect(await nextMessage(ws)).toMatchObject({ type: 'chat.error', metadata: { id: 'x' } });
  });

  it('sends raw frames and drops every socket on command', async () => {
    const { ws } = await connect(gw.url, TOKEN);
    open.push(ws);
    gw.sendRaw({ type: 'chat.message', payload: { text: 'hi' } });
    expect(await nextMessage(ws)).toMatchObject({ type: 'chat.message' });
    const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
    gw.dropAll();
    expect(await closed).toBe(1006);
    await gw.waitFor(() => gw.openSockets === 0);
  });

  it('answers pings until told to stop', async () => {
    const { ws } = await connect(gw.url, TOKEN);
    open.push(ws);
    const pong = () =>
      new Promise<boolean>((resolve) => {
        const t = setTimeout(() => resolve(false), 50);
        ws.once('pong', () => {
          clearTimeout(t);
          resolve(true);
        });
        ws.ping();
      });
    expect(await pong()).toBe(true);
    gw.answerPings(false);
    expect(await pong()).toBe(false);
    expect(gw.pings).toBe(2);
  });

  it('waitFor rejects after its timeout', async () => {
    await expect(gw.waitFor(() => false, 20, 'nothing')).rejects.toThrow('timed out waiting for nothing');
  });
});
