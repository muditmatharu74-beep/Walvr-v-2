import type Stripe from "stripe";
import { subscriptionPlan } from "./prices";

export function stripeId(value: string | { id: string } | null) {
  return typeof value === "string" ? value : value?.id;
}

export async function paidInvoiceGrant(stripe: Stripe, invoice: Stripe.Invoice) {
  if (!invoice.paid || !["subscription_create", "subscription_cycle"].includes(invoice.billing_reason ?? "")) return null;
  const subscriptionId = stripeId(invoice.subscription);
  const customer = stripeId(invoice.customer);
  if (!subscriptionId || !customer) throw new Error("Invoice subscription missing");

  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (!["active", "trialing"].includes(subscription.status)) return null;
  const lines = invoice.lines.data.filter(line => line.type === "subscription" && !line.proration);
  if (invoice.lines.has_more || lines.length !== 1) throw new Error("Ambiguous subscription invoice");
  const line = lines[0];
  const entitlement = subscriptionPlan(line.price?.id);
  if (!entitlement || line.quantity !== 1) throw new Error("Unknown subscription price");
  if (line.period.start < subscription.current_period_start) return null;

  return {
    key: `invoice:${invoice.id}`,
    customer,
    userId: subscription.metadata.user_id,
    amount: entitlement.credits,
    plan: entitlement.plan,
    subscription: subscription.id,
    period: line.period.start,
  };
}
