export async function billSubscription({ baseUrl, token, priceCents, subscriberId }) {
  const response = await fetch(`${baseUrl}/v1/charges`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': token,
    },
    body: JSON.stringify({
      amount_cents: priceCents,
      currency: 'usd',
      customer_id: subscriberId,
    }),
  });

  if (!response.ok) {
    throw new Error(`Billing failed: ${response.status}`);
  }

  const { charge_id, status } = await response.json();
  return { paymentId: charge_id, status };
}
