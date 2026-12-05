import { createClient as createAdminClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import Stripe from "stripe";
import { paidInvoiceGrant, stripeId } from "@/lib/billing/paid-invoice";
import { createClient } from "@/lib/supabase/server";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: "2024-06-20" });

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Sign in to confirm checkout." }, { status: 401 });

    const { sessionId } = await request.json();
    if (typeof sessionId !== "string" || !/^cs_(?:test|live)_[a-zA-Z0-9]{1,200}$/.test(sessionId)) {
      return NextResponse.json({ error: "Invalid checkout reference." }, { status: 400 });
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.mode !== "subscription" || session.metadata?.user_id !== user.id) {
      return NextResponse.json({ error: "Checkout was not found for this account." }, { status: 404 });
    }
    const invoiceId = stripeId(session.invoice);
    if (session.status !== "complete" || session.payment_status !== "paid" || !invoiceId) {
      return NextResponse.json({ status: "pending" }, { status: 202 });
    }

    const invoice = await stripe.invoices.retrieve(invoiceId);
    const grant = await paidInvoiceGrant(stripe, invoice);
    if (!grant || grant.userId !== user.id || grant.customer !== stripeId(session.customer) ||
        grant.subscription !== stripeId(session.subscription)) {
      return NextResponse.json({ error: "This subscription could not be confirmed." }, { status: 409 });
    }

    const admin = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    const { error } = await admin.rpc("apply_stripe_credit_event", {
      p_event_id: `checkout-return:${session.id}`,
      p_key: grant.key,
      p_user_id: user.id,
      p_customer: grant.customer,
      p_action: "renew",
      p_amount: grant.amount,
      p_plan: grant.plan,
      p_subscription: grant.subscription,
      p_created: invoice.created,
      p_period: grant.period,
    });
    if (error) throw error;
    return NextResponse.json({ status: "confirmed" });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "resource_missing") {
      return NextResponse.json({ error: "Checkout was not found for this account." }, { status: 404 });
    }
    console.error("Checkout confirmation failed", error instanceof Error ? error.name : "database error");
    return NextResponse.json({ error: "Could not confirm checkout. Refresh to try again." }, { status: 503 });
  }
}
