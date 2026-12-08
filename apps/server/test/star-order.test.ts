// The order of what you starred (2.4.5, f205): the sidebar's Starred list is
// dragged into your own order, or moved with Option/Alt+arrows.
//
// The sidebar draws only the stars it can (a pipeline you cannot see is left
// out), so a new order is for those, and the ones it did not draw keep their
// places instead of being dropped or pushed to the end.

import { test } from "node:test";
import assert from "node:assert/strict";
import { moveBy, moveOver, reorderStars, starKey } from "../../client/src/helpers/starOrder.js";
import type { StarLike } from "../../client/src/helpers/starOrder.js";

const g = (id: string): StarLike => ({ kind: "group", id });
const p = (id: string): StarLike => ({ kind: "pipeline", id });

test("a star's key says whether it is a group or a pipeline", () => {
  assert.equal(starKey(g("FileFreak/web")), "g:FileFreak/web");
  assert.equal(starKey(p("abc")), "p:abc");
  assert.notEqual(starKey(g("x")), starKey(p("x")), "a group and a pipeline may share an id");
});

test("the order shown is the order kept", () => {
  const stars = [g("FileFreak"), g("Notch.fm"), p("release"), p("knitted"), g("Mothership")];
  const next = reorderStars(stars, ["g:Mothership", "g:FileFreak", "g:Notch.fm", "p:release", "p:knitted"]);
  assert.deepEqual(next.map(starKey), ["g:Mothership", "g:FileFreak", "g:Notch.fm", "p:release", "p:knitted"]);
  assert.equal(next[0], stars[4], "the same star, not a copy");
});

test("a star the sidebar did not draw keeps its place", () => {
  // p:gone is a pipeline this person can no longer see: it was not in the list they dragged.
  const stars = [g("A"), p("gone"), g("B"), g("C")];
  const next = reorderStars(stars, ["g:C", "g:A", "g:B"]);
  assert.deepEqual(next.map(starKey), ["g:C", "p:gone", "g:A", "g:B"]);
});

test("a key no star has is ignored, and one starred meanwhile stays", () => {
  const stars = [g("A"), g("B"), g("New")];
  // Unstarred elsewhere while dragging (g:Old), starred elsewhere while dragging (g:New).
  const next = reorderStars(stars, ["g:B", "g:Old", "g:A", "g:B"]);
  assert.deepEqual(next.map(starKey), ["g:B", "g:A", "g:New"]);
  assert.equal(next.length, stars.length);
});

test("while dragging, the held row takes the place of the one under the pointer", () => {
  const order = ["a", "b", "c", "d", "e"];
  assert.deepEqual(moveOver(order, "e", "a"), ["e", "a", "b", "c", "d"], "up: before it");
  assert.deepEqual(moveOver(order, "a", "c"), ["b", "c", "a", "d", "e"], "down: after it");
  assert.deepEqual(moveOver(order, "c", "b"), ["a", "c", "b", "d", "e"]);
  // After the move the row under the pointer is the one held, so the next dragover changes nothing.
  const moved = moveOver(order, "a", "b");
  assert.equal(moveOver(moved, "a", "a"), moved);
  assert.equal(moveOver(order, "c", "c"), order, "over itself: as it was");
  assert.equal(moveOver(order, "z", "a"), order);
});

test("Option/Alt+arrows move one place, and stop at the ends", () => {
  const order = ["a", "b", "c"];
  assert.deepEqual(moveBy(order, "b", -1), ["b", "a", "c"]);
  assert.deepEqual(moveBy(order, "b", 1), ["a", "c", "b"]);
  assert.equal(moveBy(order, "a", -1), order);
  assert.equal(moveBy(order, "c", 1), order);
  assert.equal(moveBy(order, "z", 1), order);
});
