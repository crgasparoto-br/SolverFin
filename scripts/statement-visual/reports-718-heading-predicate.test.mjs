import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { headingCurrencyVisibleExpression } from "./reports-718-visual-predicates.mjs";

test("currency predicate takes the caller's heading and rejects hidden glyphs", () => {
  const glyph = { left: 1, right: 20, top: 1, bottom: 10, width: 19, height: 9 };
  const heading = {
    textContent: "Resumo - BRL",
    lastChild: { nodeType: 3, data: "Resumo - BRL" },
    parentElement: null,
    getBoundingClientRect: () => ({ left: 0, right: 30, top: 0, bottom: 20 }),
    contains: (node) => node === heading,
  };
  const style = {
    visibility: "visible",
    display: "block",
    opacity: 1,
    overflowX: "visible",
    overflowY: "visible",
  };
  let hit = heading;
  const expression = headingCurrencyVisibleExpression("heading", "BRL");
  const sandbox = {
    heading,
    Node: { TEXT_NODE: 3 },
    getComputedStyle: () => style,
    document: {
      documentElement: { clientWidth: 40, clientHeight: 40 },
      elementFromPoint: () => hit,
      createRange: () => ({
        setStart() {},
        setEnd() {},
        getClientRects: () => [glyph],
      }),
    },
  };
  const evaluate = () => runInNewContext(expression, sandbox);
  assert.equal(evaluate(), true);
  style.visibility = "hidden";
  assert.equal(evaluate(), false);
  style.visibility = "visible";
  assert.equal(evaluate(), true);
  hit = { overlay: true };
  assert.equal(evaluate(), false);
  hit = heading;
  assert.equal(evaluate(), true);
});
