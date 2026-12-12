const {createProductAnalyticsService}=require('./lib/services/product-analytics');
const {createProductAnalyticsRoutes}=require('./lib/routes/product-analytics');
const {effectiveProductAnalyticsConfig}=require('./lib/product-analytics-config');
const {createProductAnalyticsObserver}=require('./lib/adapters/product-analytics-observer');
const { createCameraLivePool } = require('./lib/services/camera-live-pool');
const { createRoomScans } = require('./lib/services/room-scans');
const { createHouseholdHarness } = require('./lib/services/household-harness');
const { startHouseholdEvents } = require('./lib/lifecycle/household-events');
const { resolveCareEventRooms, resolveUniqueRegistrySpace } = require('./lib/care-cycle-scope');
const { createRoomScanRoutes } = require('./lib/routes/room-scans');
const { automationEvidence } = require("./lib/automation-evidence");
const { createRoomMedia } = require("./lib/lifecycle/room-media");
const { createRoomPhotos } = require("./lib/services/room-photos");
const { createRoomGeneration } = require("./lib/services/room-generation");
const {
  createHomePlanUnderstanding,
} = require("./lib/services/home-plan-understanding");
const { createHomeLayoutStore } = require("./lib/services/home-layout-store");
const { createHome3dRoutes } = require("./lib/routes/home3d");
const { createPerceptionRoutes } = require("./lib/routes/perception");
const { createAdminRecheck } = require("./lib/admin-recheck");
const { createPeriodicTasks } = require("./lib/lifecycle/periodic-tasks");
/** Application composition and lifecycle. See docs/ARCHITECTURE.md before adding a feature. */
const { createHttpServer } = require("./lib/http/server");
const { createVision } = require("./lib/services/vision");
const {
  createAudioTranscription,
} = require("./lib/services/audio-transcription");
const { createEnvironment } = require("./lib/services/environment");
const { createSpeech } = require("./lib/services/speech");
const { createAssistant } = require("./lib/services/assistant");
const { createCameraRuntime } = require("./lib/services/camera-runtime");
const { createDeviceActions } = require("./lib/services/device-actions");
const { createHaClient } = require("./lib/adapters/ha-client");
const { createFaceIdentity } = require("./lib/services/face-identity");
const { createUsageRoutes } = require("./lib/routes/usage");
const { createTokenUsage } = require("./lib/services/token-usage");
const { createMemoryEngine } = require("./lib/services/home-memory");
const { createAutomationDefinitionService } = require("./lib/automation-definition-service");
const { createAutomationDispatchAuthority,createAutomationWriteGuard } = require("./lib/automation-dispatch-authority");
const { createAutomationDefinitionView } = require("./lib/services/automation-definition-view");
const { invalidateSpatialContext } = require("./lib/lifecycle/spatial-context");
const { projectCameras } = require("./lib/space-projection");
const { createAutomationScope } = require("./lib/services/automation-scope");
const { createAutomationDefinitionRoutes } = require("./lib/routes/automation-definitions");
const { openAutomationDefinitionStore } = require("./lib/automation-definition-store");
const { createCorrectionHandler } = require("./lib/automation-corrections");
const { createAutomationRuntime } = require("./lib/lifecycle/automation-runtime");
const { createAutomationEngine } = require("./lib/services/automation-engine");
const { createVoicePipeline } = require("./lib/services/voice-pipeline");
const { createRouter } = require("./lib/http/router");
const { createCameraRoutes } = require("./lib/routes/camera");
const { createHouseholdCare } = require("./lib/services/household-care");
const { createPreferenceContinuity } = require("./lib/services/preference-continuity");
const { createCareRoutes } = require("./lib/routes/care");
const { createLightingRoutes } = require("./lib/routes/lighting");
const { createHouseholdRoutes } = require("./lib/routes/household");
const { createFacesRoutes } = require("./lib/routes/faces");
const { createMediaRoutes } = require("./lib/routes/media");
const { createInsightsRoutes } = require("./lib/routes/insights");
const { createAutomationRoutes } = require("./lib/routes/automation");
const { createCommandsRoutes } = require("./lib/routes/commands");
const { createVoiceRoutes } = require("./lib/routes/voice");
const { createSettingsRoutes } = require("./lib/routes/settings");
const fs = require("fs");
const path = require("path");
const {
  execFileSync,
  execFile: execFileProcess,
  exec,
  spawn: spawnProcess,
} = require("child_process");

const { HomeStateEngine } = require("./lib/home-state");
const { resolveSensorSpatialScope } = require("./lib/sensor-spatial-scope");

const { createHaConnection } = require("./lib/lifecycle/ha-connection");
const {
  SpaceRegistry,
  SpatialIntelligence,
} = require("./lib/spatial-intelligence");
const { DecisionQualityStore } = require("./lib/decision-quality");
const { resolveSecurity } = require("./lib/security-boundary");
const { writeJsonAtomic } = require("./lib/atomic-json");
const { resolveRuntimePaths } = require("./lib/runtime-paths");
const { Accounts } = require("./lib/accounts");

const { RuntimeLedger } = require("./lib/runtime-ledger");

const { createLightingObservation } = require("./lib/services/lighting-observation");

const { LightingJournal } = require("./lib/lighting-journal");
const { CameraMatrix } = require("./lib/camera-matrix");
const {
  createSharedCameraCapture,
} = require("./lib/services/shared-camera-capture");


const { VoiceConversationSession } = require("./lib/voice-conversation");

const cameraProcesses = new Set();
const cameraUpstreams = new Set();
function execFile(command, ...args) {
  const child = execFileProcess(command, ...args);
  if (["ffmpeg", "ffprobe"].includes(command)) {
    cameraProcesses.add(child);
    child.once("close", () => cameraProcesses.delete(child));
  }
  return child;
}
function spawn(command, args, options) {
  const child = spawnProcess(command, args, options);
  if (["ffmpeg", "ffprobe"].includes(command)) {
    cameraProcesses.add(child);
    child.once("close", () => cameraProcesses.delete(child));
  }
  return child;
}
const primaryCameraUrl = () => CameraRegistry.primaryUrl();
function resetCameraSources() {
  try { RoomVideo.stop(); } catch {}
  try { LiveCameras.sync(); } catch {}
  resetHaCameraFrames();
  for (const request of cameraUpstreams) {
    try {
      request.destroy();
    } catch {}
  }
  try {
    VoicePipeline.stop();
  } catch {}
  try {
    stopSnapshotDaemon("camera selection changed");
  } catch {}
  try {
    MediaHub.stopProcess("camera selection changed");
    MediaHub.resetPreviewCache();
    MediaHub.audioUnavailable = false;
  } catch {}
  for (const child of cameraProcesses) {
    try {
      child.kill("SIGKILL");
    } catch {}
  }
  try {
    fs.unlinkSync(SNAPSHOT_PATH);
  } catch {}
  CameraCapture.lastSnapshotTime = 0;
}
// Load config
const runtimePaths = resolveRuntimePaths({ sourceDir: __dirname });
const RUNTIME_DATA_DIR = runtimePaths.dataDir;
fs.mkdirSync(RUNTIME_DATA_DIR, { recursive: true });
const HomeLayoutStore = createHomeLayoutStore({ dataDir: RUNTIME_DATA_DIR });
HomeLayoutStore.load();
const AccountsStore = new Accounts(
  path.join(RUNTIME_DATA_DIR, "accounts.json"),
);

const CONFIG_PATH =
  process.env.HOMESENSE_CONFIG_PATH || path.join(__dirname, "config.json");
const ACTIVITY_HISTORY_PATH = path.join(
  RUNTIME_DATA_DIR,
  "activity-history.json",
);
const FACE_DATA_DIR = path.join(RUNTIME_DATA_DIR, "face-data");
const FACE_INDEX_PATH = path.join(FACE_DATA_DIR, "index.json");
const FACE_HELPER_PATH = runtimePaths.faceHelperPath;
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
const analyticsConfig=()=>effectiveProductAnalyticsConfig(process.env,require('./package.json').version);
const ProductAnalytics=createProductAnalyticsService({dataDir:RUNTIME_DATA_DIR,
  enabled:()=>Boolean(analyticsConfig().measurementId),metadata:analyticsConfig(),
  firstRunKind:!AccountsStore.enabled&&!config.homeAssistant?.url&&!config.homeAssistant?.token?'fresh':'upgrade'});
ProductAnalytics.load();
const ProductAnalyticsObserver=createProductAnalyticsObserver({service:ProductAnalytics,readSource:()=>config.homeAssistant});
const AutomationDefinitions = openAutomationDefinitionStore({ dataDir: RUNTIME_DATA_DIR, configPath: CONFIG_PATH, config });

const AutomationRuntime = createAutomationRuntime({ journal: AutomationDefinitions.executionStore() });

const LightingObservation = createLightingObservation({
  automationRuntime: AutomationRuntime,
  resolveSpace: (device) =>
    SpatialRegistry.resolve({
      entity_id: device.entityId,
      attributes: device.attributes,
    })?.id,
  readConnection: () => ({
    baseUrl: process.env.HOMESENSE_MEMORY_URL,
    token: process.env.HOMESENSE_MEMORY_APP_TOKEN,
  }),
});

const { haRequest, haBinaryRequest, proxyHaCameraStream, readHaCameraFrame, haCameraStreamStatus, resetHaCameraFrames, resetHaTransport } = createHaClient({
  config,
  cameraUpstreams,
});
const CameraRegistry = new CameraMatrix({
  capture: createSharedCameraCapture({
    getHub: () => MediaHub,
    getPrimaryUrl: primaryCameraUrl,
    getCaptureById: (id,signal) => LiveCameras.capture(id,signal),
  }),
  cameras: Array.isArray(config.cameras)
    ? config.cameras
    : config.camera?.rtspUrl
      ? [
          {
            id: "legacy-camera",
            name: "默认摄像头",
            spaceId: config.camera.spaceId || "unbound",
            url: config.camera.rtspUrl,
            enabled: true,
          },
        ]
      : [],
  captureHa: async (entity, signal) => {
    const frame = await haBinaryRequest(
      `/api/camera_proxy/${encodeURIComponent(entity)}`,
      signal,
    );
    if (!frame.contentType.startsWith("image/jpeg"))
      throw Error("unsupported_image_format");
    return frame.body;
  },
  onPrimaryChange: resetCameraSources,
  save: (cameras) => {
    const next = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    next.cameras = cameras;
    if (next.camera) delete next.camera.rtspUrl;
    writeJsonAtomic(CONFIG_PATH, next);
    config.cameras = cameras;
  },
});
config.spaceRegistry = config.spaceRegistry || { bindings: {} };
config.spaceRegistry.environmentSources =
  config.spaceRegistry.environmentSources || {};

const PORT = config.server.port || 8090;
const SECURITY = resolveSecurity(config);
const SNAPSHOT_DIR = runtimePaths.snapshotDir;
const SNAPSHOT_PATH = runtimePaths.snapshotPath;
const HOME_STATE_PATH = path.join(RUNTIME_DATA_DIR, "home-state.json");
const HOME_EVENTS_PATH = path.join(RUNTIME_DATA_DIR, "home-events.json");
const DECISION_QUALITY_PATH = path.join(
  RUNTIME_DATA_DIR,
  "decision-quality.json",
);
const RUNTIME_LEDGER_PATH = path.join(RUNTIME_DATA_DIR, "nova-runtime.sqlite");

// The household state core is the stable boundary between unreliable sensor
// observations and automation decisions. Existing features can migrate onto
// it incrementally without changing their public behavior in one release.
const RuntimeStore = new RuntimeLedger(RUNTIME_LEDGER_PATH, {
  retentionDays: config.privacy?.runtimeRetentionDays || 30,
});
const LightingRecords = new LightingJournal(RuntimeStore, { automationRuntime: AutomationRuntime });
const SpatialRegistry = new SpaceRegistry({
  ...config.spaceRegistry,
  rooms: config.rooms || [],
  bindings: config.spaceRegistry.bindings || {},
  environmentSources: config.spaceRegistry.environmentSources || {},
});
const DecisionQuality = new DecisionQualityStore(DECISION_QUALITY_PATH, {
  ledger: RuntimeStore,
});
const SpatialEngine = new SpatialIntelligence({
  onCorrection: (correction) => handleCorrectionSignal(correction),
});
let HaRealtime = null;
const HomeState = new HomeStateEngine({
  homeId: config.home?.id || "home",
  statePath: HOME_STATE_PATH,
  eventsPath: HOME_EVENTS_PATH,
  ledger: RuntimeStore,
  modelRevisionResolver: () => HomeLayoutStore.get()?.revision,
  spaceResolver: (entity) => SpatialRegistry.resolve(entity),
  strictSpaceResolution: () => SpatialRegistry.managedAreas || !SpatialRegistry.registrySynced,
  spaceReference: ref => SpatialRegistry.resolveSpace(ref)?.name,
  spatialScopeResolver: (entity, context) => { let layout = null; try { layout = HomeLayoutStore.get(); } catch {} return resolveSensorSpatialScope(entity, { ...context, layout }); },
  sourceReliability: (adapter, sourceId) =>
    SpatialEngine.reliabilityFor(adapter, sourceId),
  environmentSource: (spaceId, metric) =>
    SpatialRegistry.environmentSource(spaceId, metric),
});

if (!fs.existsSync(SNAPSHOT_DIR))
  fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });

// Legacy face archive is read-only except for explicit withdrawal.
const FaceIdentity = createFaceIdentity({
  FACE_DATA_DIR,
  FACE_HELPER_PATH,
  FACE_INDEX_PATH,
  SNAPSHOT_PATH,
  execFile,
});
FaceIdentity.load();

// ============ LLM Token Usage Tracking ============
const TokenUsage = createTokenUsage({
  config,
  filePath: path.join(RUNTIME_DATA_DIR, "model-usage.sqlite"),
});
TokenUsage.load();
const RoomScans = createRoomScans({dataDir:RUNTIME_DATA_DIR,store:HomeLayoutStore});
const RoomPhotos = createRoomPhotos({
  dataDir: RUNTIME_DATA_DIR,
  store: HomeLayoutStore,
});
const RoomGeneration = createRoomGeneration({
  dataDir: RUNTIME_DATA_DIR,
  store: HomeLayoutStore,
  photos: RoomPhotos,
  config,
  TokenUsage,
});
const { RoomVideo, RoomExperience, CameraSpatial, routes: cameraSpatialRoutes, stop: stopRoomMedia } = createRoomMedia({
  dataDir: RUNTIME_DATA_DIR, store: HomeLayoutStore, photos: RoomPhotos, config, TokenUsage,
  getCameras: () => projectCameras(SpatialRegistry, CameraRegistry.list()),
  getRawCameras: () => CameraRegistry.cameras,
  readFrame: id => LiveCameras.readFrame(id), capture: (id, signal) => LiveCameras.capture(id, signal),
  captureHaFrame: id => CameraRegistry.frame(id),
  recordObservation: event => HomeState.emit(event),
  resolveObservationSpace: ref => resolveUniqueRegistrySpace(ref,SpatialRegistry),
  observationScope: () => HomeState.snapshot().haSourceScope,
  canRecordIdentity: (id,options) => HouseholdCare.resolveHistoryMember(id,options)?.consentGranted===true,
  recognizeCameraTarget: (bytes,scope) => HouseholdCare.cameraIdentity.recognize(bytes,scope), isCameraIdentityCurrent: value => HouseholdCare.cameraIdentity.isCurrent(value), cameraIdentityAvailable: () => HouseholdCare.cameraIdentity.available(),
  getSourceClient: () => HaRealtime, authorizeAdmin: (req, principal) => authorize3dAdmin(req, principal),
});
const HomePlanUnderstanding = createHomePlanUnderstanding({
  config,
  store: HomeLayoutStore,
  TokenUsage,
  dataDir: RUNTIME_DATA_DIR,
});
const {
  notifyXiaoai,
  tryBroadcastIntent,
  speakReply,
  pcmToWav,
  asrTranscribe,
  matchWakeWord,
  looksLikeCommand,
} = createSpeech({
  TokenUsage,
  config,
  haRequest,
  spawn,
  getVoicePipeline: () => VoicePipeline,
});

const AUDIO_DIR = runtimePaths.audioDir;
const AUDIO_PATH = runtimePaths.audioPath;
const CameraCapture = createCameraRuntime({
  AUDIO_PATH,
  CameraRegistry,
  SNAPSHOT_PATH,
  config,
  exec,
  execFile,
  primaryCameraUrl,
  spawn,
  getVoicePipeline: () => VoicePipeline,
});
const {
  detectStreamProfile,
  startSnapshotDaemon,
  stopSnapshotDaemon,
  refreshSnapshot,
  captureAll,
  captureSnapshot,
  MediaHub,
  streamConsumers,
} = CameraCapture;
const LiveCameras = createCameraLivePool({CameraRegistry,MediaHub,config,dataDir:RUNTIME_DATA_DIR,spawn,exec,execFile,proxyHaCameraStream,haCameraStreamStatus,readHaCameraFrame,canStream:req=>authorize3dAdmin(req,req.account)});


if (!fs.existsSync(AUDIO_DIR)) fs.mkdirSync(AUDIO_DIR, { recursive: true });

// ============ Persistent Home Memory ============
// A deliberately small, inspectable memory layer. It stores observations and
// user feedback locally, derives lightweight habits without extra LLM calls,
// and never executes a learned behaviour until it becomes an explicit rule.
const MEMORY_PATH = path.join(RUNTIME_DATA_DIR, "memory.json");
const MemoryEngine = createMemoryEngine({ MEMORY_PATH });
const {
  processNLCommand,
  answerLocalHomeQuestion,
  answerVisualQuestion,
  chitchatLLM,
} = createAssistant({
  getCaptureHealth: () =>
    MediaHub.status().healthy &&
    Date.now() - MediaHub.lastCorruptFrameAt > 5000,
  HomeState,
  MemoryEngine,
  RuntimeStore,
  SNAPSHOT_PATH,
  SpatialEngine,
  TokenUsage,
  config,
  haRequest,
});

MemoryEngine.load();

const handleCorrectionSignal = createCorrectionHandler({
  DecisionQuality,
  getEngine: () => AutomationEngine,
});
DecisionQuality.connectAutomationRuns(AutomationRuntime.records());

// ============ Automation Rules Engine ============
// Rules are evaluated piggyback on existing vision/audio analysis (zero extra LLM calls).
// Matched rules → cooldown check → dry-run guard → processNLCommand → HA execute → SSE broadcast.
const { fuzzyKeywordMatch, executeServiceSafe, naturalizeReply } =
  createDeviceActions({
    HomeState,
    TokenUsage,
    config,
    haRequest,
    getHaRealtime: () => HaRealtime,
    isCareReserved: (id, action) => !action.automationId && HouseholdCare.reserved(id),
    assertAutomationWritable: createAutomationWriteGuard({assertHealthy:()=>AutomationDefinitions.assertHealthy(),assertAuthority:(action,entity)=>AutomationDispatchAuthority(action,entity)}),
  });

const AutomationScope = createAutomationScope({
  spaces: () => SpatialRegistry.allRooms().map(room => ({ id: room.name, name: room.name })),
  snapshot: () => HomeState.snapshot(), users: () => AccountsStore.users.map(u => AccountsStore.public(u)),
  resolveSpace: device => SpatialRegistry.resolve({ entity_id: device.entityId, attributes: device.attributes }),
  strictSpaces: true,
});
const AutomationDefinitionService = createAutomationDefinitionService({
  store: AutomationDefinitions.aggregateStore(), validateScope: AutomationScope.validateScope,
  validateAuthority: AutomationScope.validateAuthority,
  executionSourceReady: () => HaConnection.sourceReady,
});
AutomationDefinitionService.invalidateLightingGrants("restart");
const AutomationDispatchAuthority = createAutomationDispatchAuthority({
  definitions: AutomationDefinitionService, records: () => AutomationRuntime.records(),
});
const PreferenceContinuity = createPreferenceContinuity();
const HouseholdCare = createHouseholdCare({
  recordIdentityObservation: require('./lib/services/identity-observation').createIdentityObservationBridge({snapshot:()=>HomeState.snapshot(),emit:event=>HomeState.emit(event)}),
  readCurrentPreference: PreferenceContinuity.readCurrentPreference,
  getPreferenceRevision: PreferenceContinuity.getPreferenceRevision,
  isPerceptionEnabled:()=>config.perception?.enabled!==false,
  runtime: AutomationRuntime,
  definitionStore: AutomationDefinitions,
  definitionService: AutomationDefinitionService,
  dataDir: RUNTIME_DATA_DIR,
  getUsers: () => AccountsStore.users.map((u) => AccountsStore.public(u)),
  snapshot: () => HomeState.snapshot(),
  resolveSpace: (device) =>
    SpatialRegistry.resolve({
      entity_id: device.entityId,
      attributes: device.attributes,
    })?.id,
  getEntity: (id) => haRequest("GET", "/api/states/" + encodeURIComponent(id)),
  executeServiceSafe: (action, entity) => { AutomationDefinitions.assertHealthy(); return executeServiceSafe(action, entity); },
  getFrame: () => {
    const c = CameraRegistry.primary(),
      f = MediaHub.snapshot(),
      h = MediaHub.status();
    return c?.spaceId && f
      ? {
          ...f,
          spaceId: SpatialRegistry.resolveSpace(c.spaceId)?.name,
          sourceToken: c,
          healthy: h.healthy && Date.now() - (h.lastCorruptFrameAt || 0) > 5000,
        }
      : null;
  },
});

const AutomationEngine = createAutomationEngine({
  runtime: AutomationRuntime,
  definitionStore: AutomationDefinitions,
  definitionService: AutomationDefinitionService,
  ACTIVITY_HISTORY_PATH,
  CONFIG_PATH,
  HomeState,
  config,
  currentAutomationEvidence: () => automationEvidence(HomeState.snapshot()),
  executeServiceSafe,
  haRequest,
  naturalizeReply,
  processNLCommand,
  speakReply,
  tryBroadcastIntent,
});
const AutomationDefinitionView = createAutomationDefinitionView({
  service: AutomationDefinitionService, runtime: AutomationRuntime, Care: HouseholdCare,
  snapshot: () => HomeState.snapshot(),
});
const AudioTranscription = createAudioTranscription({
  AUDIO_PATH,
  AutomationEngine,
  TokenUsage,
  config,
});
const { transcribeAudio } = AudioTranscription;

const Vision = createVision({
  getCaptureHealth: () => MediaHub.status(),
  AutomationEngine,
  FaceIdentity,
  HomeState,
  MemoryEngine,
  SNAPSHOT_PATH,
  TokenUsage,
  config,
  spawn,
  getSourceKey: () => CameraRegistry.primary(),
});
const {
  analyzeSnapshot,
  readVisualFingerprint,
  visualDifference,
  broadcastVision,
  visionSseClients,
} = Vision;

const HaConnection = createHaConnection({
  config, dataDir: RUNTIME_DATA_DIR, registry: SpatialRegistry, homeState: HomeState,
  definitions: AutomationDefinitionService,
  onSpatialChange: () => invalidateSpatialContext({ HouseholdCare, Vision, HomeState, SpatialEngine }),
  onStatus: status => { ProductAnalyticsObserver.status(status); if (status.error && status.retryCount <= 1) console.warn("[HA Realtime]", status.error); },
});
function startHaRealtime() {
  HaRealtime = HaConnection.start();
}

const Environment = createEnvironment({ HomeState, haRequest });
const { sampleEnvHistory, envHistory } = Environment;

// ============ Voice Control Pipeline ============
// Continuous PCM capture → VAD → utterance → ASR → wake-word match → /api/command

// One persistent RTSP ingest fans out video, audio and periodic AI snapshots.
// This avoids both the old video/voice mutex and the latency of HA transcoding.
const conversationConfig = config.voiceControl?.conversation || {};
const VoiceConversation = new VoiceConversationSession({
  enabled: conversationConfig.enabled !== false,
  idleTimeoutMs: (conversationConfig.idleTimeoutSec || 60) * 1000,
  maxTurns: conversationConfig.maxTurns || 8,
});

const VoicePipeline = createVoicePipeline({
  config,
  configPath: CONFIG_PATH,
  media: MediaHub,
  conversation: VoiceConversation,
  commands: {
    AutomationEngine,
    answerLocalHomeQuestion,
    answerVisualQuestion,
    chitchatLLM,
    executeServiceSafe,
    fuzzyKeywordMatch,
    haRequest,
    looksLikeCommand,
    matchWakeWord,
    naturalizeReply,
    processNLCommand,
    tryBroadcastIntent,
  },
  onUtterance: (wav) => {
    const c = CameraRegistry.primary();
    if (c?.spaceId && (config.voiceControl?.audioSource || "rtsp") === "rtsp")
      return HouseholdCare.recognize("voice", wav, SpatialRegistry.resolveSpace(c.spaceId)?.name);
  },
  speech: { asrTranscribe, pcmToWav, speakReply },
  spawn,
});

const PeriodicTasks = createPeriodicTasks({
  MediaHub,
  SNAPSHOT_PATH,
  Vision,
  analyzeSnapshot,
  broadcastVision,
  captureAll,
  config,
  detectStreamProfile,
  readVisualFingerprint,
  refreshSnapshot,
  sampleEnvHistory,
  startSnapshotDaemon,
  transcribeAudio,
  visualDifference,
});

const { AgentContext, ObservationPlan, PlanHandoff, CareCycles, History, GoalPlanner, SituationEvents } = createHouseholdHarness({
  readIdentity: (user) => HouseholdCare.context(user),
  readPreferences: (user) => LightingObservation.readMemories(user),
  readSystem: () => ({ perceptionEnabled: config.perception?.enabled !== false }),
  definitions: AutomationDefinitionService, runtime: AutomationRuntime, Care: HouseholdCare,
  AutomationEngine, resolveSpace: ref => resolveUniqueRegistrySpace(ref,SpatialRegistry),
  sourceReady:()=>HaConnection.sourceReady,
  knowledgeStore: RuntimeStore.knowledge, retentionDays: RuntimeStore.retentionDays, getHousehold: () => HomeState.snapshot(),
  careCycleStore: RuntimeStore.careCycles, getLayout: () => HomeLayoutStore.get(),
  getUsers: () => AccountsStore.users.map(user => AccountsStore.public(user)),
  resolveEventRooms: event => resolveCareEventRooms(event, HomeLayoutStore.get(), ref => SpatialRegistry.resolveSpace(ref), HomeState.snapshot()),
  readModelSettings: () => config.ai,
  recordUsage: (...args) => TokenUsage.recordFromResponse(...args),
});
// ============ HTTP Server ============

const authorize3dAdmin = createAdminRecheck({accounts: AccountsStore, security: SECURITY});
const AutomationLearning = require('./lib/lifecycle/automation-learning').createAutomationLearningIntegration({
  ledger: RuntimeStore, snapshot: () => HomeState.snapshot(), getLayout: () => HomeLayoutStore.get(),
  sourceReady: () => HaConnection.sourceReady, options: AutomationScope.options,
  validateScope: AutomationScope.validateScope, definitions: AutomationDefinitionService,
  haRequest, emit: event => HomeState.emit(event), accounts: AccountsStore, authorizeAdmin: authorize3dAdmin,
  readModelSettings: () => config.ai,
  recordUsage: (...args) => TokenUsage.recordFromResponse(...args),
  readPricing: () => config.llmPricing,
  getAccounts: () => AccountsStore.users.map(user => AccountsStore.public(user)),
  canRun: () => AutomationRuntime.active && config.perception?.enabled !== false,
});
const dispatchRoutes = createRouter([
  ...createProductAnalyticsRoutes({service:ProductAnalytics,accounts:AccountsStore,security:SECURITY}),
  ...cameraSpatialRoutes,
  ...createRoomScanRoutes({RoomScans,authorizeAdmin:authorize3dAdmin}),
  ...createHome3dRoutes({
    getPositionSourceKey: () => require("node:crypto").createHash("sha256").update(JSON.stringify([config.homeAssistant?.url,config.homeAssistant?.token])).digest("hex"),
    AgentContext,
    ObservationPlan, PlanHandoff, CareCycles, History, GoalPlanner,
    store: HomeLayoutStore,
    HomePlanUnderstanding,
    RoomPhotos,
    RoomGeneration,
    RoomExperience,
    RoomVideo,
    SpatialRegistry,
    HomeState,
    haRequest,
    getHaRealtime: () => HaRealtime,
    sourceReady:()=>HaConnection.sourceReady,
    waitForRegistry:options=>HaConnection.waitForRegistry(options),
    authorizeAdmin: authorize3dAdmin,
    canStream: (req) => authorize3dAdmin(req, req.account),
  }),
  ...createCameraRoutes({
    LiveCameras,
    CameraRegistry,
    getSpatialRevision: () => CameraSpatial.snapshot().sourceRevision,
    authorizeAdmin: authorize3dAdmin,
    SpatialRegistry,
    haRequest,
    primaryCameraUrl,
    proxyHaCameraStream,
    haCameraStreamStatus,
  }),
  ...createCareRoutes({ Care: HouseholdCare }),
  ...createLightingRoutes({
    definitionService: AutomationDefinitionService,
    HomeState,
    LightingObservation,
    LightingRecords,
    SpatialRegistry,
  }),
  ...createHouseholdRoutes({
    accounts: AccountsStore,
    productAnalyticsObserver: ProductAnalyticsObserver,
    beginManualLearning: AutomationLearning.beginManualLearning,
    recordManualControl: AutomationLearning.recordManualControl,
    authorizeAdmin: authorize3dAdmin,
    invalidateGrants: ({affectedSpaceIds, affectedSpaceNames, reason}) => AutomationDefinitionService.invalidateSpaceGrants([...new Set([...affectedSpaceIds, ...affectedSpaceNames])], reason),
    onSpaceSourcesChanged: () => HaConnection.configurationChanged(),
    CONFIG_PATH,
    DecisionQuality,
    getHaRealtime: () => HaRealtime,
    HomeState,
    RuntimeStore,
    SpatialEngine,
    SpatialRegistry,
    config,
    envHistory,
    haRequest,
    getLastEnvSnapshot: () => Environment.lastEnvSnapshot,
    sampleEnvHistory,
  }),
  ...createFacesRoutes({ FaceIdentity, SNAPSHOT_PATH }),
  ...createMediaRoutes({
    MediaHub,
    LiveCameras,
    SNAPSHOT_PATH,
    getBadFrameStreak: () => CameraCapture.badFrameStreak,
    cameraProcesses,
    captureSnapshot,
    config,
    detectStreamProfile,
    getLastSnapshotTime: () => CameraCapture.lastSnapshotTime,
    setLastSnapshotTime: (value) => {
      CameraCapture.lastSnapshotTime = value;
    },
    primaryCameraUrl,
    spawn,
    stopSnapshotDaemon,
    streamConsumers,
    getStreamProfile: () => CameraCapture.streamProfile,
  }),
  ...createUsageRoutes({ TokenUsage, config, CONFIG_PATH }),
  ...createPerceptionRoutes({config,CONFIG_PATH,authorizeAdmin:authorize3dAdmin,onChange:enabled=>{
    CameraSpatial.invalidate();
    PeriodicTasks.invalidatePerception();
    if(!enabled){HouseholdCare.pausePerception();Vision.cancelPending();AudioTranscription.cancelPending();VoicePipeline.stop();HomeState.invalidateModelPerception();}
    else if(config.voiceControl?.enabled===true)VoicePipeline.start();
  }}),
  ...createInsightsRoutes({
    MemoryEngine,
    TokenUsage,
    analyzeSnapshot,
    getLastAnalysis: () => Vision.lastAnalysis,
    visionSseClients,
  }),
  ...createAutomationDefinitionRoutes({ service: AutomationDefinitionService, view: AutomationDefinitionView, accounts: AccountsStore,
    getOptions: AutomationScope.options, snapshot: () => HomeState.snapshot(), refresh: () => { AutomationEngine.refreshDefinitions(); HouseholdCare.refreshDefinitions(); AutomationEngine.evaluateSuggestions(); } }),
  ...require('./lib/routes/automation-learning').createAutomationLearningRoutes({service: AutomationLearning.service, knowledge: AutomationLearning.knowledge, background: AutomationLearning.background, accounts: AccountsStore,
    authorizeAdmin: (req, principal) => authorize3dAdmin(req, principal) ? AccountsStore.session(req) : null,
    refresh: () => { AutomationEngine.refreshDefinitions(); HouseholdCare.refreshDefinitions(); } }),
  ...createAutomationRoutes({ authorizeAdmin:authorize3dAdmin, AutomationEngine, HomeState, AutomationRuntime, definitionService: AutomationDefinitionService, getFeedbackUrl: (user, runId) => HouseholdCare.feedbackLink(user, runId), getEntity: (id) => haRequest("GET", "/api/states/" + encodeURIComponent(id)) }),
  ...createCommandsRoutes({
    AutomationEngine,
    answerLocalHomeQuestion,
    answerVisualQuestion,
    chitchatLLM,
    config,
    executeServiceSafe,
    fuzzyKeywordMatch,
    haRequest,
    looksLikeCommand,
    naturalizeReply,
    processNLCommand,
    speakReply,
    tryBroadcastIntent,
  }),
  ...createVoiceRoutes({
    CONFIG_PATH,
    VoicePipeline,
    getAudioTranscripts: () => AudioTranscription.transcripts,
    captureAll,
    config,
    notifyXiaoai,
    transcribeAudio,
  }),
  ...createSettingsRoutes({
    resetHaTransport, reconnectHa: () => startHaRealtime(),
    accounts: AccountsStore, onHaConnectionChanged: () => startHaRealtime(),
    beforeHaConnectionChanged: next => HaConnection.prepareSourceChange(next),
    CONFIG_PATH,
    MediaHub,
    SECURITY,
    config,
    restartApplication,
  }),
]);

const server = createHttpServer({
  root: __dirname,
  version: require("./package.json").version,
  accounts: AccountsStore,
  security: SECURITY,
  reviewPreference: HouseholdCare.reviewPreference,
  requestMemory: PreferenceContinuity.requestMemory,
  dispatchRoutes,
});

let disconnectHouseholdEvents = () => {};

async function stopApplicationResources() {
  await AutomationLearning.background.stop();
  disconnectHouseholdEvents();
  stopRoomMedia();
  LiveCameras.stop();
  AutomationRuntime.stop();
  AutomationEngine.stop();
  HouseholdCare.stop();
  AutomationDefinitions.close();
  PeriodicTasks.stop();
  Vision.stop();
  RoomGeneration.stop();
  RoomExperience.stop();
  RoomVideo.stop();
  resetHaCameraFrames();
  MediaHub.backgroundVideo = false;

  try {
    VoicePipeline.stop();
  } catch {}
  try {
    stopSnapshotDaemon("application restart");
  } catch {}
  if (
    CameraCapture.snapshotRefreshProcess &&
    !CameraCapture.snapshotRefreshProcess.killed
  ) {
    try {
      CameraCapture.snapshotRefreshProcess.kill("SIGKILL");
    } catch {}
    CameraCapture.snapshotRefreshProcess = null;
  }
  MediaHub.videoClients.forEach((client) => {
    try {
      client.end();
    } catch {}
  });
  MediaHub.videoClients.clear();
  MediaHub.audioSubscribers.clear();
  if (MediaHub.restartTimer) {
    clearTimeout(MediaHub.restartTimer);
    MediaHub.restartTimer = null;
  }
  if (MediaHub.watchdogTimer) {
    clearInterval(MediaHub.watchdogTimer);
    MediaHub.watchdogTimer = null;
  }
  MediaHub.stopProcess("application restart");
  try {
    HaRealtime?.stop();
  } catch {}

  for (const clients of [
    visionSseClients,
    AutomationEngine.sseClients,
    VoicePipeline.sseClients,
  ]) {
    clients?.forEach((client) => {
      try {
        client.end();
      } catch {}
    });
    clients?.clear?.();
  }
}

const ApplicationControl = require('./lib/lifecycle/application-control').createApplicationControl({
  server, stopResources: stopApplicationResources, getIngest: () => MediaHub.ff,
  closeStores: () => { TokenUsage.close(); RuntimeStore.close(); },
  spawn, execPath: process.execPath, entry: __filename, cwd: __dirname, env: process.env,
});
ApplicationControl.start();
function restartApplication() { return ApplicationControl.restart(); }

server.listen(PORT, SECURITY.host, () => {
  require('./lib/lifecycle/server-startup-log').logServerStartup({PORT,SECURITY,config,primaryCameraUrl});
  disconnectHouseholdEvents = startHouseholdEvents({
    config, definitions: AutomationDefinitionService, runtime: AutomationRuntime,
    engine: AutomationEngine, care: HouseholdCare, homeState: HomeState,
    spatial: SpatialEngine, quality: DecisionQuality, careCycles: CareCycles, situationEvents: SituationEvents,
    startHaRealtime, cameraSpatial: CameraSpatial, voice: VoicePipeline, learning: AutomationLearning.background,
  });
  PeriodicTasks.start();
});
