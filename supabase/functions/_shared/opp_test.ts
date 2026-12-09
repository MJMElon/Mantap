import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { ApiError } from './common.ts';
import { findWorker, oppCheck, type OppWorker, type WorkerLink, oppPlace } from './opp.ts';

type Call = { url: string; init: RequestInit };
function fake(status: number, body: unknown, calls: Call[] = []) {
  return ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
  }) as unknown as typeof fetch;
}
const deps = (f: typeof fetch, logs: string[] = []) => ({ url: 'https://opispro.test/', token: 'KEY', fetch: f, log: (m: string) => logs.push(m) });
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof ApiError ? `${e.code}/${e.status}` : 'other'; } };
const OK = { error_no: 0, status: 'ok', data: { worker_id: 1234, name: 'AHMAD BIN ALI', username: 'ahmad12', company_id: 5, location_id: 17, serial_no: 'W0123' } };

Deno.test('right password: the worker, and the request follows the guide', async () => {
  const calls: Call[] = [];
  const w = await oppCheck('Ahmad12', 'secret', '1.2.3.4', deps(fake(200, OK, calls)));
  assertEquals(w, OK.data);
  assertEquals(calls[0].url, 'https://opispro.test/api/application/opp-worker-auth/login');
  const h = calls[0].init.headers as Record<string, string>;
  assertEquals([h.Authorization, h['Content-Type'], h.Accept, h['X-Client-IP']], ['Bearer KEY', 'application/json', 'application/json', '1.2.3.4']);
  assertEquals(JSON.parse(String(calls[0].init.body)), { username: 'Ahmad12', password: 'secret' }); // sent as typed
});

Deno.test('OPISPRO error numbers become the right messages', async () => {
  const cases: [number, string][] = [[2001, 'err_empty_pw/400'], [3001, 'err_wrong/401'], [3002, 'err_opp_inactive/403'], [3003, 'err_opp_hr/403'], [4290, 'err_opp_wait/429'], [9999, 'err_opp_unavailable/503']];
  for (const [n, want] of cases) assertEquals(await code(oppCheck('a', 'b', '', deps(fake(200, { error_no: n, message: 'x', data: [] })))), want, String(n));
});

Deno.test('bad API key, server down, not JSON, not set up: "unavailable", and the password is never logged', async () => {
  const logs: string[] = [];
  assertEquals(await code(oppCheck('a', 'pw-SECRET', '', deps(fake(401, { message: 'Unauthenticated.' }), logs))), 'err_opp_unavailable/503');
  assertEquals(await code(oppCheck('a', 'pw-SECRET', '', deps((() => Promise.reject(new TypeError('dns'))) as unknown as typeof fetch, logs))), 'err_opp_unavailable/503');
  assertEquals(await code(oppCheck('a', 'pw-SECRET', '', deps(fake(502, '<html>bad gateway</html>'), logs))), 'err_opp_unavailable/503');
  assertEquals(await code(oppCheck('a', 'pw-SECRET', '', deps(fake(200, { error_no: 0, data: {} }), logs))), 'err_opp_unavailable/503');
  assertEquals(await code(oppCheck('a', 'pw-SECRET', '', { url: '', token: '', log: (m) => logs.push(m) })), 'err_opp_unavailable/503');
  assertEquals(logs.some((l) => l.includes('pw-SECRET') || l.includes('KEY')), false);
  assertEquals(logs.some((l) => l.includes('401')), true);
});

function store(rows: { id: number; email: string; oppId: string }[]) {
  const saved: [number, string][] = [];
  const created: string[] = [];
  const link: WorkerLink = {
    byOppId: (id) => Promise.resolve(rows.filter((r) => r.oppId === id)),
    byEmail: (email) => Promise.resolve(rows.find((r) => r.email === email) ?? null),
    save: (id, oppId) => { saved.push([id, oppId]); return Promise.resolve(); },
    create: (o, email) => { created.push(`${email}#${o.worker_id}`); return Promise.resolve(); },
  };
  return { link, saved, created };
}
const opp = (worker_id: number, username: string): OppWorker => ({ worker_id, username, name: '', company_id: null, location_id: null, serial_no: null });
const emailOf = (id: string) => `${id}@psms.app`;

Deno.test('matched by Opispro Worker ID first (whatever the User ID)', async () => {
  const { link, saved } = store([{ id: 1, email: 'old.id@psms.app', oppId: '1234' }, { id: 2, email: 'ahmad12@psms.app', oppId: '' }]);
  assertEquals(await findWorker(opp(1234, 'ahmad12'), emailOf, link), 'old.id@psms.app');
  assertEquals(saved, []);
});

Deno.test('first sign-in: same User ID (any letter case) is linked and saved', async () => {
  const { link, saved } = store([{ id: 2, email: 'ahmad12@psms.app', oppId: '' }]);
  assertEquals(await findWorker(opp(1234, 'Ahmad12'), emailOf, link), 'ahmad12@psms.app');
  assertEquals(saved, [[2, '1234']]);
});

Deno.test('OPP company / location → Intranet company / location (by their Opispro IDs)', () => {
  const cos = [{ id: 'A', name: 'Niah Plantation', opispro_id: '5' }, { id: 'B', name: 'Rait Sdn Bhd', opispro_id: '7', location_id: '30' }, { id: 'C', name: 'Old', opispro_id: '9', is_active: false }];
  const locs = [{ company_id: 'A', name: 'Ulu Niah Estate', location_id: '17' }, { company_id: 'A', name: 'Batu Niah Nursery', location_id: '18' }, { company_id: 'B', name: 'X', location_id: '17' }];
  assertEquals(oppPlace({ company_id: 5, location_id: 17 }, cos, locs), { companyId: 'A', estates: ['Ulu Niah Estate'] });
  assertEquals(oppPlace({ company_id: 5, location_id: 99 }, cos, locs), { companyId: 'A', estates: ['Niah Plantation'] });
  assertEquals(oppPlace({ company_id: 7, location_id: 30 }, cos, locs), { companyId: 'B', estates: ['Rait Sdn Bhd'] });
  assertEquals(oppPlace({ company_id: 9, location_id: 1 }, cos, locs), null);
  assertEquals(oppPlace({ company_id: null, location_id: 17 }, cos, locs), null);
});

Deno.test('not in Mantap yet: added as a new worker waiting for setup', async () => {
  const s = store([]);
  assertEquals(await findWorker(opp(1234, 'Ahmad12'), emailOf, s.link), 'ahmad12@psms.app');
  assertEquals(s.created, ['ahmad12@psms.app#1234']);
  assertEquals(await code(findWorker(opp(1234, 'bad name!'), emailOf, store([]).link)), 'err_opp_not_set_up/403');
});

Deno.test('the User ID belongs to another OPIS+ worker, or two workers share an ID', async () => {
  assertEquals(await code(findWorker(opp(1234, 'ahmad12'), emailOf, store([{ id: 2, email: 'ahmad12@psms.app', oppId: '999' }]).link)), 'err_opp_mismatch/403');
  assertEquals(await code(findWorker(opp(1234, 'x'), emailOf, store([{ id: 1, email: 'a@psms.app', oppId: '1234' }, { id: 2, email: 'b@psms.app', oppId: '1234' }]).link)), 'err_opp_mismatch/403');
});
