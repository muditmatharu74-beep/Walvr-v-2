import Link from "next/link";

export default function ConfirmationHelp() {
  return (
    <main className="min-h-screen bg-[#150305] px-6 py-24 text-[#f5f0eb]">
      <div className="mx-auto max-w-md space-y-5">
        <h1 className="text-3xl font-semibold">Couldn’t finish email confirmation</h1>
        <p>
          Try signing in first. If your email is still unconfirmed, return to signup
          and use the same browser to open your confirmation email.
        </p>
        <div className="flex gap-6">
          <Link className="underline" href="/login">Sign in</Link>
          <Link className="underline" href="/signup">Back to signup</Link>
        </div>
      </div>
    </main>
  );
}
