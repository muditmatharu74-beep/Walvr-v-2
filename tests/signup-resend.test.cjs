const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const code = ts.transpileModule(fs.readFileSync("src/app/auth/confirmation-help/page.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;

function setup(resend) {
  const states = [" qa@example.test ", "idle"];
  const lock = {current: false};
  let index;
  const exports = {};
  vm.runInNewContext(code, {
    exports, URL, window: {location: {origin: "https://preview.example"}},
    require(id) {
      if (id === "react") return {
        useRef: () => lock,
        useState() { const i = index++; return [states[i], (v) => states[i] = v]; },
      };
      if (id === "next/link") return () => null;
      if (id === "@/lib/supabase/client") return {createClient: () => ({auth: {resend}})};
      return require(id);
    },
  });
  function find(node, predicate) {
    if (predicate(node)) return node;
    const children = node?.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child != null) {
        const hit = find(child, predicate);
        if (hit !== undefined) return hit;
      }
    }
  }
  function render() {index = 0; return exports.default();}
  return {
    submit: () => find(render(), n => n?.type === "form").props.onSubmit({preventDefault() {}}),
    hasText: (text) => Boolean(find(render(), n => typeof n === "string" && n.includes(text))),
    states,
  };
}

test("resend is explicit, keeps the exact origin, and suppresses duplicate clicks", async () => {
  const calls = [];
  let complete;
  const arm = new Promise(resolve => complete = resolve);
  const p = setup(async (args) => {calls.push(args); await arm; return {error: null};});
  assert.equal(calls.length, 0);
  const first = p.submit();
  await p.submit();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "signup");
  assert.equal(calls[0].email, "qa@example.test");
  assert.equal(calls[0].options.emailRedirectTo, "https://preview.example/auth/callback");
  complete();
  await first;
  await p.submit();
  assert.equal(calls.length, 1);
  assert.ok(p.hasText("If a new confirmation email arrives"));
});

test("a provider response cannot expose the account or claim an email was sent", async () => {
  const p = setup(async () => ({error: {code: "user_not_found", message: "No such account"}}));
  await p.submit();
  assert.ok(p.hasText("If a new confirmation email arrives"));
  assert.ok(!p.hasText("No such account"));
});

test("an unexpected failure permits a later explicit retry", async () => {
  let calls = 0;
  const p = setup(async () => {if (!calls++) throw new Error("offline");});
  await p.submit();
  assert.ok(p.hasText("Please try again"));
  await p.submit();
  assert.ok(p.hasText("If a new confirmation email arrives"));
  assert.equal(calls, 2);
});
