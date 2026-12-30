export async function generateSummary({ baseUrl, apiKey, userText }) {
  const res = await fetch(`${baseUrl}/v1/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'nova-chat-1',
      prompt: userText,
      max_tokens: 256,
    }),
  });

  if (!res.ok) {
    throw new Error(`NovaAI error ${res.status}: ${await res.text()}`);
  }

  const payload = await res.json();
  return payload.completion_text;
}
