// The sentence in a server's error answer. Servers answer { error: "code", message: "A sentence." };
// older ones put the sentence in `error`. Read the message first, so a person never sees a code.
export function answerSentence(body) {
  if (!body || typeof body !== "object") return undefined;
  if (typeof body.message === "string" && body.message) return body.message;
  return typeof body.error === "string" && body.error ? body.error : undefined;
}
