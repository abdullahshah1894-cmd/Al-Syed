const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const {
  requireAccessKey,
  accessStatus,
  unlockAccess,
  hashAccessKey,
  _resetRateLimitForTests,
} = require("../middleware/accessKey");

const originalKey = process.env.ACCESS_KEY;
const originalHash = process.env.ACCESS_KEY_HASH;

afterEach(() => {
  _resetRateLimitForTests();
  if (originalKey === undefined) delete process.env.ACCESS_KEY;
  else process.env.ACCESS_KEY = originalKey;
  if (originalHash === undefined) delete process.env.ACCESS_KEY_HASH;
  else process.env.ACCESS_KEY_HASH = originalHash;
});

const mockRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
};

test("allows requests when ACCESS_KEY and ACCESS_KEY_HASH are not configured", () => {
  delete process.env.ACCESS_KEY;
  delete process.env.ACCESS_KEY_HASH;
  let nextCalled = false;
  const res = mockRes();
  requireAccessKey({ path: "/products", headers: {} }, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);

  const statusRes = mockRes();
  accessStatus({ headers: {} }, statusRes);
  assert.deepEqual(statusRes.body, { required: false, unlocked: true });
});

test("verifies salted scrypt ACCESS_KEY_HASH without storing plaintext key", () => {
  delete process.env.ACCESS_KEY;
  const secret = "ALSYED-TEST-SECRET-999";
  process.env.ACCESS_KEY_HASH = hashAccessKey(secret);

  const badRes = mockRes();
  unlockAccess({ body: { key: "wrong" }, headers: {}, socket: {} }, badRes);
  assert.equal(badRes.statusCode, 401);

  const okRes = mockRes();
  unlockAccess({ body: { key: secret }, headers: {}, socket: {} }, okRes);
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.unlocked, true);
  assert.ok(okRes.body.accessToken);

  let passed = false;
  requireAccessKey({ path: "/products", headers: { "x-access-token": okRes.body.accessToken } }, mockRes(), () => {
    passed = true;
  });
  assert.equal(passed, true);

  // Rotating ACCESS_KEY_HASH invalidates previous tokens
  process.env.ACCESS_KEY_HASH = hashAccessKey("ALSYED-NEW-KEY");
  const rotatedRes = mockRes();
  let passedAfterRotate = false;
  requireAccessKey({ path: "/products", headers: { "x-access-token": okRes.body.accessToken } }, rotatedRes, () => {
    passedAfterRotate = true;
  });
  assert.equal(passedAfterRotate, false);
  assert.equal(rotatedRes.statusCode, 403);
});

test("blocks login and data routes until unlocked with the configured key", () => {
  delete process.env.ACCESS_KEY_HASH;
  process.env.ACCESS_KEY = "shop-secret-key-2026";

  for (const path of ["/auth/login", "/products", "/bootstrap"]) {
    let nextCalled = false;
    const res = mockRes();
    requireAccessKey({ path, headers: {} }, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, "ACCESS_KEY_REQUIRED");
  }

  for (const path of ["/health", "/auth/access-status", "/auth/unlock"]) {
    let nextCalled = false;
    const res = mockRes();
    requireAccessKey({ path, headers: {} }, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
  }

  const okRes = mockRes();
  unlockAccess({ body: { key: "shop-secret-key-2026" }, headers: {}, socket: {} }, okRes);
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.unlocked, true);
});

test("rate limits repeated failed unlock attempts", () => {
  delete process.env.ACCESS_KEY_HASH;
  process.env.ACCESS_KEY = "shop-secret-key-2026";
  for (let i = 0; i < 10; i++) {
    const res = mockRes();
    unlockAccess({ body: { key: "bad" }, headers: { "x-forwarded-for": "1.2.3.4" } }, res);
    assert.equal(res.statusCode, 401);
  }
  const blocked = mockRes();
  unlockAccess({ body: { key: "shop-secret-key-2026" }, headers: { "x-forwarded-for": "1.2.3.4" } }, blocked);
  assert.equal(blocked.statusCode, 429);
});
