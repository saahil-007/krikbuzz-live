import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApiApp } from './app.ts';
import { hashPassword } from './auth/service.ts';
import { InMemoryBus } from './bus/index.ts';
import { MemoryMatchStore } from './db/index.ts';
import { DemoSimulator } from './simulator/demo.ts';

async function startTestServer(authRateLimitMax = 20) {
  const store = new MemoryMatchStore();
  const bus = new InMemoryBus();
  await store.init();

  const adminHash = await hashPassword('AdminPass123!');
  await store.ensureAdminUser('admin@krikbuzz.test', adminHash, 'Match Control');

  const sim = new DemoSimulator(store, bus, { intervalMs: 60_000 });
  await sim.init();

  const jwtSecret = 'test-secret-with-more-than-16-chars';
  const app = createApiApp({
    store,
    simulator: sim,
    jwtSecret,
    authRateLimitMax,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    store,
    cleanup: async () => {
      await sim.stop();
      await bus.close();
      await store.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test('signup always creates fan role, rejects duplicate email (409) and invalid input (400)', async () => {
  const srv = await startTestServer();
  try {
    // Attempt privilege escalation via body role: 'admin'
    const res1 = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'FanOne@Example.com',
        password: 'password123',
        name: 'Rohan',
        role: 'admin',
      }),
    });
    assert.equal(res1.status, 201);
    const body1 = (await res1.json()) as { token: string; user: { email: string; role: string; name: string } };
    assert.equal(body1.user.role, 'fan');
    assert.equal(body1.user.email, 'fanone@example.com');
    assert.equal(body1.user.name, 'Rohan');
    assert(body1.token.length > 20);

    // Duplicate email (case-insensitive) -> 409
    const resDup = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fanone@example.com',
        password: 'password123',
        name: 'Duplicate',
      }),
    });
    assert.equal(resDup.status, 409);

    // Invalid input (short password) -> 400
    const resBad = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'bad@example.com',
        password: '123',
        name: 'Bad',
      }),
    });
    assert.equal(resBad.status, 400);
  } finally {
    await srv.cleanup();
  }
});

test('login validates credentials (401 on bad password/unknown email, 200 on valid) and /me verifies token', async () => {
  const srv = await startTestServer();
  try {
    const signupRes = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'meera@example.com',
        password: 'securepassword1',
        name: 'Meera',
      }),
    });
    assert.equal(signupRes.status, 201);

    const wrongPw = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'meera@example.com',
        password: 'wrongpassword',
      }),
    });
    assert.equal(wrongPw.status, 401);

    const unknownUser = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'nobody@example.com',
        password: 'securepassword1',
      }),
    });
    assert.equal(unknownUser.status, 401);

    const okLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'meera@example.com',
        password: 'securepassword1',
      }),
    });
    assert.equal(okLogin.status, 200);
    const loginData = (await okLogin.json()) as { token: string; user: { role: string } };
    assert.equal(loginData.user.role, 'fan');

    const meUnauthorized = await fetch(`${srv.baseUrl}/api/auth/me`);
    assert.equal(meUnauthorized.status, 401);

    const meAuthorized = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginData.token}` },
    });
    assert.equal(meAuthorized.status, 200);
    const meJson = (await meAuthorized.json()) as { user: { email: string; role: string } };
    assert.equal(meJson.user.email, 'meera@example.com');
    assert.equal(meJson.user.role, 'fan');
  } finally {
    await srv.cleanup();
  }
});

test('POST /api/matches/demo/simulate enforces guest 401, fan 403, and admin 200 for step/wicket/pause/resume', async () => {
  const srv = await startTestServer();
  try {
    // 1. Guest -> 401
    const guestRes = await fetch(`${srv.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'step' }),
    });
    assert.equal(guestRes.status, 401);

    // 2. Fan -> 403
    const fanSignup = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan@example.com',
        password: 'password123',
        name: 'Fan',
      }),
    });
    const fanJson = (await fanSignup.json()) as { token: string };

    const fanSim = await fetch(`${srv.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanJson.token}`,
      },
      body: JSON.stringify({ action: 'step' }),
    });
    assert.equal(fanSim.status, 403);

    // 3. Seeded Admin -> 200
    const adminLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@krikbuzz.test',
        password: 'AdminPass123!',
      }),
    });
    assert.equal(adminLogin.status, 200);
    const adminJson = (await adminLogin.json()) as { token: string; user: { role: string } };
    assert.equal(adminJson.user.role, 'admin');

    const stepRes = await fetch(`${srv.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminJson.token}`,
      },
      body: JSON.stringify({ action: 'step' }),
    });
    assert.equal(stepRes.status, 200);
    const stepBody = (await stepRes.json()) as { ok: boolean; ball: { seq: number } };
    assert.equal(stepBody.ok, true);
    assert.equal(stepBody.ball.seq, 1);

    const wicketRes = await fetch(`${srv.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminJson.token}`,
      },
      body: JSON.stringify({ action: 'wicket' }),
    });
    assert.equal(wicketRes.status, 200);
    const wicketBody = (await wicketRes.json()) as { ball: { seq: number; wicket: unknown } };
    assert.equal(wicketBody.ball.seq, 2);
    assert.ok(wicketBody.ball.wicket);

    const pauseRes = await fetch(`${srv.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminJson.token}`,
      },
      body: JSON.stringify({ action: 'pause' }),
    });
    assert.equal(pauseRes.status, 200);
    assert.equal(((await pauseRes.json()) as { paused: boolean }).paused, true);

    const resumeRes = await fetch(`${srv.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminJson.token}`,
      },
      body: JSON.stringify({ action: 'resume' }),
    });
    assert.equal(resumeRes.status, 200);
    assert.equal(((await resumeRes.json()) as { paused: boolean }).paused, false);
  } finally {
    await srv.cleanup();
  }
});

test('auth routes enforce rate limit (429 with Retry-After)', async () => {
  const srv = await startTestServer(3);
  try {
    for (let i = 0; i < 3; i++) {
      const res = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'password123' }),
      });
      assert.equal(res.status, 401);
    }

    const blocked = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'password123' }),
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  } finally {
    await srv.cleanup();
  }
});
