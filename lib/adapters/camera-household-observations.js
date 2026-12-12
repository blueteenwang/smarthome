const { createHash } = require('node:crypto');

// Metadata bridge only. It neither acquires a viewer nor captures a frame.
// A zero target count is not evidence that a room is vacant.
function createCameraHouseholdObservations({ emit, resolveSpace, getSourceScope,
  canRecordIdentity = () => false, now = Date.now, heartbeatMs = 15000 } = {}) {
  const previous = new Map();
  const identityClocks = new Map();
  let scope = null;
  function accept(snapshot) {
    const source = getSourceScope?.(), at = now();
    if (typeof source !== 'string' || !source || source.length > 160) return 0;
    if (source !== scope) { previous.clear(); identityClocks.clear(); scope = source; }
    if (snapshot?.enabled !== true || snapshot.detector?.state !== 'ready' ||
        typeof snapshot.sourceRevision !== 'string' || !snapshot.sourceRevision ||
        !Number.isFinite(snapshot.generatedAt) || snapshot.generatedAt > at || at - snapshot.generatedAt > 5000) return 0;
    let accepted = 0;
    for (const camera of (snapshot.cameras || []).slice(0, 8)) {
      if (typeof camera.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(camera.id) ||
          !['ready', 'view_changed', 'view_verifying'].includes(camera.status) ||
          !Number.isFinite(camera.frameAt) || camera.frameAt > at || at - camera.frameAt >= 3000) continue;
      // Registry resolution, never name similarity or a guessed room assignment.
      const space = resolveSpace?.(camera.spaceId);
      if (!space || typeof space.name !== 'string' || !space.name || space.name.length > 160 ||
          camera.sourceRevision !== snapshot.sourceRevision || space.sourceArea?.available === false ||
          (space.registryId || space.id) !== camera.spaceId) continue;
      const values = ['person', 'cat', 'dog'].map(kind => camera.counts?.[kind]);
      if (!values.every(value => Number.isInteger(value) && value >= 0 && value <= 32)) continue;
      // Already-consented, stable two-frame recognition from the existing viewer.
      // This provenance enters inference/history only, never IdentityContext or grants.
      const people=(snapshot.observations||[]).filter(item=>item?.cameraId===camera.id&&item.kind==='person'&&item.frameAt===camera.frameAt);
      if(camera.status==='ready'&&values[0]===1&&people.length===1&&camera.sourceRevision===snapshot.sourceRevision&&
        space.sourceArea?.available!==false&&(space.registryId||space.id)===camera.spaceId&&
        camera.roomIds?.length===1)for(const item of people){
        const identity=item.identity;
        if(item.cameraId!==camera.id||item.kind!=='person'||item.frameAt!==camera.frameAt||
          item.roomId!==camera.roomIds[0]||item.sourceRevision!==snapshot.sourceRevision||identity?.status!=='confirmed'||
          typeof identity.memberId!=='string'||!identity.memberId||
          !Number.isFinite(identity.expiresAt)||identity.expiresAt<=at||identity.expiresAt>camera.frameAt+5000||
          !Number.isFinite(item.expiresAt)||item.expiresAt<=at||item.expiresAt>camera.frameAt+5000||
          canRecordIdentity(identity.memberId,{method:'face'})!==true)continue;
        const identityKey=JSON.stringify([snapshot.sourceRevision,camera.id,space.name,identity.memberId]);
        if(identityClocks.has(identityKey)&&camera.frameAt-identityClocks.get(identityKey)<10000)continue;
        if(getSourceScope?.()!==source)return accepted;
        emit({id:'camera-identity-'+createHash('sha256').update(JSON.stringify([source,identityKey,camera.frameAt])).digest('hex').slice(0,32),
          type:'person.identity.observed',spaceId:space.name,personId:identity.memberId,
          source:{adapter:'local-identity',sourceId:'face'},occurredAt:camera.frameAt,receivedAt:at,observationKind:'change',
          payload:{memberId:identity.memberId,name:'已确认成员',identityStatus:'confirmed',verified:true,consentGranted:true,method:'face',ttlMs:20000}});
        identityClocks.set(identityKey,camera.frameAt);
        if(identityClocks.size>64)identityClocks.delete(identityClocks.keys().next().value);
      }
      const key = JSON.stringify([snapshot.sourceRevision, camera.id, space.name]);
      const viewStatus = camera.status;
      const positionStatus = viewStatus === 'ready' && (snapshot.tracks || []).some(track => track.cameraId === camera.id && track.frameAt === camera.frameAt && Number.isFinite(track.expiresAt) && track.expiresAt > at && track.position && camera.roomIds?.includes(track.roomId)) ? 'mapped' : 'unknown';
      const last = previous.get(key), counts = values.join(':') + ':' + viewStatus + ':' + positionStatus;
      if (last && (camera.frameAt <= last.frameAt ||
          counts === last.counts && camera.frameAt - last.frameAt < heartbeatMs)) continue;
      if (getSourceScope?.() !== source) return accepted;
      const id = 'camera-observation-' + createHash('sha256')
        .update(JSON.stringify([source, key, camera.frameAt])).digest('hex').slice(0, 32);
      emit({ id, type: 'camera.targets.observed', spaceId: space.name,
        source: { adapter: 'camera-local', sourceId: camera.id },
        occurredAt: camera.frameAt, receivedAt: at, observationKind: 'observation',
        payload: { personCount: values[0], catCount: values[1], dogCount: values[2],
          expiresAt: camera.frameAt + 3000, observationMode: 'on_demand',
          detectionStatus: 'observed', positionStatus, viewStatus } });
      previous.set(key, {frameAt: camera.frameAt, counts});
      if (previous.size > 32) previous.delete(previous.keys().next().value);
      accepted++;
    }
    return accepted;
  }
  return { accept, clear() { previous.clear(); identityClocks.clear(); scope = null; } };
}
module.exports = { createCameraHouseholdObservations };
