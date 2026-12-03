const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const source = fs.readFileSync("src/app/(auth)/signup/page.tsx", "utf8");
const pageJs = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
  },
}).outputText;

function find(element, predicate) {
  if (!element || typeof element !== "object") return;
  if (Array.isArray(element)) {
    for (const child of element) {
      const result = find(child, predicate);
      if (result) return result;
    }
    return;
  }
  return predicate(element) ? element : find(element.props?.children, predicate);
}

async function submit(result) {
  const state = [];
  let cursor = 0;
  const routes = [];
  const exports = {};
  const mocks = {
    react: {
      useState(initial) {
        const at = cursor++;
        if (!(at in state)) state[at] = initial;
        return [state[at], value => { state[at] = value; }];
      },
    },
    "next/link": props => createElement("a", props),
    "next/navigation": { useRouter: () => ({ push: route => routes.push(route) }) },
    "@/lib/supabase/client": { createClient: () => ({ auth: { signUp: async () => result } }) },
  };
  vm.runInNewContext(pageJs, {
    exports,
    window: { location: { origin: "https://walvr-preview.example" } },
    require: id => mocks[id] ?? require(id),
  });
  const render = () => { cursor = 0; return exports.default(); };
  const initial = render();
  find(initial, node => node.props?.id === "agree").props.onChange({ target: { checked: true } });
  await find(render(), node => node.type === "form").props.onSubmit({ preventDefault() {} });
  const page = render();
  return { page, html: renderToStaticMarkup(page), routes };
}

test("new and existing accounts get the same neutral next steps when signup has no session", async () => {
  const fresh = await submit({ data: { session: null, user: { identities: [{}] } }, error: null });
  const duplicate = await submit({ data: { session: null, user: { identities: [] } }, error: null });
  assert.equal(duplicate.html, fresh.html);
  assert.deepEqual(duplicate.routes, []);
  assert.match(duplicate.html, /role="status">If you receive a confirmation email/);
  assert.match(duplicate.html, /href="\/login">Sign in<\/a>/);
  assert.match(duplicate.html, /href="\/forgot-password">reset your password<\/a>/);
  assert.equal(find(duplicate.page, node => node.type === "button").props.disabled, true);
});

test("explicit duplicate errors show the same options without exposing account existence", async () => {
  const neutral = await submit({ data: { session: null }, error: null });
  for (const code of ["user_already_exists", "email_exists"]) {
    const duplicate = await submit({ data: { session: null }, error: { code, message: "User already registered" } });
    assert.equal(duplicate.html, neutral.html);
    assert.deepEqual(duplicate.routes, []);
  }
});

test("a real session still goes to the dashboard and validation errors still allow retry", async () => {
  const signedIn = await submit({ data: { session: {} }, error: null });
  assert.deepEqual(signedIn.routes, ["/dashboard"]);
  assert.doesNotMatch(signedIn.html, /If you receive a confirmation email/);
  const invalid = await submit({ data: { session: null }, error: { code: "weak_password", message: "Use a stronger password" } });
  assert.match(invalid.html, /role="alert"[^>]*>Use a stronger password/);
  assert.equal(find(invalid.page, node => node.type === "button").props.disabled, false);
});
