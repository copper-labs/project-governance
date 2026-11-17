import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertDesktopGitConfiguration, assertDesktopGitEnvironment, assertDesktopGitIdentity, desktopGitEnvironment } from "../src/desktop-git-configuration.ts";

test("managed Git accepts normal repository and worktree settings and rejects executable configuration", { skip: process.platform !== "darwin" }, t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-git-config-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const main = join(root, "main"), linked = join(root, "linked");
  const git = (cwd: string, ...args: string[]) => execFileSync("/usr/bin/git", ["-C", cwd, ...args], {
    env: desktopGitEnvironment({}), stdio: "pipe",
  });
  git(root, "init", "-q", main);
  assert.throws(() => assertDesktopGitIdentity(main), /desktop-git-identity-required/u);
  git(main, "config", "user.name", "Fixture");
  git(main, "config", "user.email", "fixture@example.invalid");
  assertDesktopGitIdentity(main);
  git(main, "commit", "--allow-empty", "-qm", "Baseline");
  git(main, "config", "extensions.worktreeConfig", "true");
  git(main, "worktree", "add", "-qb", "linked-work", linked);
  git(linked, "config", "--worktree", "core.fileMode", "true");
  git(main, "config", "remote.origin.url", "https://example.invalid/repo");
  git(main, "config", "branch.linked-work.merge", "refs/heads/main");
  assertDesktopGitConfiguration(main);
  assertDesktopGitConfiguration(linked);

  for (const [key, value] of [["Core.FSMonitor", "/tmp/nonexistent-monitor"], ["filter.fixture.clean", "cat"],
    ["include.path", "unsafe.conf"], ["includeIf.gitdir:/fixture.path", "unsafe.conf"],
    ["hook.arbitrary.command", "cat"], ["commit.gpgSign", "true"]] as const) {
    git(main, "config", "--local", key, value);
    for (const checkout of [main, linked]) assert.throws(() => assertDesktopGitConfiguration(checkout), /desktop-git-configuration-refused/u);
    git(main, "config", "--local", "--unset", key);
  }
  git(linked, "config", "--worktree", "diff.fixture.textconv", "cat");
  assertDesktopGitConfiguration(main);
  assert.throws(() => assertDesktopGitConfiguration(linked), /desktop-git-configuration-refused/u);
  const config = join(main, ".git", "config"), external = join(root, "config");
  writeFileSync(external, readFileSync(config));
  rmSync(config);
  symlinkSync(external, config);
  assert.throws(() => assertDesktopGitConfiguration(main), /desktop-git-configuration-refused/u);
});

test("managed Git pins system Git and drops ambient redirection, config injection, and helper overrides", () => {
  const env = desktopGitEnvironment({ PATH: "/fixture/bin", HOME: "/fixture/user", GIT_CONFIG_GLOBAL: "/fixture/config",
    GIT_CONFIG_COUNT: "4", GIT_CONFIG_PARAMETERS: "core.fsmonitor=/fixture/monitor",
    GIT_CONFIG_KEY_5: "include.path", GIT_CONFIG_VALUE_5: "/fixture/config",
    GIT_DIR: "/fixture/repo", GIT_INDEX_FILE: "/fixture/index", GIT_EXEC_PATH: "/fixture/bin",
    DEVELOPER_DIR: "/fixture/dev", SDKROOT: "/fixture/sdk", TOOLCHAINS: "custom", xcrun_log: "1" });
  assert.equal(env.PATH, "/usr/bin:/bin:/fixture/bin");
  assert.equal(env.HOME, "/fixture/user");
  assert.equal(env.GIT_CONFIG_GLOBAL, "/dev/null");
  assert.equal(env.GIT_CONFIG_NOSYSTEM, "1");
  assert.equal(env.GIT_ALLOW_PROTOCOL, "");
  assert.equal(env.GIT_CONFIG_KEY_0, "maintenance.auto");
  assert.equal(env.GIT_CONFIG_VALUE_2, "true");
  for (const key of ["GIT_CONFIG_PARAMETERS", "GIT_CONFIG_KEY_5", "GIT_CONFIG_VALUE_5", "GIT_DIR", "GIT_INDEX_FILE", "GIT_EXEC_PATH",
    "DEVELOPER_DIR", "SDKROOT", "TOOLCHAINS", "xcrun_log"]) {
    assert.equal(Object.hasOwn(env, key), false);
  }
  assertDesktopGitEnvironment(env);
  assert.throws(() => assertDesktopGitEnvironment({ ...env, GIT_CONFIG_PARAMETERS: "unsafe" }), /desktop-git-environment-refused/u);
  assert.throws(() => assertDesktopGitEnvironment({ ...env, PATH: "/shadow:/usr/bin:/bin" }), /desktop-git-environment-refused/u);
});
