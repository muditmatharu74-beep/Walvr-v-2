const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const origin = "https://walvr-preview.example";
const source = fs.readFileSync("src/app/auth/callback/route.ts", "utf8");
const callbackJs = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

async function callback(query, exchange) {
  const codes = [];
  const exports = {};
  vm.runInNewContext(callbackJs, {
    exports,
    URL,
    require(id) {
      if (id === "next/server") return { NextResponse: { redirect: Response.redirect } };
      if (id === "@/lib/supabase/server") return {
        createClient: async () => ({ auth: { async exchangeCodeForSession(code) {
          codes.push(code);
          return await exchange();
        } } }),
      };
      throw new Error(`Unexpected dependency: ${id}`);
    },
  });
  const response = await exports.GET(new Request(origin + "/auth/callback" + query));
  return { location: response.headers.get("location"), codes };
}

test("an exchanged signup code with a session returns to the same preview dashboard", async () => {
  assert.deepEqual(await callback("?code=valid&next=https://other.example", () => ({
    data: { session: {} }, error: null,
  })), { location: origin + "/dashboard", codes: ["valid"] });
});

test("missing code and provider errors offer help without trying a code exchange", async () => {
  for (const query of ["", "?error=access_denied", "?code=unused&error_code=otp_expired"]) {
    const result = await callback(query, () => { throw new Error("unexpected exchange"); });
    assert.deepEqual(result, { location: origin + "/auth/confirmation-help", codes: [] });
  }
});

test("an expired code, missing session, or network failure gets a clean recovery URL", async () => {
  for (const exchange of [
    () => ({ data: { session: null }, error: new Error("expired") }),
    () => ({ data: { session: null }, error: null }),
    () => { throw new Error("network unavailable"); },
  ]) {
    assert.deepEqual(await callback("?code=not-confirmed", exchange), {
      location: origin + "/auth/confirmation-help", codes: ["not-confirmed"],
    });
  }
});
