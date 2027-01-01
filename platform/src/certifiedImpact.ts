// Build-time index of shipped examples. Do not read the agent's runtime
// configuration or send prompts, conditions or filter values to the browser.
import shipped from './shipped-examples.json' with { type: 'json' };

export function certifiedImpact(removed: readonly string[]) {
  const lost = new Set(removed);
  const affected = shipped.examples.flatMap((example) => {
    const members = example.members.filter((member) => lost.has(member));
    return members.length ? [{ name: example.name, members }] : [];
  });
  return { checked: shipped.examples.length, affected, reviewRequired: shipped.reviewRequired };
}
