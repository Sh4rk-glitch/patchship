export async function issueRefund({ baseUrl, apiKey, paymentId, amountMinor, reason = 'customer_request' }) {
  const res = await fetch(`${baseUrl}/v1/refunds`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
    },
    body: JSON.stringify({
      charge_id: paymentId,
      amount_cents: amountMinor,
      reason,
    }),
  });

  if (!res.ok) {
    throw new Error(`PayFlow refund error ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();
  return {
    refundId: data.refund_id,
    paymentId: data.charge_id,
  };
}
