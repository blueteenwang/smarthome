const fs = require('node:fs');
const path = require('node:path');

const REGISTRATION_URL = '/account';
const LEGACY_NOTICE = '旧名册仅供查看、导出与撤回，不代表当前成员身份，不用于个人偏好。新登记请由成员本人前往账号与成员。';
function retired() {
  return Object.assign(new Error(LEGACY_NOTICE), {
    code: 'legacy_face_registration_retired', status: 410, registrationUrl: REGISTRATION_URL,
  });
}

/** Compatibility reader for legacy Apple Vision records. Never enrolls or recognizes. */
function createFaceIdentity({ FACE_DATA_DIR, FACE_INDEX_PATH }) {
  let index = null, people = [], loadError = null;
  const safeId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
  const samples = person => Array.isArray(person.samples) && person.samples.length
    ? person.samples.filter(sample => sample && typeof sample === 'object') : [{id: person.id}];
  function publicPerson(person) {
    return {
      id: person.id, name: typeof person.name === 'string' ? person.name : '旧登记',
      createdAt: Number.isFinite(person.createdAt) ? person.createdAt : null,
      samples: samples(person).filter(sample => safeId(sample.id)).map(sample => ({id: sample.id,
        createdAt: Number.isFinite(sample.createdAt) ? sample.createdAt : null,
        source: ['upload', 'camera', 'legacy'].includes(sample.source) ? sample.source : 'legacy'})),
      legacy: true, identityEligible: false,
    };
  }
  return {
    get people() { return people.map(publicPerson); },
    get loadError() { return loadError; },
    get lastRecognition() { return null; },
    load() {
      // Do not merge names or write a migration. These records have no account
      // binding and their feature format is incompatible with MemberIdentity.
      try {
        const parsed = JSON.parse(fs.readFileSync(FACE_INDEX_PATH, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.people) ||
            parsed.people.some(person => !person || typeof person !== 'object' || !safeId(person.id)))
          throw Error('invalid legacy index');
        index = parsed;
        people = parsed.people;
        loadError = null;
      } catch (error) {
        index = null;
        people = [];
        loadError = error.code === 'ENOENT' ? null : '旧名册暂时无法读取，原文件未修改';
      }
    },
    export() {
      if (loadError) throw Error(loadError);
      return {format: 'homesense-legacy-face-metadata', version: 1,
        legacy: true, readOnly: true, identityEligible: false,
        includesBiometricFeatures: false, includesPhotos: false,
        registrationUrl: REGISTRATION_URL, notice: LEGACY_NOTICE,
        people: people.map(publicPerson)};
    },
    remove(id) {
      if (loadError) throw Error(loadError);
      if (!safeId(id)) return false;
      const person = people.find(item => item.id === id);
      if (!person || !index) return false;
      const remaining = people.filter(item => item.id !== id);
      const retainedSamples = new Set(remaining.flatMap(samples).map(sample => sample.id));
      // On cleanup failure keep the index entry so revocation can be retried.
      // Missing files are already removed; samples still referenced elsewhere stay.
      for (const sample of samples(person)) {
        if (!safeId(sample.id) || retainedSamples.has(sample.id)) continue;
        try { fs.unlinkSync(path.join(FACE_DATA_DIR, sample.id + '.faceprint')); }
        catch (error) { if (error.code !== 'ENOENT') throw Error('旧特征清理未完成，登记记录已保留，请稍后重试'); }
      }
      const next = {...index, people: remaining};
      const nextPath = FACE_INDEX_PATH + '.next';
      // Preserve the original format and every unrelated record and field.
      fs.writeFileSync(nextPath, JSON.stringify(next, null, 2), {mode: 0o600});
      fs.renameSync(nextPath, FACE_INDEX_PATH);
      index = next;
      people = remaining;
      return true;
    },
    enroll() { throw retired(); },
    async enrollFromSnapshot() { throw retired(); },
    update() { throw retired(); },
    save() { throw retired(); },
    recognize() { throw retired(); },
    async recognizeAsync() { throw retired(); },
    refreshRecognition() { return null; },
  };
}
module.exports = { createFaceIdentity, REGISTRATION_URL, LEGACY_NOTICE };
