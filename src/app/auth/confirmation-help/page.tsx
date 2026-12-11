"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

export default function ConfirmationHelp() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "waiting" | "requested" | "retry">("idle");
  const submitting = useRef(false);

  async function requestConfirmation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || state === "requested" || !email.trim()) return;
    submitting.current = true;
    setState("waiting");
    try {
      // The matching verifier stays in this browser, on this hostname.
      await createClient().auth.resend({
        type: "signup",
        email: email.trim(),
        options: { emailRedirectTo: new URL("/auth/callback", window.location.origin).href },
      });
      // Provider responses do not prove delivery or whether an account exists.
      setState("requested");
    } catch {
      setState("retry");
    } finally {
      submitting.current = false;
    }
  }

  return (
    <main className="min-h-screen bg-[#150305] px-6 py-24 text-[#f5f0eb]">
      <div className="mx-auto max-w-md space-y-5">
        <h1 className="text-3xl font-semibold">Need a new confirmation link?</h1>
        <p>If you already confirmed your email, try signing in. Otherwise, you can request a new link without starting over.</p>
        <form className="space-y-3" onSubmit={requestConfirmation}>
          <label htmlFor="confirmation-email" className="block text-sm">Email used to sign up</label>
          <input id="confirmation-email" type="email" autoComplete="email" required
            value={email} readOnly={state === "waiting" || state === "requested"}
            onChange={(event) => setEmail(event.target.value)}
            className="block w-full rounded border border-[#c8102e]/40 bg-[#20080b] p-3" />
          <button type="submit" disabled={state === "waiting" || state === "requested"}
            className="rounded bg-[#8b0014] px-4 py-3 disabled:opacity-60">
            {state === "waiting" ? "Requesting…" : "Request confirmation link"}
          </button>
          {state === "requested" && (
            <p role="status">If a new confirmation email arrives, open the newest link in this same browser. Check spam if you don’t see it.</p>
          )}
          {state === "retry" && (
            <p role="alert">Couldn’t request a link right now. Please try again.</p>
          )}
        </form>
        <div className="flex gap-6">
          <Link className="underline" href="/login">Sign in</Link>
          <Link className="underline" href="/signup">Back to signup</Link>
        </div>
      </div>
    </main>
  );
}
