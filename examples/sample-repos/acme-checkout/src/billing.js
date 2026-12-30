export async function createCharge({ baseUrl, apiKey, amountCents, customerId, currency = 'usd' }) {
  const res = await fetch(`${baseUrl}/v1/charges`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
    },
    body: JSON.stringify({
      amount_cents: amountCents,
      currency,
      customer_id: customerId,
      description: 'Acme Pro Checkout',
    }),
  });

  if (!res.ok) {
    throw new Error(`PayFlow error ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();
  return {
    id: data.charge_id,
    amountMinor: data.amount_cents,
    status: data.status,
  };
}
