const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, env, mocks = {}) {
  const mod = {exports: {}};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  }}).outputText;
  vm.runInNewContext(code, {module: mod, exports: mod.exports,
    require: id => mocks[id] ?? require(id), process: {env}, URL,
    console: {error() {}},
  });
  return mod.exports;
}

async function submit(kind, env, authenticated = true, body = {priceId: 'configured', returnUrl: 'https://attacker.example'}, origin = 'https://attacker.example', amount = 4999, billing = {}) {
  if (env.VERCEL_ENV === "preview") env = {STRIPE_SECRET_KEY: "sk_test_fixture", ...env};
  const calls = [];
  const lookups = [];
  const stripe = {subscriptions: {list: async args => {
    lookups.push(args);
    if (billing.lookupError) throw new Error('Stripe unavailable');
    return {data: (billing.statuses ?? []).map(status => ({status})), has_more: billing.hasMore ?? false};
  }}, prices: {retrieve: async () => ({
    active: true, currency: 'usd', unit_amount: amount, billing_scheme: 'per_unit',
    recurring: {interval: 'month', interval_count: 1, usage_type: 'licensed'},
  })}, checkout: {sessions: {create: async args => {
    calls.push(args); return {url: 'https://checkout.stripe.com/example'};
  }}}};
  const q = {select() {return q}, eq() {return q},
    single: async () => ({data: {plan: 'free', stripe_customer_id: null, stripe_subscription_id: null, ...billing.profile}, error: null})};
  const db = {auth: {getUser: async () => ({data: {user: authenticated ? {id: 'owner'} : null}})}, from: () => q};
  const mocks = {
    stripe: class {constructor() {return stripe}},
    '@/lib/supabase/server': {createClient: async () => db},
    '@/lib/billing/prices': {subscriptionPlan: id => id ? ({plan: id === 'server_business' ? 'business' : 'studio'}) : undefined,
      advertisedMonthlyCents: {business: 4999}, topupCredits: () => 500},
    '@/lib/billing/checkout-origin': load('src/lib/billing/checkout-origin.ts', env),
    'next/server': {NextResponse: {json: (body, init) => Response.json(body, init)}},
  };
  const route = load(`src/app/api/${kind}/route.ts`, env, mocks);
  const response = await route.POST(new Request('https://attacker.example/api/' + kind, {
    method: 'POST', headers: {Origin: origin, Host: 'attacker.example'},
    body: JSON.stringify(body),
  }));
  return {response, calls, lookups};
}

test('subscriptions and top-ups return to the preview deployment, ignoring client return URLs', async () => {
  for (const kind of ['checkout', 'topup']) {
    const result = await submit(kind, {VERCEL_ENV: 'preview', VERCEL_URL: 'walvr-reviewed.vercel.app',
      NEXT_PUBLIC_APP_URL: 'https://main.example'});
    assert.equal(result.response.status, 200);
    assert.equal(result.calls[0].success_url, `https://walvr-reviewed.vercel.app/dashboard?${kind === 'checkout' ? 'upgraded=true&session_id={CHECKOUT_SESSION_ID}' : 'topup=success'}`);
    assert.equal(result.calls[0].cancel_url, 'https://walvr-reviewed.vercel.app/settings');
  }
});

test('missing or malformed preview configuration fails before creating a Stripe session', async () => {
  for (const kind of ['checkout', 'topup']) for (const hostname of [undefined, 'evil.example', 'ok.vercel.app/path', 'ok.vercel.app@evil.example']) {
    const result = await submit(kind, {VERCEL_ENV: 'preview', VERCEL_URL: hostname, NEXT_PUBLIC_APP_URL: 'https://main.example'});
    assert.equal(result.response.status, 500);
    assert.equal(result.calls.length, 0);
  }
});

test('production uses its configured HTTPS origin; untrusted configuration fails closed', async () => {
  for (const kind of ['checkout', 'topup']) {
    const result = await submit(kind, {VERCEL_ENV: 'production', NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://walvr.example/'});
    assert.equal(result.response.status, 200);
    assert.equal(result.calls[0].cancel_url, 'https://walvr.example/settings');
    for (const url of [undefined, 'http://walvr.example', 'https://user:pass@walvr.example', 'https://walvr.example/extra', 'https://walvr.example?next=evil']) {
      const failed = await submit(kind, {VERCEL_ENV: 'production', NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: url});
      assert.equal(failed.response.status, 500);
      assert.equal(failed.calls.length, 0);
    }
  }
});

test('unauthenticated checkout cannot create a payment session', async () => {
  for (const kind of ['checkout', 'topup']) {
    const result = await submit(kind, {VERCEL_ENV: 'preview', VERCEL_URL: 'walvr-reviewed.vercel.app'}, false);
    assert.equal(result.response.status, 401);
    assert.equal(result.calls.length, 0);
  }
});

test('plan checkout selects the server price and rejects unknown or unconfigured plans before Stripe', async () => {
  const env = {VERCEL_ENV: 'preview', VERCEL_URL: 'walvr-reviewed.vercel.app', STRIPE_BUSINESS_PRICE_ID: 'server_business'};
  const result = await submit('checkout', env, true, {planId: 'business', priceId: 'mismatched_browser_price'});
  assert.equal(result.response.status, 200);
  assert.equal(result.calls[0].line_items[0].price, 'server_business');
  for (const planId of ['fake', 'starter', 123, null]) {
    const failed = await submit('checkout', env, true, {planId});
    assert.equal(failed.response.status, 400);
    assert.equal(failed.calls.length, 0);
  }
});

test('preview checkout preserves the configured branch alias used by the browser', async () => {
  const env = {
    VERCEL_ENV: 'preview',
    VERCEL_URL: 'walvr-reviewed.vercel.app',
    VERCEL_BRANCH_URL: 'walvr-neon-branch.vercel.app',
  };
  const alias = 'https://walvr-neon-branch.vercel.app';
  const deployment = 'https://walvr-reviewed.vercel.app';
  for (const kind of ['checkout', 'topup']) {
    for (const [origin, expected] of [[alias, alias], [deployment, deployment], ['https://untrusted.vercel.app', deployment]]) {
      const result = await submit(kind, env, true, {priceId: 'configured'}, origin);
      assert.equal(result.response.status, 200);
      assert.equal(new URL(result.calls[0].success_url).origin, expected);
      assert.equal(result.calls[0].cancel_url, expected + '/settings');
    }
  }
});

test('a Business price mapped to the Pro amount cannot open checkout', async () => {
  const env = {VERCEL_ENV: 'preview', VERCEL_URL: 'walvr-reviewed.vercel.app', STRIPE_BUSINESS_PRICE_ID: 'server_business'};
  const result = await submit('checkout', env, true, {planId: 'business'}, 'https://walvr-reviewed.vercel.app', 1999);
  assert.equal(result.response.status, 503);
  assert.equal(result.calls.length, 0);
});

const businessPreview = {
  VERCEL_ENV: 'preview',
  VERCEL_URL: 'walvr-reviewed.vercel.app',
  STRIPE_BUSINESS_PRICE_ID: 'server_business',
};

function tryBusiness(billing) {
  return submit('checkout', businessPreview, true, {planId: 'business'}, 'https://walvr-reviewed.vercel.app', 4999, billing);
}

test('an existing Pro plan or linked subscription cannot start a second subscription', async () => {
  for (const profile of [{plan:'pro'}, {stripe_subscription_id:'sub_existing'}]) {
    const result = await tryBusiness({profile});
    assert.equal(result.response.status, 409);
    assert.match((await result.response.json()).error, /No new payment was started/);
    assert.equal(result.calls.length, 0);
  }
});

test('Stripe subscriptions block checkout while an account profile still says Free', async () => {
  for (const status of ['active', 'trialing', 'incomplete', 'past_due', 'unpaid', 'paused']) {
    const result = await tryBusiness({profile: {stripe_customer_id:'cus_existing'}, statuses: [status]});
    assert.equal(result.response.status, 409);
    assert.equal(result.calls.length, 0);
    assert.deepEqual(result.lookups.map(x => x.customer), ['cus_existing']);
  }
});

test('top-up-only customers can subscribe, but unclear Stripe status fails closed', async () => {
  const profile = {stripe_customer_id:'cus_topups'};
  const allowed = await tryBusiness({profile, statuses: ['canceled', 'incomplete_expired']});
  assert.equal(allowed.response.status, 200);
  assert.equal(allowed.calls[0].customer, 'cus_topups');
  for (const flags of [{hasMore: true}, {lookupError: true}]) {
    const blocked = await tryBusiness({profile, ...flags});
    assert.ok([500, 503].includes(blocked.response.status));
    assert.equal(blocked.calls.length, 0);
  }
});

test('a preview refuses to contact Stripe when a live or unknown key is configured', async () => {
  for (const kind of ['checkout', 'topup']) {
    for (const key of ['sk_live_fixture', 'rk_live_fixture', 'wrong', undefined]) {
      const result = await submit(kind, {...businessPreview, STRIPE_SECRET_KEY: key}, true,
        kind === 'checkout' ? {planId: 'business'} : {priceId: 'configured'},
        'https://walvr-reviewed.vercel.app', 4999, {profile: {stripe_customer_id: 'cus_existing'}});
      assert.equal(result.response.status, 503);
      assert.match((await result.response.json()).error, /No payment was started/);
      assert.equal(result.calls.length, 0);
      assert.equal(result.lookups.length, 0);
    }
  }
});
