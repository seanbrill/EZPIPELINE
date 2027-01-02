import { test, mock } from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { smtpProvider } from "../src/services/mail/providers/smtp.js";

const msg = { to: "to@example.com", subject: "Hello", text: "Body" };

test("smtp: the host, port, TLS flag and login reach nodemailer, and the message is sent as given", async () => {
  const sent: unknown[] = [];
  const create = mock.method(nodemailer, "createTransport", () => ({
    sendMail: async (m: unknown) => {
      sent.push(m);
      return {};
    },
  }));
  try {
    const result = await smtpProvider.send(
      { host: "smtp.invalid", port: "465", secure: "true", user: "u", pass: "p", from: '"EZPipeline" <noreply@example.com>' },
      msg,
    );
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(create.mock.calls[0]?.arguments[0], {
      host: "smtp.invalid",
      port: 465,
      secure: true,
      auth: { user: "u", pass: "p" },
    });
    assert.deepEqual(sent, [
      { from: '"EZPipeline" <noreply@example.com>', to: msg.to, subject: msg.subject, text: msg.text, html: undefined },
    ]);
  } finally {
    create.mock.restore();
  }
});

test("smtp: no username sends no auth, and the port defaults to 587", async () => {
  const create = mock.method(nodemailer, "createTransport", () => ({ sendMail: async () => ({}) }));
  try {
    await smtpProvider.send({ host: "smtp.invalid", from: "noreply@example.com" }, msg);
    assert.deepEqual(create.mock.calls[0]?.arguments[0], {
      host: "smtp.invalid",
      port: 587,
      secure: false,
      auth: undefined,
    });
  } finally {
    create.mock.restore();
  }
});

test("smtp: a connection that fails is reported with nodemailer's own words", async () => {
  // Port 1 on loopback refuses at once, so nothing leaves this machine.
  const result = await smtpProvider.send({ host: "127.0.0.1", port: "1", from: "noreply@example.com" }, msg);
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /^SMTP failed: .*ECONNREFUSED/);
});

test("smtp: a missing host is named, not attempted", async () => {
  const result = await smtpProvider.send({ from: "noreply@example.com" }, msg);
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /host/);
});
