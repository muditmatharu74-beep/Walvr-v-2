const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const js = ts.transpileModule(fs.readFileSync("src/app/(auth)/forgot-password/page.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function page({ origin, response, alreadyRequested = false }) {
  const states = ["  qa@example.test  ", alreadyRequested, "", false];
  let stateIndex = 0;
  const calls = [];
  const exports = {};
  vm.runInNewContext(js, {
    exports, URL, window: { location: { origin } },
    require(name) {
      if (name === "react/jsx-runtime") return require(name);
      if (name === "react") return { useState() {
        const index = stateIndex++;
        return [states[index], (value) => { states[index] = value; }];
      } };
      if (name === "next/link") return () => null;
      if (name === "@/lib/supabase/client") return { createClient: () => ({ auth: {
        async resetPasswordForEmail(email, { redirectTo }) {
          calls.push({ email, redirectTo });
          return response();
        },
      } }) };
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  function render() { stateIndex = 0; return exports.default(); }
  function walk(node, predicate) {
    if (predicate(node)) return node;
    const children = node?.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child == null) continue;
      const match = walk(child, predicate);
      if (match !== undefined) return match;
    }
  }
  return {
    calls, states,
    async submit() {
      const form = walk(render(), (node) => node?.type === "form");
      await form.props.onSubmit({ preventDefault() {} });
    },
    hasText(regex) {
      return walk(render(), (node) => typeof node === "string" && regex.test(node)) !== undefined;
    },
  };
}

test("reset requests return to the origin that holds this browser's verifier", async () => {
  for (const origin of ["https://preview.example", "https://walvr.example", "http://localhost:3000"]) {
    const p = page({ origin, response: () => ({ error: null }) });
    await p.submit();
    assert.deepEqual(p.calls, [{ email: "qa@example.test", redirectTo: origin + "/auth/reset-password" }]);
    assert.equal(p.states[1], true);
    assert.equal(p.states[3], false);
    assert.ok(p.hasText(/If a reset email arrives/));
  }
});

test("reset requests don’t reveal whether an email belongs to an account", async () => {
  for (const status of [400, 429, 500]) {
    const p = page({ origin: "https://preview.example", response: () => ({ error: { status, message: "Provider details" } }) });
    await p.submit();
    assert.equal(p.states[1], true);
    assert.ok(p.hasText(/If a reset email arrives/));
    assert.ok(!p.hasText(/Provider details|Reset link sent/));
  }
});

test("an unexpected request failure keeps the form usable without claiming mail delivery", async () => {
  const p = page({ origin: "https://preview.example", response: () => { throw new Error("offline"); } });
  await p.submit();
  assert.equal(p.states[1], false);
  assert.equal(p.states[3], false);
  assert.ok(p.hasText(/Couldn’t request a reset link/));
});
