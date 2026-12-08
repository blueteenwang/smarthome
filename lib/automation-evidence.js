/** Public decision context projection; no IO or authority. */
function automationEvidence(snapshot) {
  return {
    revision: snapshot.revision,
    observedAt: snapshot.observedAt,
    spaces: Object.values(snapshot.spaces || {}).map((space) => ({
      id: space.id,
      name: space.name,
      occupancy: space.occupancy?.value,
      confidence: space.occupancy?.confidence,
    })),
    people: Object.values(snapshot.people || {}).map((person) => ({
      id: person.id,
      name: person.name?.value || person.name,
      confidence: person.identity?.confidence || person.confidence,
    })),
    activities: Object.values(snapshot.activities || {})
      .slice(0, 5)
      .map((activity) => ({
        label: activity.label?.value,
        confidence: activity.label?.confidence,
      })),
    environment: Object.fromEntries(
      Object.entries(snapshot.environment || {}).map(([key, value]) => [
        key,
        {
          value: value.value,
          unit: value.unit,
          updatedAt: value.updatedAt,
        },
      ]),
    ),
  };
}

module.exports = { automationEvidence };
