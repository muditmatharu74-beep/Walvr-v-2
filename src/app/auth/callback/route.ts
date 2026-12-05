import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");

  if (code && !searchParams.has("error") && !searchParams.has("error_code")) {
    try {
      const supabase = await createClient();
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error && data.session) {
        return NextResponse.redirect(new URL("/dashboard", origin));
      }
    } catch {
      // An unavailable auth service should offer the same recovery as an expired link.
    }
  }

  return NextResponse.redirect(new URL("/auth/confirmation-help", origin));
}
