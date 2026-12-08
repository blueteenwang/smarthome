const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { writeJsonAtomic } = require('./atomic-json');
const FORMAT = 'homesense-automation-v1';
const same = isDeepStrictEqual;
const clone = value => structuredClone(value);
function fault(code) { return Object.assign(new Error('自动化数据暂不可用，请检查存储或按迁移说明恢复。'), { code }); }
function writeDurable(file,value){
  writeJsonAtomic(file,value);
  const fd=fs.openSync(file,'r+');try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
  let directory;
  try{directory=fs.openSync(path.dirname(file),'r');fs.fsyncSync(directory)}
  catch(e){if(!['EINVAL','ENOTSUP','EPERM','EISDIR','EBADF'].includes(e.code))throw e}
  finally{if(directory!==undefined)fs.closeSync(directory)}
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file,'utf8')); }
  catch(e) { if(e.code === 'ENOENT' && fallback !== undefined) return clone(fallback); throw fault('AUTOMATION_SOURCE_UNREADABLE'); }
}
function validateItems(kind, items) {
  if(!Array.isArray(items)) throw fault('AUTOMATION_SOURCE_INVALID');
  const ids = new Set();
  for(const item of items) {
    if(!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id || ids.has(item.id)) throw fault('AUTOMATION_SOURCE_INVALID');
    ids.add(item.id);
    if(kind === 'rule') {
      for(const key of ['enabled','dryRun']) if(item[key] !== undefined && typeof item[key] !== 'boolean') throw fault('AUTOMATION_SOURCE_INVALID');
    } else {
      if(!['observe','execute'].includes(item.mode) || !Number.isSafeInteger(item.version) || item.version < 1) throw fault('AUTOMATION_SOURCE_INVALID');
      if(item.mode === 'execute' && (!Array.isArray(item.allowedMemberIds) || !item.ownerId || !item.entityId || !Number.isFinite(item.minBrightness) || !Number.isFinite(item.maxBrightness) || item.minBrightness < 1 || item.maxBrightness > 100 || item.minBrightness > item.maxBrightness || !Number.isFinite(item.authorizedAt))) throw fault('AUTOMATION_SOURCE_INVALID');
    }
  }
}
function validateSettings(settings) {
  if(!settings || typeof settings !== 'object' || Array.isArray(settings)) throw fault('AUTOMATION_SOURCE_INVALID');
  if(settings.enabled !== undefined && typeof settings.enabled !== 'boolean') throw fault('AUTOMATION_SOURCE_INVALID');
}
function source(configPath, carePath) {
  const config = readJson(configPath), care = readJson(carePath,{version:1,profiles:{},plans:[],sessions:[]});
  if(!config || typeof config !== 'object' || Array.isArray(config) || care.version !== 1 || !care.profiles || !Array.isArray(care.sessions)) throw fault('AUTOMATION_SOURCE_INVALID');
  const auto = config.automation === undefined ? {} : config.automation;
  validateSettings(auto); validateItems('rule',auto.rules === undefined ? [] : auto.rules); validateItems('lighting',care.plans);
  return {config,care,auto};
}
function prepare(configPath, carePath) {
  const {auto,care} = source(configPath,carePath);
  if(auto.definitionStorage || care.definitionStorage) throw fault('AUTOMATION_STORE_MISSING_OR_ROLLED_BACK');
  const {rules=[], ...settings} = auto;
  const records = [...rules.map(payload=>({kind:'rule',payload})),...care.plans.map(payload=>({kind:'lighting',payload}))].map(item=>({...clone(item),revision:1}));
  return {schemaVersion:1,revision:1,versions:{rule:1,lighting:1},settings:clone(settings),records,
    migration:{id:randomUUID(),phase:'imported',original:{automation:clone(auto),plans:clone(care.plans)},startedAt:Date.now()}};
}
const marker = state => ({format:FORMAT,id:state.migration.id});
function isMarker(value,state) { return same(value,marker(state)); }
function assertFenced(configPath,carePath,state) {
  const config = readJson(configPath),care = readJson(carePath);
  if(!isMarker(config.automation?.definitionStorage,state) || config.automation.enabled !== false || !same(config.automation.rules,[]) || !isMarker(care.definitionStorage,state) || !same(care.plans,[])) throw fault('AUTOMATION_LEGACY_WRITE_CONFLICT');
}
function finishImport(configPath,carePath,state,checkpoint=()=>{}) {
  const config = readJson(configPath), care = readJson(carePath,{version:1,profiles:{},plans:[],sessions:[]});
  const original = state.migration.original;
  const auto = config.automation === undefined ? {} : config.automation;
  if(!same(auto,original.automation) && !(isMarker(auto.definitionStorage,state) && auto.enabled === false && same(auto.rules,[]))) throw fault('AUTOMATION_LEGACY_WRITE_CONFLICT');
  if(!same(care.plans,original.plans) && !(isMarker(care.definitionStorage,state) && same(care.plans,[]))) throw fault('AUTOMATION_LEGACY_WRITE_CONFLICT');
  config.automation = {...state.settings,rules:[],enabled:false,definitionStorage:marker(state)};
  writeDurable(configPath,config); checkpoint('config-fenced');
  writeDurable(carePath,{...care,plans:[],definitionStorage:marker(state)}); checkpoint('care-fenced');
}
function exportLatest(configPath,carePath,state,checkpoint=()=>{},projectSession=s=>s) {
  const config = readJson(configPath),care = readJson(carePath);
  const rollback = state.migration.rollback;
  // All JSON fields unrelated to definitions remain current, including credentials,
  // member profiles, sessions and pending preference proposals.
  if(!rollback || care.version !== 1 || !care.profiles || !Array.isArray(care.sessions)) throw fault('AUTOMATION_SOURCE_INVALID');
  const pending = {format:FORMAT,id:state.migration.id,rollback:true};
  const expectedConfig = isMarker(config.automation?.definitionStorage,state) && config.automation.enabled === false && same(config.automation.rules,[]);
  const writtenConfig = same(config.automation?.definitionStorage,pending) && config.automation.enabled === false && same(config.automation.rules,rollback.rules);
  const expectedCare = isMarker(care.definitionStorage,state) && same(care.plans,[]);
  const writtenCare = same(care.definitionStorage,pending) && same(care.plans,rollback.plans);
  if(!expectedConfig && !writtenConfig || !expectedCare && !writtenCare) throw fault('AUTOMATION_LEGACY_WRITE_CONFLICT');
  config.automation = {...rollback.settings,rules:rollback.rules,enabled:false,definitionStorage:pending};
  writeDurable(configPath,config); checkpoint('rollback-config-disabled');
  writeDurable(carePath,{...care,sessions:care.sessions.map(projectSession),plans:rollback.plans,definitionStorage:pending}); checkpoint('rollback-care-written');
}
function finishRollback(configPath,carePath,state,checkpoint=()=>{}) {
  const rollback=state.migration.rollback, config=readJson(configPath), care=readJson(carePath);
  const pending={format:FORMAT,id:state.migration.id,rollback:true};
  const finalAuto={...rollback.settings,rules:rollback.rules};
  if(!(same(config.automation?.definitionStorage,pending)&&config.automation.enabled===false&&same(config.automation.rules,rollback.rules))&&!same(config.automation,finalAuto)) throw fault('AUTOMATION_LEGACY_WRITE_CONFLICT');
  if(!same(care.plans,rollback.plans) || care.definitionStorage && !same(care.definitionStorage,pending)) throw fault('AUTOMATION_LEGACY_WRITE_CONFLICT');
  delete care.definitionStorage;
  writeDurable(carePath,care); checkpoint('rollback-care-finalized');
  // Restore the rules gate last, after both sets of definitions are durable.
  config.automation=finalAuto; writeDurable(configPath,config); checkpoint('rollback-config-finalized');
}
module.exports={FORMAT,clone,same,fault,readJson,validateItems,validateSettings,prepare,finishImport,assertFenced,exportLatest,finishRollback,marker};
