const { createHash } = require('node:crypto');

// Storage errors cross the HTTP boundary only as this stable, private-safe code.
function lightingPreviewStorage(operation) {
  try { return operation(); }
  catch {
    const error = Error('lighting_preview_store_unavailable');
    error.code = 'LIGHTING_PREVIEW_STORE_UNAVAILABLE';
    throw error;
  }
}

/** Manual previews use the common durable result authority, with no dispatcher. */
function saveLightingPreview({ automationRuntime, memberId, spaceId, entityId, observation, evidenceKey }) {
  return lightingPreviewStorage(() => {
    if (!automationRuntime?.durable) throw Error('lighting_preview_store_unavailable');
    const records = automationRuntime.records();
    const digest = createHash('sha256').update(JSON.stringify([
      memberId, spaceId, entityId, evidenceKey,
    ])).digest('hex');
    const { created, run } = records.begin({
      episode: 'lighting-preview:' + digest,
      kind: 'preview', memberId, mode: 'suggest',
    });
    const completed = created ? records.finish(run.id, 'suggested', {
      source: 'manual-preview', deviceAction: false, learningEligible: false,
      preview: { memberId, spaceId, entityId, observation },
    }) : run;
    // A crash between begin and finish remains interrupted, never silently rerun.
    if (!lightingPreviewProjection(completed, memberId)) throw Error('lighting_preview_incomplete');
    return { ...completed.preview.observation, runId: completed.id, observationId: completed.id };
  });
}

/** Read-only compatibility shape; automatic care/rule results cannot enter it. */
function lightingPreviewProjection(run, memberId) {
  if (!run || run.kind !== 'preview' || run.source !== 'manual-preview' ||
      run.status !== 'suggested' || run.memberId !== memberId ||
      run.preview?.memberId !== memberId || run.deviceAction !== false ||
      run.actions?.length || !run.preview?.observation) return null;
  return { id: run.id, runId: run.id, occurredAt: run.startedAt,
    type: 'lighting.preview', payload: { ...run.preview, observation: {
      ...run.preview.observation, runId: run.id, observationId: run.id,
    } } };
}

function* lightingPreviewRecords(records, { memberId, spaceId, since = 0, until = Date.now() }) {
  if (!memberId) return;
  let before;
  while (true) {
    const page = records.list({ memberId, limit: 100, before });
    if (!page.length) return;
    for (const run of page) {
      if (run.startedAt < since) return;
      if (run.startedAt > until) continue;
      const item = lightingPreviewProjection(run, memberId);
      if (item && (!spaceId || item.payload.spaceId === spaceId)) yield item;
    }
    before = page[page.length - 1].id;
  }
}
module.exports = { saveLightingPreview, lightingPreviewProjection, lightingPreviewRecords, lightingPreviewStorage };
