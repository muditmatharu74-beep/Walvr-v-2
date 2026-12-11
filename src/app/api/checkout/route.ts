import { advertisedMonthlyCents, subscriptionPlan } from "@/lib/billing/prices";
import { checkoutOrigin, previewCheckoutIsSafe } from "@/lib/billing/checkout-origin";
import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import Stripe from "stripe";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2024-06-20",
});

export async function POST(request: Request) {
  try {
    const { priceId: suppliedPriceId, planId } = await request.json();
    // New clients choose a plan; only the server selects its configured price.
    // Keep the allowlisted price-ID path for older tabs.
    if (planId !== undefined && !["starter", "pro", "business", "studio"].includes(planId)) {
      return NextResponse.json({ error: "Unknown plan" }, { status: 400 });
    }
    const priceId = planId === undefined ? suppliedPriceId : process.env[`STRIPE_${planId.toUpperCase()}_PRICE_ID`];

    const entitlement = subscriptionPlan(priceId);
    if (!entitlement || (planId !== undefined && entitlement.plan !== planId)) {
      return NextResponse.json({ error: "This subscription plan is unavailable." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Not logged in" }, { status: 401 });
    }

    if (!previewCheckoutIsSafe()) {
      return NextResponse.json({ error: "Payments are unavailable on this preview. No payment was started." }, { status: 503 });
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("plan, stripe_customer_id, stripe_subscription_id")
      .eq("id", user.id)
      .single();

    if (profileError || !profile) throw profileError ?? new Error("Profile not found");

    // This endpoint starts a new subscription. A plan change must update the
    // existing Stripe subscription instead of starting a second one.
    const existingSubscription = () => NextResponse.json({
      error: "Your account already has a subscription. Changing plans here is not available yet. No new payment was started.",
    }, { status: 409 });
    if (profile.stripe_subscription_id || (profile.plan && profile.plan !== "free")) {
      return existingSubscription();
    }
    if (profile.stripe_customer_id) {
      // Stripe can already have a subscription while the profile update is
      // still pending. A customer created for credit top-ups alone is OK.
      const subscriptions = await stripe.subscriptions.list({
        customer: profile.stripe_customer_id, status: "all", limit: 100,
      });
      if (subscriptions.data.some(({ status }) => status !== "canceled" && status !== "incomplete_expired")) {
        return existingSubscription();
      }
      if (subscriptions.has_more) {
        return NextResponse.json({
          error: "We couldn't verify your subscription status. No new payment was started.",
        }, { status: 503 });
      }
    }

    const expectedAmount = advertisedMonthlyCents[entitlement.plan];
    if (expectedAmount !== undefined) {
      const price = await stripe.prices.retrieve(priceId);
      if (!price.active || price.currency !== "usd" || price.unit_amount !== expectedAmount ||
          price.recurring?.interval !== "month" || price.recurring.interval_count !== 1 ||
          price.recurring.usage_type !== "licensed" || price.billing_scheme !== "per_unit") {
        console.error("Stripe price does not match the advertised plan", { plan: entitlement.plan });
        return NextResponse.json({ error: "This plan’s checkout price is unavailable. No payment was started." }, { status: 503 });
      }
    }

    const origin = checkoutOrigin(request);
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      subscription_data: { metadata: { user_id: user.id } },
      payment_method_types: ["card"],
      customer: profile?.stripe_customer_id ?? undefined,
      line_items: [
        {
          price: priceId,
          quantity: 1,
        },
      ],
      metadata: {
        user_id: user.id,
      },
      success_url: `${origin}/dashboard?upgraded=true&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/settings`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error("Checkout error:", err);
    return NextResponse.json({ error: "Checkout failed" }, { status: 500 });
  }
}
