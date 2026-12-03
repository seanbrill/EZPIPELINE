// What a step inherits from the server: everything but the server's own settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inheritedEnv, isServerSetting } from "../src/services/serverEnv.ts";

const server = {
  PATH: "/usr/local/bin:/usr/bin",
  HOME: "/root",
  DOCKER_HOST: "unix:///var/run/docker.sock",
  HTTPS_PROXY: "http://proxy:3128",
  NODE_ENV: "production",
  PORT: "5001",
  JWT_SECRET: "x".repeat(64),
  LOG_LEVEL: "debug",
  EZP_DATA_DIR: "/data",
  EZP_DESKTOP_TOKEN: "t",
  ANTHROPIC_API_KEY: "k",
  ANTHROPIC_MODEL: "m",
  SMTP_PASS: "p",
  SMTP_HOST: "h",
  ELECTRON_RUN_AS_NODE: "1",
};

test("a step keeps PATH, HOME, the Docker socket and proxies", () => {
  const env = inheritedEnv(server);
  for (const k of ["PATH", "HOME", "DOCKER_HOST", "HTTPS_PROXY"]) assert.equal(env[k], server[k as keyof typeof server]);
});

test("a step never sees the server's secret, mode, port, key or mail password", () => {
  const env = inheritedEnv(server);
  for (const k of ["NODE_ENV", "PORT", "JWT_SECRET", "LOG_LEVEL", "EZP_DATA_DIR", "EZP_DESKTOP_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "SMTP_PASS", "SMTP_HOST", "ELECTRON_RUN_AS_NODE"]) {
    assert.equal(env[k], undefined, `${k} leaked into a step`);
  }
});

test("names that only look alike are a pipeline's, not the server's", () => {
  for (const k of ["NODE_OPTIONS", "APP_PORT", "MY_JWT_SECRET", "EZPIPELINE_URL", "SMTP", "AZURE_CLIENT_SECRET"]) assert.equal(isServerSetting(k), false, k);
});
