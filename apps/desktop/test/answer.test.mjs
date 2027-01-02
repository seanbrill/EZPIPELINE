// answerSentence (answer.mjs): the sentence of a server's error answer, new shape or old.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerSentence } from "../electron/answer.mjs";

test("the message of { error: code, message: sentence }", () => {
  assert.equal(answerSentence({ error: "bad_request", message: "A sentence." }), "A sentence.");
});

test("an older server's sentence in error", () => {
  assert.equal(answerSentence({ error: "Only an admin can do this." }), "Only an admin can do this.");
});

test("nothing to read", () => {
  for (const b of [null, undefined, "x", {}, { error: "", message: "" }, { error: 5 }]) assert.equal(answerSentence(b), undefined);
});
