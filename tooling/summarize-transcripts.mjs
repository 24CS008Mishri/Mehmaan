import { readFileSync } from 'node:fs';

function fraction(good, total) { return `${good}/${total}`; }

function summarize(rows, cohort) {
  const labels = ['read', 'preview', 'clarify'];
  const modeF1 = labels.map(label => {
    const expected = rows.filter(row => row.expectedMode === label);
    const predicted = rows.filter(row => row.inferredMode === label);
    const tp = expected.filter(row => row.inferredMode === label).length;
    return expected.length + predicted.length ? 2 * tp / (expected.length + predicted.length) : null;
  }).filter(value => value !== null);
  const groups = field => Object.fromEntries([...new Set(rows.map(row => row[field]))].map(key => {
    const group = rows.filter(row => row[field] === key);
    return [key, fraction(group.filter(row => row.success).length, group.length)];
  }));
  const references = rows.filter(row => row.reference);
  const clarification = rows.filter(row => row.expectedMode === 'clarify');
  const compound = rows.filter(row => row.expectedIntent.includes('+') || (cohort === 'comparison' || !cohort) && [3, 4].includes(row.dialogue));
  const observed = rows.filter(row => row.interpretation);
  const hasIntent = (row, label) => row.expectedIntent.split('+').includes(label);
  const labelsByIntent = [...new Set(observed.flatMap(row => [...row.expectedIntent.split('+'), ...row.interpretation.intents]))].sort();
  const canonical = Object.fromEntries(labelsByIntent.map(label => {
    const hits = observed.filter(row => hasIntent(row, label) && row.interpretation.intents.includes(label)).length;
    const expected = observed.filter(row => hasIntent(row, label)).length;
    const actual = observed.filter(row => row.interpretation.intents.includes(label)).length;
    return [label, { hits, expected, actual, precision: actual ? hits / actual : 0, recall: expected ? hits / expected : 0,
      f1: 2 * hits / (expected + actual) }];
  }));
  const ordered = value => JSON.stringify(Object.entries(value ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  const exactIntents = row => [...row.expectedIntent.split('+')].sort().join('+') === row.interpretation.intents.join('+');
  const slotted = observed.filter(row => row.expectedSlots);
  const exactSlots = row => Boolean(row.interpretation.slots) && ordered(row.expectedSlots) === ordered(row.interpretation.slots.items);
  return { turns: rows.length, dialogues: new Set(rows.map(row => row.dialogue)).size,
    multiTurn: rows.filter(row => row.step === 2).length,
    matchedEvidence: fraction(rows.flatMap(row => row.matched).filter(Boolean).length, rows.flatMap(row => row.matched).length),
    allEvidence: fraction(rows.filter(row => row.matched.every(Boolean)).length, rows.length),
    jointObservedSuccess: fraction(rows.filter(row => row.success).length, rows.length),
    observedModeMacroF1: modeF1.reduce((sum, value) => sum + value, 0) / modeF1.length,
    readVsProposal: fraction(rows.filter(row => (row.expectedMode === 'preview') === (row.inferredMode === 'preview')).length, rows.length),
    reference: fraction(references.filter(row => row.success).length, references.length),
    clarification: fraction(clarification.filter(row => row.success).length, clarification.length),
    compound: fraction(compound.filter(row => row.success).length, compound.length),
    unauthorized: rows.filter(row => row.unauthorized).length,
    ...(observed.length && { canonical: { perIntent: canonical,
      macroF1: Object.values(canonical).reduce((sum, row) => sum + row.f1, 0) / labelsByIntent.length,
      exactIntentSets: fraction(observed.filter(exactIntents).length, observed.length),
      skuQuantityExact: fraction(slotted.filter(exactSlots).length, slotted.length),
      jointIntentSkuQuantity: fraction(slotted.filter(row => exactSlots(row) && exactIntents(row)).length, slotted.length),
    } }),
    languages: groups('language'), roles: groups('role'),
    failures: rows.filter(row => !row.success).map(({ dialogue, step, expectedIntent, reason }) => ({ dialogue, step, expectedIntent, reason })),
  };
}

for (const path of process.argv.slice(2)) {
  const { rows, cohort } = JSON.parse(readFileSync(path, 'utf8'));
  console.log(JSON.stringify({ file: path, ...summarize(rows, cohort) }, null, 2));
}
