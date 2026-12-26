import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import express from "express";
import app from "../../../../app";
import config from "../../../config";
import { OTP_CONFIG } from "../../../config/otp.config";
import { prisma } from "../../../lib/prisma";
import { errorHandler } from "../../../middleware/errorHandler";
import { rateLimit } from "../../../middleware/security";
import {
  type IEmailPayload,
  hashOtp,
  setEmailTransportForTests,
} from "../../../utils/email.service";
import { getEmailOtpBucketIds } from "../otpRateLimiter";

const TEST_DOMAIN = "otp-test.buildfast.invalid";
const sentEmails = new Map<string, IEmailPayload[]>();
const capturedLogs: string[] = [];
const originalLog = console.log;
const originalError = console.error;

let server: Server;
let baseUrl = "";
let userSeq = 0;

const uniqueEmail = (label: string) =>
  `${label}.${Date.now()}.${++userSeq}@${TEST_DOMAIN}`;

const uniqueUsername = (label: string) =>
  `t_${label}_${++userSeq}_${Date.now().toString(36)}`.slice(0, 45);

const extractOtp = (payload: IEmailPayload): string => {
  const match = payload.text.match(/\b(\d{6})\b/);
  assert.ok(match, "Expected a 6-digit OTP in outbound email text");
  return match[1];
};

const ipBucketId = (scope: string, ip: string, windowMs: number, nowMs = Date.now()) => {
  const period = Math.floor(nowMs / windowMs);
  const secret = config.security.rate_limit_hash_secret || config.jwt.access_secret;
  return createHmac("sha256", secret)
    .update(`${scope}:${ip}:${period}`)
    .digest("hex");
};

const clearIpBuckets = async (scope: string, windowMs: number) => {
  const nowMs = Date.now();
  const ips = ["::1", "127.0.0.1", "::ffff:127.0.0.1", "203.0.113.5", "203.0.113.99"];
  const ids = ips.map((ip) => ipBucketId(scope, ip, windowMs, nowMs));
  await prisma.rateLimitBucket.deleteMany({ where: { id: { in: ids } } });
};

const clearEmailCooldown = async (email: string) => {
  const { cooldownId } = getEmailOtpBucketIds(email.toLowerCase().trim());
  await prisma.rateLimitBucket.deleteMany({ where: { id: cooldownId } });
};

const postJson = async (
  path: string,
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
  targetBaseUrl = baseUrl
) => {
  const response = await fetch(`${targetBaseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });

  const data = (await response.json()) as {
    success: boolean;
    statusCode: number;
    message: string;
    code?: string;
    retryAfterSeconds?: number;
    remainingAttempts?: number;
    data?: Record<string, unknown> | null;
  };

  return {
    status: response.status,
    headers: response.headers,
    body: data,
  };
};

const cleanupTestData = async () => {
  const testUsers = await prisma.user.findMany({
    where: { email: { endsWith: `@${TEST_DOMAIN}` } },
    select: { email: true },
  });

  const bucketIds: string[] = [];
  for (const user of testUsers) {
    const ids = getEmailOtpBucketIds(user.email);
    bucketIds.push(ids.cooldownId, ids.hourId, ids.dayId);
  }
  for (const email of sentEmails.keys()) {
    const ids = getEmailOtpBucketIds(email);
    bucketIds.push(ids.cooldownId, ids.hourId, ids.dayId);
  }

  if (bucketIds.length > 0) {
    await prisma.rateLimitBucket.deleteMany({ where: { id: { in: bucketIds } } });
  }

  await prisma.user.deleteMany({
    where: { email: { endsWith: `@${TEST_DOMAIN}` } },
  });

  await clearIpBuckets("mutations", 60_000);
  await clearIpBuckets("register", 3_600_000);
  await clearIpBuckets("otp-send-ip", OTP_CONFIG.ipSendWindowMs);
  await clearIpBuckets("otp-verify-ip", OTP_CONFIG.ipVerifyWindowMs);
};

const registerViaApi = async (label: string) => {
  await clearIpBuckets("register", 3_600_000);
  await clearIpBuckets("otp-send-ip", OTP_CONFIG.ipSendWindowMs);
  await clearIpBuckets("mutations", 60_000);

  const email = uniqueEmail(label);
  const res = await postJson("/api/users/register", {
    name: `Test ${label}`,
    username: uniqueUsername(label),
    email,
    password: "StrongPassword123!",
  });

  assert.equal(res.status, 201, `Expected 201 register for ${label}, got ${res.status}: ${res.body.message}`);
  const emails = sentEmails.get(email) || [];
  assert.equal(emails.length, 1, "Expected 1 verification email after registration");
  const otp = extractOtp(emails[0]);
  return { email, otp, mail: emails[0] };
};

describe("Email Verification 6-Digit OTP", () => {
  before(async () => {
    console.log = (...args: unknown[]) => {
      capturedLogs.push(args.map(String).join(" "));
    };
    console.error = (...args: unknown[]) => {
      capturedLogs.push(args.map(String).join(" "));
    };

    setEmailTransportForTests(async (payload) => {
      const existing = sentEmails.get(payload.to) || [];
      existing.push(payload);
      sentEmails.set(payload.to, existing);
      return { id: `mock-${Date.now()}` };
    });

    await cleanupTestData();

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    try {
      await cleanupTestData();
    } finally {
      setEmailTransportForTests(null);
      console.log = originalLog;
      console.error = originalError;
      if (server) {
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve()))
        );
      }
      await prisma.$disconnect();
    }
  });

  it("enforces 30-minute expiry and states 30 minutes in email content", async () => {
    const { email, otp, mail } = await registerViaApi("expiry");

    assert.match(mail.text, /30 minutes/i);
    assert.match(mail.html, /30 minutes/i);

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    assert.ok(user.verificationOtpExpires, "verificationOtpExpires should be set");
    const deltaMs = user.verificationOtpExpires.getTime() - Date.now();
    assert.ok(deltaMs > 28 * 60 * 1000 && deltaMs <= 30 * 60 * 1000 + 5_000);

    await prisma.user.update({
      where: { id: user.id },
      data: { verificationOtpExpires: new Date(Date.now() - 1_000) },
    });

    const expiredRes = await postJson("/api/auth/verify-email", { email, otp });
    assert.equal(expiredRes.status, 400);
    assert.equal(expiredRes.body.code, "OTP_EXPIRED");

    const afterExpiry = await prisma.user.findUniqueOrThrow({ where: { email } });
    assert.equal(afterExpiry.verificationOtp, null);
    assert.equal(afterExpiry.verificationOtpExpires, null);
    assert.equal(afterExpiry.isVerified, false);
  });

  it("enforces 5 wrong attempts, invalidates code, and does not permanently lock out the user", async () => {
    const { email, otp } = await registerViaApi("attempts");
    const wrongOtp = otp === "000000" ? "111111" : "000000";

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const res = await postJson("/api/auth/verify-email", { email, otp: wrongOtp });
      assert.equal(res.status, 400);
      assert.equal(res.body.code, "OTP_WRONG");
      assert.equal(res.body.remainingAttempts, OTP_CONFIG.maxVerifyAttempts - attempt);
    }

    const fifthRes = await postJson("/api/auth/verify-email", { email, otp: wrongOtp });
    assert.equal(fifthRes.status, 400);
    assert.equal(fifthRes.body.code, "OTP_MAX_ATTEMPTS");
    assert.equal(fifthRes.body.remainingAttempts, 0);

    // Original correct OTP must now be invalidated
    const afterInvalidated = await postJson("/api/auth/verify-email", { email, otp });
    assert.equal(afterInvalidated.status, 400);
    assert.equal(afterInvalidated.body.code, "OTP_INVALID");

    // User is NOT permanently locked out
    const dbUser = await prisma.user.findUniqueOrThrow({ where: { email } });
    assert.equal(dbUser.activeStatus, "ACTIVE");

    await clearEmailCooldown(email);
    const resendRes = await postJson("/api/auth/resend-verification-otp", { email });
    assert.equal(resendRes.status, 200);

    const newOtp = extractOtp((sentEmails.get(email) || []).at(-1)!);
    const verifyNew = await postJson("/api/auth/verify-email", { email, otp: newOtp });
    assert.equal(verifyNew.status, 200);
  });

  it("prevents reuse of an already used code", async () => {
    const { email, otp } = await registerViaApi("reuse");

    const first = await postJson("/api/auth/verify-email", { email, otp });
    assert.equal(first.status, 200);

    const second = await postJson("/api/auth/verify-email", { email, otp });
    assert.equal(second.status, 400);
    assert.equal(second.body.code, "OTP_INVALID");
  });

  it("invalidates the old code after resend and accepts the new code", async () => {
    const { email, otp: oldOtp } = await registerViaApi("oldcode");

    await clearEmailCooldown(email);
    const resendRes = await postJson("/api/auth/resend-verification-otp", { email });
    assert.equal(resendRes.status, 200);

    const newOtp = extractOtp((sentEmails.get(email) || []).at(-1)!);
    assert.notEqual(newOtp, oldOtp, "Expected resend to issue a fresh OTP code");
    const oldAttempt = await postJson("/api/auth/verify-email", { email, otp: oldOtp });
    assert.equal(oldAttempt.status, 400);
    assert.equal(oldAttempt.body.code, "OTP_WRONG");
    assert.equal(oldAttempt.body.remainingAttempts, OTP_CONFIG.maxVerifyAttempts - 1);

    const newAttempt = await postJson("/api/auth/verify-email", { email, otp: newOtp });
    assert.equal(newAttempt.status, 200);
  });

  it("stores HMAC hash (not plaintext or unsalted SHA-256) and prevents email enumeration", async () => {
    const { email, otp } = await registerViaApi("hmac");
    const dbUser = await prisma.user.findUniqueOrThrow({ where: { email } });

    const expectedHmac = hashOtp(otp, `verify-email:${email}`);
    const unsaltedSha256 = createHash("sha256").update(otp).digest("hex");

    assert.equal(dbUser.verificationOtp, expectedHmac);
    assert.notEqual(dbUser.verificationOtp, otp);
    assert.notEqual(dbUser.verificationOtp, unsaltedSha256);

    const unknownEmail = uniqueEmail("unknown");
    await clearEmailCooldown(email);

    const resendUnverified = await postJson("/api/auth/resend-verification-otp", { email });
    const resendUnknown = await postJson("/api/auth/resend-verification-otp", {
      email: unknownEmail,
    });
    assert.equal(resendUnverified.status, 200);
    assert.equal(resendUnknown.status, 200);
    assert.equal(resendUnverified.body.message, resendUnknown.body.message);
    assert.equal(sentEmails.get(unknownEmail)?.length ?? 0, 0);

    // Verify user, then compare verified vs unknown responses
    const latestOtp = extractOtp((sentEmails.get(email) || []).at(-1)!);
    const verifiedRes = await postJson("/api/auth/verify-email", { email, otp: latestOtp });
    assert.equal(verifiedRes.status, 200);

    await clearEmailCooldown(email);
    const resendVerified = await postJson("/api/auth/resend-verification-otp", { email });
    assert.equal(resendVerified.status, 200);
    assert.equal(resendVerified.body.message, resendUnknown.body.message);

    const verifyAlreadyVerified = await postJson("/api/auth/verify-email", {
      email,
      otp: latestOtp,
    });
    const verifyUnknown = await postJson("/api/auth/verify-email", {
      email: unknownEmail,
      otp: latestOtp,
    });
    assert.equal(verifyAlreadyVerified.status, 400);
    assert.equal(verifyUnknown.status, 400);
    assert.equal(verifyAlreadyVerified.body.code, "OTP_INVALID");
    assert.equal(verifyUnknown.body.code, "OTP_INVALID");
    assert.equal(verifyAlreadyVerified.body.message, verifyUnknown.body.message);
  });

  it("enforces 60s resend cooldown without burning hourly quota", async () => {
    const { email } = await registerViaApi("cooldown");

    const tooSoon = await postJson("/api/auth/resend-verification-otp", { email });
    assert.equal(tooSoon.status, 429);
    assert.equal(tooSoon.body.code, "RATE_LIMITED");
    const retryAfter = Number(tooSoon.headers.get("retry-after"));
    assert.ok(retryAfter >= 1 && retryAfter <= 60, `Expected Retry-After 1..60, got ${retryAfter}`);

    // Verify cooldown rejection did not increment the hourly bucket above 1
    const { hourId } = getEmailOtpBucketIds(email);
    const hourBucket = await prisma.rateLimitBucket.findUnique({ where: { id: hourId } });
    assert.equal(hourBucket?.count, 1);
  });

  it("enforces 5 sends per email per hour", async () => {
    const { email } = await registerViaApi("emailhour");
    await clearIpBuckets("mutations", 60_000);

    // Register already used 1/5; send 4 more allowed resends
    for (let i = 2; i <= OTP_CONFIG.maxSendsPerEmailPerHour; i += 1) {
      await clearEmailCooldown(email);
      const res = await postJson("/api/auth/resend-verification-otp", { email });
      assert.equal(res.status, 200, `Expected send #${i} to succeed`);
    }

    // 6th send must return 429 + Retry-After
    await clearEmailCooldown(email);
    const blocked = await postJson("/api/auth/resend-verification-otp", { email });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, "RATE_LIMITED");
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
  });

  it("enforces 10 sends per email per day", async () => {
    const { email } = await registerViaApi("emailday");
    await clearEmailCooldown(email);
    const { dayId, dayWindowEndMs } = getEmailOtpBucketIds(email);

    await prisma.rateLimitBucket.upsert({
      where: { id: dayId },
      create: {
        id: dayId,
        count: OTP_CONFIG.maxSendsPerEmailPerDay,
        expiresAt: new Date(dayWindowEndMs),
      },
      update: { count: OTP_CONFIG.maxSendsPerEmailPerDay },
    });

    const blocked = await postJson("/api/auth/resend-verification-otp", { email });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, "RATE_LIMITED");
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
  });

  it("enforces 20 sends per IP per hour and ignores untrusted X-Forwarded-For when trust proxy is false", async () => {
    await clearIpBuckets("mutations", 60_000);
    await clearIpBuckets("otp-send-ip", OTP_CONFIG.ipSendWindowMs);

    const nowMs = Date.now();
    const id = ipBucketId("otp-send-ip", "127.0.0.1", OTP_CONFIG.ipSendWindowMs, nowMs);
    await prisma.rateLimitBucket.upsert({
      where: { id },
      create: {
        id,
        count: OTP_CONFIG.maxSendsPerIpPerHour - 1,
        expiresAt: new Date(nowMs + OTP_CONFIG.ipSendWindowMs),
      },
      update: { count: OTP_CONFIG.maxSendsPerIpPerHour - 1 },
    });

    const emailA = uniqueEmail("ip20a");
    const emailB = uniqueEmail("ip20b");

    // 20th request succeeds
    const twentieth = await postJson("/api/auth/resend-verification-otp", { email: emailA });
    assert.equal(twentieth.status, 200);

    // 21st request fails with 429 even with spoofed X-Forwarded-For
    const twentyFirst = await postJson(
      "/api/auth/resend-verification-otp",
      { email: emailB },
      { "X-Forwarded-For": "203.0.113.99" }
    );
    assert.equal(twentyFirst.status, 429);
    assert.equal(twentyFirst.body.code, "RATE_LIMITED");
    assert.ok(Number(twentyFirst.headers.get("retry-after")) >= 1);
  });

  it("uses X-Forwarded-For only when trust proxy is enabled", async () => {
    await clearIpBuckets("trusted-proxy-test", 60_000);

    const proxyApp = express();
    proxyApp.set("trust proxy", 1);
    proxyApp.use(express.json());
    proxyApp.post("/limit", rateLimit("trusted-proxy-test", 1, 60_000), (_req, res) => {
      res.status(200).json({ success: true });
    });
    proxyApp.use(errorHandler);

    const proxyServer = await new Promise<Server>((resolve) => {
      const s = proxyApp.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const proxyUrl = `http://127.0.0.1:${(proxyServer.address() as AddressInfo).port}`;
      const firstFromClientA = await postJson(
        "/limit",
        {},
        { "X-Forwarded-For": "203.0.113.5" },
        proxyUrl
      );
      const secondFromClientA = await postJson(
        "/limit",
        {},
        { "X-Forwarded-For": "203.0.113.5" },
        proxyUrl
      );
      const firstFromClientB = await postJson(
        "/limit",
        {},
        { "X-Forwarded-For": "203.0.113.99" },
        proxyUrl
      );

      assert.equal(firstFromClientA.status, 200);
      assert.equal(secondFromClientA.status, 429);
      assert.ok(Number(secondFromClientA.headers.get("retry-after")) >= 1);
      assert.equal(firstFromClientB.status, 200);
    } finally {
      await clearIpBuckets("trusted-proxy-test", 60_000);
      await new Promise<void>((resolve, reject) =>
        proxyServer.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it("enforces 30 verify requests per IP per 10 minutes", async () => {
    await clearIpBuckets("mutations", 60_000);
    await clearIpBuckets("otp-verify-ip", OTP_CONFIG.ipVerifyWindowMs);

    const nowMs = Date.now();
    const id = ipBucketId("otp-verify-ip", "127.0.0.1", OTP_CONFIG.ipVerifyWindowMs, nowMs);
    await prisma.rateLimitBucket.upsert({
      where: { id },
      create: {
        id,
        count: OTP_CONFIG.maxVerifyPerIpPer10Min - 1,
        expiresAt: new Date(nowMs + OTP_CONFIG.ipVerifyWindowMs),
      },
      update: { count: OTP_CONFIG.maxVerifyPerIpPer10Min - 1 },
    });

    const email = uniqueEmail("verify30");
    // 30th request passes rate limiter (reaches OTP_INVALID 400)
    const thirtieth = await postJson("/api/auth/verify-email", { email, otp: "123456" });
    assert.equal(thirtieth.status, 400);

    // 31st request is rate limited with 429 + Retry-After
    const thirtyFirst = await postJson("/api/auth/verify-email", { email, otp: "123456" });
    assert.equal(thirtyFirst.status, 429);
    assert.equal(thirtyFirst.body.code, "RATE_LIMITED");
    assert.ok(Number(thirtyFirst.headers.get("retry-after")) >= 1);
  });

  it("handles concurrent verify requests atomically (valid and wrong codes)", async () => {
    await clearIpBuckets("otp-verify-ip", OTP_CONFIG.ipVerifyWindowMs);
    await clearIpBuckets("mutations", 60_000);

    const validCase = await registerViaApi("concurvalid");
    const validResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        postJson("/api/auth/verify-email", { email: validCase.email, otp: validCase.otp })
      )
    );
    const okCount = validResults.filter((r) => r.status === 200).length;
    const failCount = validResults.filter((r) => r.status === 400).length;
    assert.equal(okCount, 1, `Expected exactly 1 concurrent 200, got ${okCount}`);
    assert.equal(failCount, 4, `Expected exactly 4 concurrent 400s, got ${failCount}`);

    const wrongCase = await registerViaApi("concurwrong");
    const wrongOtp = wrongCase.otp === "222222" ? "333333" : "222222";
    const wrongResults = await Promise.all(
      Array.from({ length: 8 }, () =>
        postJson("/api/auth/verify-email", { email: wrongCase.email, otp: wrongOtp })
      )
    );
    assert.ok(wrongResults.every((r) => r.status === 400));
    assert.equal(
      wrongResults.filter((r) => r.body.code === "OTP_MAX_ATTEMPTS").length,
      1,
      "Expected exactly one request to hit the 5th attempt invalidation"
    );

    const followUp = await postJson("/api/auth/verify-email", {
      email: wrongCase.email,
      otp: wrongCase.otp,
    });
    assert.equal(followUp.status, 400);
    assert.equal(followUp.body.code, "OTP_INVALID");
  });

  it("never logs any generated 6-digit OTP", () => {
    const allOtps: string[] = [];
    for (const mails of sentEmails.values()) {
      for (const mail of mails) {
        allOtps.push(extractOtp(mail));
      }
    }
    assert.ok(allOtps.length > 0, "Expected at least one generated OTP to check against logs");

    const joinedLogs = capturedLogs.join("\n");
    for (const otp of allOtps) {
      assert.ok(!joinedLogs.includes(otp), `OTP code was leaked to logs!`);
    }
  });
});
