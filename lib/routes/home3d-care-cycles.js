// Read-only transport for the current actor's care-plan history.
async function handleHome3dCareCycles({req, res, url, CareCycles, store,
  resolveSpace, assertAuthorized, send}) {
  const check = () => {
    assertAuthorized();
    if (req.account?.role !== 'admin' || !req.account.id || !req.account.memberId)
      throw Object.assign(Error('请使用已登录的管理员成员账号查看照顾记录'), {status: 403});
  };
  check();
  if (req.method !== 'GET') return send(res, 405, {error: '照顾记录只支持读取'});
  const query = url.searchParams || new URL(req.url || url.path, 'http://localhost').searchParams;
  const ids = query.getAll('roomId');
  if ([...query.keys()].some(key => key !== 'roomId') || ids.length !== 1 || !/^[A-Za-z0-9_-]{1,80}$/.test(ids[0]))
    return send(res, 400, {error: '请选择一个有效空间'});
  if (!CareCycles) return send(res, 503, {error: '照顾记录暂不可用，请稍后重试'});
  const user = Object.freeze({id: req.account.id, role: req.account.role, memberId: req.account.memberId});
  const layout = store.get(), matches = (layout.rooms || []).filter(room => room.id === ids[0]);
  if (matches.length !== 1) return send(res, 404, {error: '请选择一个已保存的空间'});
  const room = matches[0], space = resolveSpace(room.spaceId);
  if (!room.spaceId || !space || (space.registryId || space.id) !== room.spaceId ||
      space.sourceArea?.available === false || layout.rooms.filter(row => row.spaceId === room.spaceId).length !== 1)
    return send(res, 409, {error: '空间关联已变化，请重新核对'});
  const boundary = () => {
    check();
    if (req.account.id !== user.id || req.account.memberId !== user.memberId ||
        JSON.stringify(store.get()) !== JSON.stringify(layout))
      throw Object.assign(Error('账号或空间已变化，请重新读取'), {status: 409});
  };
  const result = await CareCycles.history({roomId: room.id, user, assertAuthorized: boundary});
  boundary();
  return send(res, 200, {schemaVersion: 1, scope: {roomId: room.id, spaceId: room.spaceId},
    cycles: result.cycles, generatedAt: result.generatedAt,
    omitted: Number.isSafeInteger(result.omitted) && result.omitted >= 0 ? result.omitted : 0});
}
module.exports = {handleHome3dCareCycles};
