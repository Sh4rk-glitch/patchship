import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_DATA_DIR } from './store.js';
import { nowIso, readJson, writeJson, uid } from './util.js';

/**
 * Real plan entitlement, server-side limit enforcement, and Stripe Checkout adapter.
 *
 * - When STRIPE_SECRET_KEY is configured, checkout sessions & verification hit Stripe's
 *   real REST API (no fake unlocks).
 * - When STRIPE_SECRET_KEY is unset (local dev / sandbox demo), upgrades run explicitly
 *   in labeled sandbox mode so every paywall & billing button is 100% testable end-to-end
 *   without charging a real card.
 */

export const PLANS = {
  starter: {
    id: 'starter',
    name: 'Starter',
    priceMonthlyUsd: 0,
    priceLabel: '$0/mo',
    maxRepos: 5,
    features: {
      openapiDiff: true,
      sandbox: true,
      singleMigrate: true,
      htmlReports: true,
      batchRollout: false,
      llmRepair: false,
      customAst: false,
      selfHosted: false,
    },
    description: 'Local testing & indie APIs — up to 5 connected repositories.',
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    priceMonthlyUsd: 499,
    priceLabel: '$499/mo',
    maxRepos: 100,
    features: {
      openapiDiff: true,
      sandbox: true,
      singleMigrate: true,
      htmlReports: true,
      batchRollout: true,
      llmRepair: true,
      customAst: false,
      selfHosted: false,
    },
    description: 'Devtool & API teams retiring v1 — up to 100 repos, batch rollouts, LLM repair.',
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    priceMonthlyUsd: null,
    priceLabel: 'Custom',
    maxRepos: 10_000,
    features: {
      openapiDiff: true,
      sandbox: true,
      singleMigrate: true,
      htmlReports: true,
      batchRollout: true,
      llmRepair: true,
      customAst: true,
      selfHosted: true,
    },
    description: 'Regulated platforms — unlimited repos, self-hosted VPC runner, custom AST & SLA.',
  },
};

export function createBillingStore(dataDir = DEFAULT_DATA_DIR) {
  const billingPath = path.join(dataDir, 'billing.json');

  function load() {
    if (!fs.existsSync(billingPath)) {
      return {
        plan: 'starter',
        status: 'active',
        mode: process.env.STRIPE_SECRET_KEY ? 'stripe' : 'sandbox',
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        history: [
          {
            id: uid('evt'),
            type: 'plan_initialized',
            plan: 'starter',
            mode: 'system',
            note: 'Workspace started on Starter ($0/mo)',
            createdAt: nowIso(),
          },
        ],
        updatedAt: nowIso(),
      };
    }
    return readJson(billingPath);
  }

  function save(state) {
    state.updatedAt = nowIso();
    writeJson(billingPath, state);
    return state;
  }

  function getPlanSpec(planId) {
    return PLANS[planId] || PLANS.starter;
  }

  return {
    plans: PLANS,
    getStatus({ reposCount = 0 } = {}) {
      const state = load();
      const spec = getPlanSpec(state.plan);
      return {
        plan: spec.id,
        planName: spec.name,
        priceMonthlyUsd: spec.priceMonthlyUsd,
        priceLabel: spec.priceLabel,
        status: state.status,
        stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
        mode: process.env.STRIPE_SECRET_KEY ? 'stripe' : 'sandbox',
        limits: {
          maxRepos: spec.maxRepos,
          reposUsed: reposCount,
          reposRemaining: Math.max(0, spec.maxRepos - reposCount),
        },
        features: spec.features,
        allPlans: Object.values(PLANS),
        history: state.history.slice(0, 15),
      };
    },

    assertRepoQuota(reposCount) {
      const state = load();
      const spec = getPlanSpec(state.plan);
      if (reposCount >= spec.maxRepos) {
        const nextPlan = spec.id === 'starter' ? 'growth' : 'enterprise';
        const err = new Error(
          `Your ${spec.name} plan allows up to ${spec.maxRepos} connected repositories (${reposCount}/${spec.maxRepos} used). Upgrade to ${PLANS[nextPlan].name} to connect more.`
        );
        err.status = 402;
        err.code = 'PLAN_LIMIT_REPOS';
        err.requiredPlan = nextPlan;
        throw err;
      }
    },

    assertFeature(featureKey, featureLabel, requiredPlan = 'growth') {
      const state = load();
      const spec = getPlanSpec(state.plan);
      if (!spec.features[featureKey]) {
        const err = new Error(
          `${featureLabel} requires the ${PLANS[requiredPlan].name} plan (${PLANS[requiredPlan].priceLabel}) or higher. You are currently on ${spec.name}.`
        );
        err.status = 402;
        err.code = 'PLAN_LIMIT_FEATURE';
        err.feature = featureKey;
        err.requiredPlan = requiredPlan;
        throw err;
      }
    },

    setPlan(planId, { mode = 'sandbox', note = '', stripeCustomerId = null, stripeSubscriptionId = null } = {}) {
      if (!PLANS[planId]) {
        const err = new Error(`Unknown plan: ${planId}`);
        err.status = 400;
        throw err;
      }
      const state = load();
      const prev = state.plan;
      state.plan = planId;
      state.status = 'active';
      state.mode = mode;
      if (stripeCustomerId) state.stripeCustomerId = stripeCustomerId;
      if (stripeSubscriptionId) state.stripeSubscriptionId = stripeSubscriptionId;
      state.history.unshift({
        id: uid('evt'),
        type: prev === planId ? 'plan_renewed' : 'plan_changed',
        fromPlan: prev,
        plan: planId,
        mode,
        note: note || `Switched ${prev} → ${planId} (${mode})`,
        createdAt: nowIso(),
      });
      state.history = state.history.slice(0, 30);
      return save(state);
    },
  };
}

/**
 * Creates a real Stripe Checkout session when STRIPE_SECRET_KEY is configured.
 */
export async function createStripeCheckoutSession({ planId, baseUrl }) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) return null;

  const spec = PLANS[planId];
  if (!spec || !spec.priceMonthlyUsd) {
    throw new Error('Enterprise plans use custom invoicing. Submit a pilot request on /#pilot.');
  }

  const priceId = planId === 'growth' ? process.env.STRIPE_PRICE_GROWTH : null;
  const params = new URLSearchParams();
  params.set('mode', 'subscription');
  params.set('success_url', `${baseUrl}/dashboard?checkout=success&plan=${encodeURIComponent(planId)}&session_id={CHECKOUT_SESSION_ID}#billing`);
  params.set('cancel_url', `${baseUrl}/dashboard?checkout=cancelled#billing`);
  params.set('metadata[plan]', planId);

  if (priceId) {
    params.set('line_items[0][price]', priceId);
    params.set('line_items[0][quantity]', '1');
  } else {
    params.set('line_items[0][price_data][currency]', 'usd');
    params.set('line_items[0][price_data][unit_amount]', String(spec.priceMonthlyUsd * 100));
    params.set('line_items[0][price_data][recurring][interval]', 'month');
    params.set('line_items[0][price_data][product_data][name]', `PatchShip ${spec.name}`);
    params.set('line_items[0][price_data][product_data][description]', spec.description);
    params.set('line_items[0][quantity]', '1');
  }

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Stripe Checkout error: ${data?.error?.message || res.status}`);
  }
  return { sessionId: data.id, url: data.url };
}

export async function verifyStripeCheckoutSession(sessionId) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey || !sessionId) return null;
  const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Bearer ${secretKey}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Stripe verification error: ${data?.error?.message || res.status}`);
  }
  return {
    paid: data.payment_status === 'paid' || data.status === 'complete',
    plan: data.metadata?.plan || 'growth',
    customerId: data.customer || null,
    subscriptionId: data.subscription || null,
  };
}
