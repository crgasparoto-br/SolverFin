/** Actual rendered currency suffix and visual layer order, not DOM text alone. */
export function headingCurrencyVisibleExpression(headingExpression, currency) {
  return `((heading) => {
    const currency = ${JSON.stringify(currency)};
    if (!heading || !heading.textContent.trimEnd().endsWith(' - ' + currency)) return false;
    const last = heading.lastChild;
    if (!last || last.nodeType !== Node.TEXT_NODE || !last.data.trimEnd().endsWith(currency)) return false;
    const end = last.data.trimEnd().length;
    const range = document.createRange();
    range.setStart(last, 0);
    range.setEnd(last, end);
    const glyphs = Array.from(range.getClientRects());
    if (glyphs.length === 0 || glyphs.some((rect) => rect.width <= 0 || rect.height <= 0 ||
      rect.left < -1 || rect.right > document.documentElement.clientWidth + 1 ||
      rect.top < -1 || rect.bottom > document.documentElement.clientHeight + 1)) return false;
    // A box may be within the viewport yet painted behind a fixed/sticky header.
    if (glyphs.some((rect) => [0.1, 0.5, 0.9].some((fraction) => {
      const hit = document.elementFromPoint(rect.left + rect.width * fraction, (rect.top + rect.bottom) / 2);
      return !hit || (hit !== heading && !heading.contains(hit));
    }))) return false;
    for (let node = heading; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0 ||
        style.contentVisibility === 'hidden' || node.hidden) return false;
      if (node === document.body || node === document.documentElement) continue;
      const bounds = node.getBoundingClientRect();
      if (glyphs.some((rect) =>
        (style.overflowX !== 'visible' && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) ||
        (style.overflowY !== 'visible' && (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1)))) return false;
    }
    return true;
  })(${headingExpression})`;
}

export function analysisLayerOrderExpression(blockExpression, expectedLayers) {
  return `((block) => {
    if (!block) return false;
    const layers = Array.from(block.querySelectorAll('[data-analysis-layer]'));
    if (layers.map((layer) => layer.dataset.analysisLayer).join('|') !== ${JSON.stringify(expectedLayers.join("|"))}) return false;
    const bounds = layers.map((layer) => layer.getBoundingClientRect());
    return layers.every((layer, i) => {
      const style = getComputedStyle(layer);
      return style.visibility === 'visible' && Number(style.opacity) > 0 && bounds[i].height > 0 &&
        (i === 0 || bounds[i].top >= bounds[i - 1].bottom - 1);
    });
  })(${blockExpression})`;
}

/** The projection's independent currency population must match every rendered block. */
export function cashFlowCurrencyPopulationMatches(expected, rendered) {
  const valid = (currencies) =>
    Array.isArray(currencies) &&
    currencies.every((currency) => typeof currency === "string" && /^[A-Z]{3}$/u.test(currency)) &&
    new Set(currencies).size === currencies.length &&
    ["BRL", "USD"].every((currency) => currencies.includes(currency));
  return (
    valid(expected) &&
    valid(rendered) &&
    expected.length === rendered.length &&
    expected.every((currency) => rendered.includes(currency))
  );
}

/** Discriminates two regressions by mutating actual rendered nodes and restoring them. */
export function analysisNegativeControlExpression(selector, currency, layers) {
  const headingProof = headingCurrencyVisibleExpression("heading", currency);
  const orderProof = analysisLayerOrderExpression("block", layers);
  return `(() => {
    const block = document.querySelector(${JSON.stringify(selector)});
    const summary = block?.querySelector('[data-analysis-layer="summary"]');
    const detail = block?.querySelector('[data-analysis-layer="detail"]');
    const heading = summary?.querySelector('.report-layer-heading h2, .report-layer-heading h3');
    const invalid = { baseline:false, observed:false, restored:false };
    if (!heading || !detail || detail.parentNode !== summary.parentNode) return { currency:invalid, order:invalid };
    summary.scrollIntoView({behavior:'instant', block:'start', inline:'nearest'});
    const before = heading.getAttribute('style');
    const baselineCurrency = ${headingProof};
    let currencyObserved = false;
    try {
      heading.style.setProperty('visibility', 'hidden', 'important');
      currencyObserved = heading.textContent.trimEnd().endsWith(' - ' + ${JSON.stringify(currency)}) && !${headingProof};
    } finally {
      if (before === null) heading.removeAttribute('style');
      else heading.setAttribute('style', before);
    }
    const currencyRestored = ${headingProof};
    const rect = heading.getBoundingClientRect();
    const cover = document.createElement('div');
    Object.assign(cover.style, { position:'fixed', zIndex:'2147483647', background:'white',
      pointerEvents:'auto', left:rect.left+'px', top:rect.top+'px', width:rect.width+'px', height:rect.height+'px' });
    let occlusionObserved = false;
    try {
      document.body.append(cover);
      occlusionObserved = !${headingProof};
    } finally { cover.remove(); }
    const occlusionRestored = ${headingProof};
    const parent = detail.parentNode;
    const next = detail.nextSibling;
    const baselineOrder = ${orderProof};
    let orderObserved = false;
    try {
      parent.insertBefore(detail, summary);
      orderObserved = !${orderProof};
    } finally {
      parent.insertBefore(detail, next);
    }
    return { currency:{baseline:baselineCurrency, observed:currencyObserved, restored:currencyRestored},
      occlusion:{baseline:currencyRestored, observed:occlusionObserved, restored:occlusionRestored},
      order:{baseline:baselineOrder, observed:orderObserved, restored:${orderProof}} };
  })()`;
}

const normalizeAX = (text) => (typeof text === "string" ? text.replace(/\s+/gu, " ").trim() : "");

/** Match the real accessibility tree against the same rendered points, scoped by currency. */
export function trendAXProof(nodes, { currency, listName, points, legend = "" }) {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const active = (node) => node && !node.ignored;
  const descendants = (root) => {
    const found = [];
    const visited = new Set();
    const visit = (node) => {
      if (!node || visited.has(node.nodeId)) return;
      visited.add(node.nodeId);
      if (active(node)) found.push(node);
      for (const childId of node.childIds ?? []) visit(byId.get(childId));
    };
    visit(root);
    return found;
  };
  const staticText = (root) =>
    normalizeAX(
      descendants(root)
        .filter((node) => node.role?.value === "StaticText")
        .map((node) => node.name?.value ?? "")
        .join(" "),
    );
  const regions = nodes.filter(
    (node) =>
      active(node) &&
      node.role?.value === "region" &&
      normalizeAX(node.name?.value) === `Visualização em ${currency}`,
  );
  const lists =
    regions.length === 1
      ? descendants(regions[0]).filter(
          (node) => node.role?.value === "list" && normalizeAX(node.name?.value) === listName,
        )
      : [];
  const items =
    lists.length === 1
      ? descendants(lists[0]).filter((node) => node.role?.value === "listitem")
      : [];
  const matched =
    items.length === points.length &&
    points.length > 0 &&
    points.every((point, i) => {
      const label = normalizeAX(point.label);
      const amount = normalizeAX(point.amount);
      const actual = staticText(items[i]);
      return (
        label.length > 0 && amount.length > 0 && actual.includes(label) && actual.includes(amount)
      );
    });
  const legendAccessible =
    normalizeAX(legend).length > 0 &&
    regions.length === 1 &&
    staticText(regions[0]).includes(normalizeAX(legend));
  return {
    currency,
    listName,
    pointCount: points.length,
    accessiblePointCount: items.length,
    legendAccessible,
    fits: regions.length === 1 && lists.length === 1 && matched && legendAccessible,
  };
}

/** Use Chrome's accessibility tree, not attributes alone. No product state is changed. */
export async function readTrendAX(cdp, evaluate, selector, contract) {
  const points = await evaluate(
    cdp,
    `(() => Array.from(document.querySelectorAll(${JSON.stringify(selector + " .report-trend-point")})).map(point => ({
    label: point.querySelector('.report-trend-copy .sr-only')?.textContent || '',
    amount: point.querySelector('.sf-money-value')?.textContent || ''
  })))()`,
  );
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  return trendAXProof(nodes, { ...contract, points });
}

/** Remove one surface from the actual AX tree, then restore its exact attribute. */
async function hideAXSurface(cdp, evaluate, selector, contract, surface, discriminates) {
  const targetSelector = JSON.stringify(selector + " " + surface);
  const baseline = await readTrendAX(cdp, evaluate, selector, contract);
  const before = await evaluate(
    cdp,
    `(() => {
    const node = document.querySelector(${targetSelector});
    if (!node) return { exists:false };
    const value = node.getAttribute('aria-hidden');
    node.setAttribute('aria-hidden', 'true');
    return { exists:true, value };
  })()`,
  );
  if (!before.exists) return { baseline: baseline.fits, observed: false, restored: false };
  let observed = false;
  try {
    observed = discriminates(await readTrendAX(cdp, evaluate, selector, contract), baseline);
  } finally {
    await evaluate(
      cdp,
      `(() => {
      const node = document.querySelector(${targetSelector});
      const previous = ${JSON.stringify(before.value)};
      if (previous === null) node.removeAttribute('aria-hidden');
      else node.setAttribute('aria-hidden', previous);
    })()`,
    );
  }
  const restored = (await readTrendAX(cdp, evaluate, selector, contract)).fits;
  return { baseline: baseline.fits, observed, restored };
}

/** Distinguish a missing chart from a missing explanatory legend with chart still accessible. */
export async function trendAXNegativeControl(cdp, evaluate, selector, contract) {
  const chart = await hideAXSurface(
    cdp,
    evaluate,
    selector,
    contract,
    ".report-trend",
    (proof) => !proof.fits,
  );
  const legend = await hideAXSurface(
    cdp,
    evaluate,
    selector,
    contract,
    ".report-visual-legend",
    (proof, baseline) =>
      !proof.fits &&
      !proof.legendAccessible &&
      proof.accessiblePointCount === baseline.accessiblePointCount &&
      proof.pointCount === baseline.pointCount,
  );
  return { ...chart, legend };
}
