const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');

const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/app/(dashboard)/settings/page.tsx'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
}).outputText;

function render(profile, {profileError = false, quizDone = true, recommended = 'business'} = {}) {
  const stateOverrides = new Map([[0, {email: 'qa@example.test'}], [1, profile], [2, profileError], [8, quizDone], [9, recommended]]);
  let index = 0;
  const module = {exports: {}};
  vm.runInNewContext(code, {
    module, exports: module.exports, process: {env: {}},
    require(id) {
      if (id === 'react') return {...React, useEffect() {}, useState(initial) {
        const i = index++;
        return [stateOverrides.has(i) ? stateOverrides.get(i) : initial, () => {}];
      }};
      if (id === 'next/navigation') return {useRouter: () => ({})};
      if (id === '@/lib/supabase/client') return {};
      return require(id);
    },
  });
  return renderToStaticMarkup(React.createElement(module.exports.default));
}

test('an existing Pro subscription cannot start a second checkout in Settings', () => {
  const html = render({plan: 'pro', credits: 100, stripe_subscription_id: 'sub_test'});
  assert.match(html, /Switching plans isn’t available here yet/);
  assert.match(html, /<button[^>]+disabled=""[^>]*>Current Plan<\/button>/);
  assert.equal((html.match(/<button[^>]+disabled=""[^>]*>Switch unavailable<\/button>/g) ?? []).length, 2);
  assert.doesNotMatch(html, /Get Business/);
});

test('a Free profile with a linked subscription is not offered a second checkout', () => {
  const html = render({plan: 'free', credits: 100, stripe_subscription_id: 'sub_test'}, {quizDone: false});
  assert.match(html, /Switching plans isn’t available here yet/);
  assert.doesNotMatch(html, /Get Business|How often do you post/);
});

test('Free users without a subscription can still start Business checkout', () => {
  const html = render({plan: 'free', credits: 100, stripe_subscription_id: null});
  const button = html.match(/<button[^>]*>Get Business<\/button>/)?.[0];
  assert.ok(button);
  assert.doesNotMatch(button, /disabled/);
});

test('an unknown or failed profile does not show an actionable plan purchase', () => {
  for (const profileError of [false, true]) {
    const html = render(null, {profileError});
    assert.match(html, profileError ? /Refresh Settings/ : /Loading your plan/);
    assert.doesNotMatch(html, /Get Business|Get Starter|Get Pro/);
  }
});
