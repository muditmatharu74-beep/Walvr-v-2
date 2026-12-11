const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const code = ts.transpileModule(fs.readFileSync("src/app/(auth)/login/page.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;

function setup(signInWithPassword) {
  const states = [" qa@example.test ", " password ", "", false];
  const lock = {current: false};
  const routes = [];
  let index;
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require(id) {
      if (id === "react") return {
        useRef: () => lock,
        useState() { const i = index++; return [states[i], (v) => states[i] = v]; },
      };
      if (id === "next/link") return () => null;
      if (id === "next/navigation") return { useRouter: () => ({push: (path) => routes.push(path)}) };
      if (id === "@/lib/supabase/client") return {createClient: () => ({auth: {signInWithPassword}})};
      return require(id);
    },
  });
  function find(node, predicate) {
    if (predicate(node)) return node;
    const children = Array.isArray(node) ? node : node?.props?.children;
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
    hasLink: path => Boolean(find(render(), n => n?.props?.href === path)),
    states,
    routes,
  };
}

test("login gives everyone the same confirmation and password recovery links", async () => {
  const p = setup(async () => ({error: {message: "Private provider details"}}));
  assert.ok(p.hasLink("/auth/confirmation-help"));
  assert.ok(p.hasLink("/forgot-password"));
  await p.submit();
  assert.match(p.states[2], /recovery links/);
  assert.doesNotMatch(p.states[2], /Private provider details/);
  assert.equal(p.states[3], false);
  assert.deepEqual(p.routes, []);
});

test("a thrown sign-in request unlocks the form and permits a later successful retry", async () => {
  let calls = 0;
  const p = setup(async ({email, password}) => {
    assert.equal(email, "qa@example.test");
    assert.equal(password, " password ");
    if (!calls++) throw new Error("offline");
    return {data: {session: {}}, error: null};
  });
  await p.submit();
  assert.match(p.states[2], /Please try again/);
  assert.equal(p.states[3], false);
  await p.submit();
  assert.deepEqual(p.routes, ["/dashboard"]);
});

test("double submission only calls sign-in once, and a missing session never redirects", async () => {
  let settle;
  const pending = new Promise((resolve) => settle = resolve);
  let calls = 0;
  const p = setup(() => { calls++; return pending; });
  const first = p.submit();
  await p.submit();
  assert.equal(calls, 1);
  settle({data: {session: null}, error: null});
  await first;
  assert.deepEqual(p.routes, []);
  assert.equal(p.states[3], false);
});
