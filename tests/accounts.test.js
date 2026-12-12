import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { openAccounts } from '../server/accounts.js';
const original = 'long-original-reader-password', replacement = 'long-replacement-reader-password';

test('accounts preserve the configured administrator, hash credentials and retain UI password changes across restarts', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-accounts-')); let accounts;
  t.after(async () => { accounts?.close(); await rm(dir, { recursive: true, force: true }); });
  accounts = await openAccounts(dir, { username: 'reader', password: original });
  const admin = await accounts.authenticate('READER', original); assert.equal(admin.role, 'admin'); assert.equal(admin.id, '');
  assert.equal(accounts.preferenceOwner(admin), 'user:reader');
  const member = await accounts.create({ username: 'second-reader', password: replacement });
  const visitor = await accounts.authenticate('SECOND-reader', replacement); assert.equal(visitor.userId, member.id); assert.equal(visitor.role, 'user'); assert.ok(visitor.id);
  assert.notEqual(accounts.preferenceOwner(visitor), accounts.preferenceOwner(admin));
  const key = createHash('md5').update(replacement).digest('hex'); assert.equal((await accounts.authenticate('second-reader', key, { sync: true })).userId, member.id);
  assert.equal(await accounts.authenticate('second-reader', 'wrong password'), null);
  const encoded = (await readFile(join(dir, 'accounts.sqlite'))).toString('latin1') + (await readFile(join(dir, 'accounts.sqlite-wal'))).toString('latin1');
  assert.equal(encoded.includes(original), false); assert.equal(encoded.includes(replacement), false); assert.equal(encoded.includes(key), false);
  assert.equal(encoded.includes(createHash('sha256').update(`reader:${original}`).digest('hex')), false, 'administrator recovery metadata must not leave a fast password verifier in the database');
  assert.throws(() => accounts.update(admin.userId, { disabled: true }), /administrator/u);
  await accounts.resetPassword(admin.userId, replacement); accounts.close();
  accounts = await openAccounts(dir, { username: 'reader', password: original });
  assert.equal(await accounts.authenticate('reader', original), null); assert.equal((await accounts.authenticate('reader', replacement)).role, 'admin');
  accounts.close(); accounts = await openAccounts(dir, { username: 'reader', password: 'operator-recovery-password' });
  assert.equal((await accounts.authenticate('reader', 'operator-recovery-password')).userId, admin.userId); assert.equal(accounts.preferenceOwner(accounts.visitorForOwner('')), 'user:reader');
});

test('session cookies expire and revocation also invalidates cached Basic and KOReader credentials', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-sessions-')); let time = Date.now();
  const accounts = await openAccounts(dir, { password: original, now: () => time }); t.after(async () => { accounts.close(); await rm(dir, { recursive: true, force: true }); });
  const member = await accounts.create({ username: 'reader-two', password: replacement }), visitor = await accounts.authenticate(member.username, replacement);
  let cookie, options, basicBlocker;
  const request = (value, authorization = '') => ({ secure: true, ip: 'test', get(name) { return name === 'Cookie' ? value || '' : name === 'Authorization' ? authorization : ''; } });
  const response = { cookie(name, value, config) { if (name === 'langy_session') { cookie = `${name}=${value}`; options = config; } else if (name === 'langy_no_basic') { basicBlocker = `${name}=${value}`; assert.ok(config.maxAge > options.maxAge); } }, clearCookie() {} };
  accounts.issue(request(), response, visitor, { rememberMe: true });
  assert.equal(options.httpOnly, true); assert.equal(options.secure, true); assert.equal(options.sameSite, 'lax');
  assert.equal((await accounts.identify(request(cookie))).userId, member.id);
  accounts.update(member.id, { disabled: true }); assert.equal(await accounts.identify(request(cookie)), null); assert.equal(await accounts.authenticate(member.username, replacement), null);
  accounts.update(member.id, { disabled: false }); assert.equal(await accounts.identify(request(cookie)), null);
  accounts.issue(request(), response, await accounts.authenticate(member.username, replacement), { rememberMe: true }); time += 31 * 86400000;
  assert.equal(await accounts.identify(request(cookie)), null);
  const cachedAdmin = 'Basic ' + Buffer.from(`reader:${original}`).toString('base64');
  assert.equal(await accounts.identify(request(`${cookie}; ${basicBlocker}`, cachedAdmin)), null, 'expired member sessions must not fall back to cached administrator credentials');
  assert.equal((await accounts.identify(request('', cachedAdmin))).role, 'admin', 'Basic clients without browser cookies still work');
  accounts.logout(request(cookie), response);
  assert.equal(await accounts.identify(request(basicBlocker, cachedAdmin)), null, 'sign-out also blocks cached browser credentials');
});

test('Remember me persists for thirty days, session-only sign-ins expire in a day, and replacing a cookie revokes its old token', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-remember-')); let time = Date.now(), accounts;
  const options = { password: original, now: () => time };
  accounts = await openAccounts(dir, options); t.after(async () => { accounts.close(); await rm(dir, { recursive: true, force: true }); });
  const visitor = await accounts.authenticate('reader', original), cookies = new Map();
  const request = (cookie = '') => ({ secure: true, get(name) { return name === 'Cookie' ? cookie : ''; } });
  const response = { cookie(name, value, options) { cookies.set(name, { value, options }); }, clearCookie() {} };
  const sessionCookie = () => 'langy_session=' + cookies.get('langy_session').value;
  accounts.issue(request(), response, visitor); const short = sessionCookie();
  assert.equal(Object.hasOwn(cookies.get('langy_session').options, 'maxAge'), false); assert.equal(accounts.remembered(request(short)), false);
  assert.equal((await accounts.identify(request(short))).username, 'reader');
  time += 25 * 3600000; assert.equal(await accounts.identify(request(short)), null);
  accounts.issue(request(), response, visitor, { rememberMe: true }); const remembered = sessionCookie();
  assert.equal(cookies.get('langy_session').options.maxAge, 30 * 86400000); assert.equal(cookies.get('langy_session').options.httpOnly, true); assert.equal(accounts.remembered(request(remembered)), true);
  accounts.close(); accounts = await openAccounts(dir, options); time += 10 * 86400000;
  assert.equal((await accounts.identify(request(remembered))).username, 'reader');
  accounts.issue(request(remembered), response, visitor);
  assert.equal(await accounts.identify(request(remembered)), null); assert.equal(Object.hasOwn(cookies.get('langy_session').options, 'maxAge'), false);
  const current = sessionCookie(); accounts.logout(request(current), response); assert.equal(await accounts.identify(request(current)), null);
});

test('administrator policies enforce expiry, remembered login, device access and concurrent browser session caps', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-policies-')); let time = Date.now();
  const accounts = await openAccounts(dir, { password: original, now: () => time });
  t.after(async () => { accounts.close(); await rm(dir, { recursive: true, force: true }); });
  const member = await accounts.create({ username: 'limited', password: replacement, allowRemember: false, maxSessions: 1, sessionHours: 2, expiresAt: time + 3600000, storageLimit: 123 });
  const visitor = await accounts.authenticate(member.username, replacement), key = createHash('md5').update(replacement).digest('hex');
  assert.equal(accounts.policyForOwner(visitor.id).storageLimit, 123); assert.equal(accounts.canUseArchiveKey(visitor), false);
  accounts.update(member.id, { sharedArchive: true }); assert.equal(accounts.canUseArchiveKey(visitor), true);
  const request = (cookie = '') => ({ secure: true, get: (name) => name === 'Cookie' ? cookie : '' });
  let cookie, config;
  const response = { cookie(name, value, options) { if (name === 'langy_session') { cookie = `${name}=${value}`; config = options; } } };
  accounts.issue(request(), response, visitor, { rememberMe: true }); const first = cookie;
  assert.equal(Object.hasOwn(config, 'maxAge'), false); assert.equal(accounts.remembered(request(cookie)), false);
  accounts.issue(request(), response, visitor); assert.equal(await accounts.identify(request(first)), null); assert.ok(await accounts.identify(request(cookie)));
  accounts.revokeSessions(member.id); assert.equal(await accounts.identify(request(cookie)), null);
  assert.ok(await accounts.authenticate(member.username, key, { sync: true }));
  accounts.update(member.id, { allowDevices: false }); assert.equal(await accounts.authenticate(member.username, key, { sync: true }), null);
  assert.equal(await accounts.authenticate(member.username, replacement, { source: 'basic:test' }), null);
  assert.ok(await accounts.authenticate(member.username, replacement));
  accounts.update(member.id, { allowRemember: true, rememberDays: 5 }); accounts.issue(request(), response, visitor, { rememberMe: true });
  assert.equal(config.maxAge, 3600000, 'account expiry caps remembered login');
  time += 3600001; assert.equal(await accounts.identify(request(cookie)), null);
  assert.equal(await accounts.authenticate(member.username, replacement), null); assert.equal(accounts.canUseArchiveKey(visitor), false);
  for (const policy of [{storageLimit:-1}, {expiresAt:'tomorrow'}, {maxSessions:0}, {allowRemember:1}, {sessionHours:169}]) assert.throws(() => accounts.update(member.id, policy), {status:422});
});

test('switching preserves independent cookie lifetimes and never restores revoked sessions', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'langy-switch-')); let time = Date.now();
  const accounts = await openAccounts(dir, { password: original, now: () => time });
  t.after(async () => { accounts.close(); await rm(dir, { recursive: true, force: true }); });
  const admin = await accounts.authenticate('reader', original);
  const member = await accounts.create({ username: 'second', password: replacement, allowRemember: false });
  const reader = await accounts.authenticate(member.username, replacement);
  const jar = new Map(), request = () => {
    const cookie = Array.from(jar, ([name, item]) => name + '=' + item.value).join('; ');
    return { secure: true, get: (name) => name === 'Cookie' ? cookie : '' };
  };
  const response = {
    cookie(name, value, options) { jar.set(name, { value, options }); },
    clearCookie(name, options) { assert.equal(options.path, jar.get(name).options.path); jar.delete(name); },
  };
  accounts.issue(request(), response, admin, { rememberMe: true });
  const originalSession = request();
  time += 86400000;
  accounts.issue(request(), response, reader, { keepCurrent: true, rememberMe: true });
  const saved = jar.get('langy_saved_' + admin.userId);
  assert.equal(saved.options.maxAge, 29 * 86400000);
  assert.equal(saved.options.path, '/api/account'); assert.ok(saved.options.httpOnly && saved.options.secure);
  assert.equal(jar.get('langy_session').options.maxAge, undefined);
  assert.deepEqual(accounts.savedUsers(request()), [{ id: admin.userId, username: admin.username }]);
  assert.throws(() => accounts.switchUser(originalSession, response, member.id), /expired/u);
  time += 3600000;
  accounts.switchUser(request(), response, admin.userId);
  assert.equal(jar.get('langy_session').options.maxAge, 29 * 86400000 - 3600000);
  assert.equal(jar.get('langy_saved_' + member.id).options.maxAge, undefined);
  assert.equal((await accounts.identify(request())).userId, admin.userId);
  time += 24 * 3600000;
  assert.deepEqual(accounts.savedUsers(request()), []);
  assert.throws(() => accounts.switchUser(request(), response, member.id), /expired/u);
  accounts.issue(request(), response, reader, { keepCurrent: true });
  accounts.revokeSessions(admin.userId);
  assert.deepEqual(accounts.savedUsers(request()), []);
  assert.throws(() => accounts.switchUser(request(), response, admin.userId), /expired/u);
  assert.equal((await accounts.identify(request())).userId, member.id);
});
