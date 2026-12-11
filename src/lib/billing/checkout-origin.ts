// A preview can be reached through either Vercel hostname. Use the browser's
// origin only when it matches a hostname supplied by the deployment.
export function checkoutOrigin(request: Request): string {
  if (process.env.VERCEL_ENV === "preview") {
    const hostname = process.env.VERCEL_URL;
    if (!hostname || !/^[a-z0-9-]+\.vercel\.app$/i.test(hostname)) {
      throw new Error("Preview checkout deployment URL is missing or invalid");
    }
    const branchHostname = process.env.VERCEL_BRANCH_URL;
    if (branchHostname && /^[a-z0-9-]+\.vercel\.app$/i.test(branchHostname)) {
      const branchOrigin = `https://${branchHostname}`;
      if (request.headers.get("origin") === branchOrigin) return branchOrigin;
    }
    return `https://${hostname}`;
  }

  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (!configured) throw new Error("Checkout app URL is missing");
  const url = new URL(configured);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" &&
        url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))) {
    throw new Error("Checkout app URL is invalid");
  }
  return url.origin;
}

// Preview checkout must never open a live payment session, even if a
// production Stripe key is accidentally assigned to the preview deployment.
export function previewCheckoutIsSafe(): boolean {
  return process.env.VERCEL_ENV !== "preview" ||
    /^(sk|rk)_test_[a-z0-9]+$/i.test(process.env.STRIPE_SECRET_KEY ?? "");
}
