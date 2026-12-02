import assert from 'node:assert/strict';
import test from 'node:test';

import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
} from '../state/activeBrokerSession';
import { sendEmail } from './email';
import {
  deleteMail,
  listMail,
  MailServiceUnavailableError,
  MailUnauthenticatedError,
  mapMailList,
  mapMailMessage,
  markMailRead,
  replyMail,
} from './mail';

const activateMockSession = () =>
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-mail',
      accountLogin: '9003',
      apiBase: 'https://services.broker-mail.example/api/v2',
      feedWsBase: 'wss://services.broker-mail.example/ws/feed',
      feedStatusUrl: 'https://services.broker-mail.example/ws/feed/status',
      servicesDomain: 'services.broker-mail.example',
      investor: false,
      configVersion: 'cfg-1',
    },
    {
      accessToken: 'mail-jwt',
      refreshToken: '',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );

let originalFetch: typeof globalThis.fetch;

test.beforeEach(() => {
  __resetActiveBrokerSessionForTests();
  originalFetch = globalThis.fetch;
});

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  __resetActiveBrokerSessionForTests();
});

test('mapMailMessage and mapMailList normalize heterogeneous payloads and sort newest first', () => {
  assert.equal(mapMailMessage(null), null);
  assert.equal(mapMailMessage({ subject: 'Missing ID' }), null);

  const list = mapMailList({
    mails: [
      { id: 101, from: 'Desk', subject: 'Older', body: 'Hello', timestamp: 1700000100, read: false },
      { mail_id: '102', sender: 'Support', title: 'Newer', content: 'Update', created_at: 1700000500, is_read: 1 },
      { subject: 'Invalid row without id' },
    ],
  });

  assert.equal(list.length, 2);
  assert.equal(list[0].id, '102');
  assert.equal(list[0].read, true);
  assert.equal(list[0].from, 'Support');
  assert.equal(list[1].id, '101');
  assert.equal(list[1].read, false);
});

test('listMail fails cleanly when unauthenticated, 401/403, or when /api/v2/mail is unavailable', async () => {
  await assert.rejects(() => listMail(), MailUnauthenticatedError);

  activateMockSession();
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ message: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof globalThis.fetch;

  await assert.rejects(() => listMail(), MailUnauthenticatedError);

  activateMockSession();
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ message: 'Forbidden' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof globalThis.fetch;

  await assert.rejects(() => listMail(), MailUnauthenticatedError);

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ message: 'Mailbox disabled' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof globalThis.fetch;

  await assert.rejects(() => listMail(), MailServiceUnavailableError);
});

test('listMail, markMailRead, deleteMail, replyMail, and sendEmail hit /api/v2/mail endpoints', async () => {
  activateMockSession();

  const calls: Array<{ url: string; method: string; body?: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url, method, body });

    if (url.endsWith('/api/v2/mail') && method === 'GET') {
      return new Response(
        JSON.stringify([
          { id: 'm-1', from: 'Broker Desk', subject: 'Margin Notice', body: 'Details', timestamp: 1700001000, read: false },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.endsWith('/api/v2/mail/m-1/read') && method === 'POST') {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    if (url.endsWith('/api/v2/mail/m-1') && method === 'DELETE') {
      return new Response(JSON.stringify({ deleted: true }), { status: 200 });
    }

    if (url.endsWith('/api/v2/mail/reply') && method === 'POST') {
      return new Response(
        JSON.stringify({ success: true, message: 'Reply queued', id: 'm-2' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ error: 'Unexpected call' }), { status: 500 });
  }) as typeof globalThis.fetch;

  const inbox = await listMail();
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].id, 'm-1');

  const marked = await markMailRead('m-1');
  assert.deepEqual(marked, { id: 'm-1', read: true });

  const reply = await replyMail({ mailId: 'm-1', to: 'Broker Desk', subject: 'Re: Margin Notice', body: 'Received.' });
  assert.equal(reply.success, true);
  assert.equal(reply.id, 'm-2');

  const emailCompat = await sendEmail({
    account: '9003',
    to: 'desk@broker.example',
    to_name: 'Desk',
    subject: 'Re: Inquiry',
    body: 'Following up.',
  });
  assert.equal(emailCompat.success, true);

  const deleted = await deleteMail('m-1');
  assert.deepEqual(deleted, { id: 'm-1', deleted: true });

  assert.equal(calls.some((call) => call.url.includes('/email/send')), false);
  assert.equal(calls.filter((call) => call.url.endsWith('/api/v2/mail/reply')).length, 2);
});
