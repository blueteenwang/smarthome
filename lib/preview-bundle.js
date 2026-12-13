// Local preview snapshots are content checks, not privacy or release approval.
// Importing this module performs no filesystem IO.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { TextDecoder } = require('node:util');
const {PUBLIC_ASSET_HASHES,isReviewedPublicAsset}=require('./public-asset-policy');

const MANIFEST = 'PREVIEW-MANIFEST.json';
const ROOT_FILES = Object.freeze([
  'LICENSE', 'COMMERCIAL_LICENSE.md', 'server.js', 'package.json', 'package-lock.json', 'config.json.example',
  'setup.html', 'setup-onboarding.mjs', 'setup-onboarding.css',
  'automation-learning.mjs', 'automation-workspace.js', 'automation-workspace.css', 'index-world.html', 'home-onboarding.js', 'home-overview-state.js', 'home-live-facts.js',
  'product-analytics.mjs', 'product-analytics-schema.mjs', 'product-analytics-flow.mjs', 'product-analytics-receipts.mjs', 'index.html', 'login.html', 'account.html', 'preferences.html', 'lighting.html',
  'household-care.js', 'usage.html', 'usage-charts.js', 'workspace.css',
  'design-system.css', 'appearance.js', 'device-model.js', 'device-controls.js', 'television-media.js', 'device-feedback-policy.js', 'family-navigation.js',
  'device-controls.css', 'home-appearance-model.js', 'home-device-identity.js', 'home-layout-model.js', 'cameras.html', 'spaces.html',
  'space-management.js', 'ui-integration.js', 'feature-theme.css',
  'interaction.js', 'interaction.css', 'mse-test.html', 'camera-preview.js',
]);
const SOURCE_DIRS = Object.freeze(['lib', 'vendor', 'home3d', 'scripts']);
const PUBLIC_TREE_FILES = Object.freeze([
  "home3d/layout-transfer.mjs", "home3d/layout-transfer-dialog.mjs",
  "home3d/opening-through-wall.mjs",
  "home3d/side-open-bookcase.mjs", "home3d/cylinder-speaker.mjs", "home3d/ceiling-return-grille.mjs", "home3d/plumbed-vacuum-station.mjs", "home3d/metal-wrapped-pier.mjs", "home3d/interior-room-visibility.mjs", "home3d/recessed-downlight.mjs", "home3d/mobile-render-policy.mjs", "home3d/performance-segments.mjs", "home3d/layered-headboard-wall.mjs", "home3d/furniture-fixed-parts.mjs", "home3d/desk-light-field.mjs", "home3d/decorative-light-preview.mjs", "home3d/binding-candidates.mjs", "home3d/binding-picker.mjs", "home3d/cross-leg-desk.mjs", "home3d/desk-lamp-visual.mjs", "home3d/computer-furniture.mjs", "home3d/camera-c6wi.mjs", "home3d/recessed-light-row.mjs", "home3d/smart-plug-visual.mjs", "home3d/furniture-light-presets.mjs",
  "home3d/actor-figure.mjs",
  "home3d/opening-casing.mjs",
  "home3d/decorative-light-editor.mjs",
  "home3d/decorative-light-fixtures.mjs",
  "home3d/light-circuit.mjs",
  "home3d/architectural-details.mjs",
  "home3d/bay-window.mjs",
  "home3d/room-partition-model.mjs",
  "home3d/room-partition-editor.mjs",
  "home3d/room-partition-camera.mjs",
  "home3d/shared-wall-model.mjs",
  "home3d/shared-wall-render.mjs",
  "home3d/wall-topology-editor.mjs",
  "home3d/bathroom-accessories.mjs",
  "home3d/bathroom-furnishings.mjs",
  "home3d/bathroom-vanity.mjs",
  "home3d/quiet-bedroom-details.mjs",
  "home3d/photo-furnishings.mjs", "home3d/recessed-entry-cabinet.mjs", "home3d/display-track-socket.mjs", "home3d/hydroponic-plant.mjs", "home3d/panel-base-dining-table.mjs", "home3d/ceiling-presence-sensor.mjs", "home3d/sleeping-mat.mjs", "home3d/bed-surface-support.mjs", "home3d/window-opening-metrics.mjs", "home3d/light-circuit-editor.mjs", "home3d/light-circuit-members.mjs", "home3d/opening-interaction.mjs", "home3d/opening-manipulator.mjs", "home3d/opening-editor.mjs", "home3d/vacuum-position.mjs", "home3d/vacuum-map-editor.mjs", "home3d/vacuum-visual.mjs",
  "lib/vacuum-telemetry.js", "lib/camera-floor-map.js", "lib/camera-view-guard.js", "lib/camera-pose-map.js", "lib/camera-partial-position.js", "lib/adapters/camera-spatial-frame.js", "lib/adapters/camera-target-identity.js", "lib/lifecycle/room-media.js",
  "lib/services/camera-spatial.js", "lib/routes/camera-spatial.js", "lib/adapters/local-object-detector.js", "lib/adapters/local-body-posture.js", "scripts/body-pose-vision.swift", "lib/adapters/local-yolox-detector.js",
  "scripts/install-camera-detection.js", "home3d/camera-spatial.mjs", "home3d/camera-observations.mjs", "home3d/camera-calibration.mjs", "home3d/camera-pose-editor.mjs",
  "lib/cover-semantics.js",
  "lib/adapters/floorplan-model-response.js", "home3d/laundry-split.mjs", "home3d/laundry-split-dialog.mjs", "home3d/device-groups.mjs", "home3d/laundry-groups.mjs", "home3d/laundry-panel.mjs", "home3d/airer-link.mjs", "home3d/airer-controls.mjs", "home3d/label-visibility.mjs", "home3d/concealed-wall-finish.mjs", "home3d/fluted-wood-finish.mjs",
  "home3d/device-visual-motion.mjs", "home3d/furniture-library.mjs", "home3d/device-panel-controls.mjs",
  "home3d/television-player.mjs", "home3d/television-screen.mjs", "lib/http/ha-media.js", "lib/adapters/ha-media.js", "lib/services/ha-media.js", "lib/routes/ha-media.js",
  "home3d/room-outline-model.mjs", "home3d/room-outline-editor.mjs",
  "home3d/plan-detection-task.mjs",
  "home3d/room-drawing-tools.mjs",
  "home3d/layout-reload-fence.mjs",
  "home3d/layout-schemes.mjs",
  "home3d/chaise-sofa.mjs",
  "home3d/angled-sofa.mjs",
  "home3d/drum-coffee-table.mjs",
  "home3d/room-environment.mjs",
  "home3d/media-wall.mjs","home3d/decorative-lights.mjs","home3d/soft-furnishings.mjs","home3d/central-air.mjs","home3d/bedroom-furnishings.mjs","home3d/utility-cabinet.mjs","home3d/display-cabinet.mjs","home3d/laundry-furnishings.mjs","home3d/drying-rack.mjs","home3d/opening-model.mjs",
  "lib/services/lighting-identity-fence.js",
  "lib/services/lighting-preference-fence.js",
  "lib/services/preference-continuity.js",
  "lib/services/home-facts-stream.js",
  "lib/services/lighting-session-lifecycle.js",
  "home3d/cover-state.mjs",
  "lib/household-observation-plan.js", "lib/services/household-observation-plan.js",
  "lib/services/household-harness.js",
  "lib/services/household-plan-handoff.js",
  "lib/services/lighting-authorized-recheck.js",
  "lib/routes/home3d-handoff.js",
  "lib/services/home3d-agent-evidence.js",
  "lib/adapters/household-plan-model.js",
  "lib/household-agent-context.js", "lib/services/household-agent-context.js",
  "lib/household-knowledge.js", "lib/household-knowledge-store.js", "lib/household-state-index.js",
  "lib/services/household-knowledge.js", "lib/adapters/camera-household-observations.js",
  "lib/care-cycle-plan.js", "lib/care-cycle-store.js", "lib/care-cycle-scope.js",
  "lib/services/household-care-cycle.js", "lib/routes/home3d-care-cycles.js", "lib/lifecycle/household-events.js",
  "lib/services/lighting-observation.js",
  "home3d/default-furnishing.mjs", "home3d/device-change-feedback.mjs",
  "home3d/furniture-size.mjs", "home3d/furniture-size-editor.mjs",
  "home3d/layout-id.mjs", "home3d/furniture-editor.mjs", "home3d/furniture-assist.mjs", "home3d/device-action-feedback.mjs",
  "home3d/modeling-snap.mjs", "home3d/model-placement.mjs",
  "home3d/capture-view.mjs", "lib/scan-capture-profile.js", "scripts/reconstruct-room-photo.py",
  "vendor/owlnest/GENERATED.json",
  "vendor/owlnest/LICENSE",
  "vendor/owlnest/README.md",
  "vendor/owlnest/UPSTREAM.json",
  "vendor/owlnest/core/build.mjs",
  "vendor/owlnest/core/footprint.mjs",
  "vendor/owlnest/core/geometry.mjs",
  "vendor/owlnest/core/graph.mjs",
  "vendor/owlnest/core/low-walls.mjs",
  "vendor/owlnest/core/procedural.mjs",
  "vendor/owlnest/core/textures.mjs",
  "vendor/owlnest/core/types.mjs",
  "vendor/owlnest/index.mjs",
  "vendor/owlnest/models/LICENSE-Kenney.txt",
  "vendor/owlnest/models/README.md",
  "vendor/owlnest/models/bedDouble.glb",
  "vendor/owlnest/models/cabinetTelevision.glb",
  "vendor/owlnest/models/kitchenFridge.glb",
  "vendor/owlnest/models/loungeDesignChair.glb",
  "vendor/owlnest/models/loungeDesignSofa.glb",
  "vendor/owlnest/models/model-hashes.json",
  "vendor/owlnest/models/table.glb",
  "vendor/owlnest/models/tableCoffee.glb",
  "vendor/owlnest/models/televisionModern.glb",
  "vendor/owlnest/rebuild.mjs",
  "vendor/owlnest/upstream/plan/build.ts",
  "vendor/owlnest/upstream/plan/footprint.ts",
  "vendor/owlnest/upstream/plan/geometry.ts",
  "vendor/owlnest/upstream/plan/graph.ts",
  "vendor/owlnest/upstream/plan/low-walls.ts",
  "vendor/owlnest/upstream/plan/procedural.ts",
  "vendor/owlnest/upstream/plan/textures.ts",
  "vendor/owlnest/upstream/plan/types.ts",
  "home3d/owlnest-adapter.mjs",
  "home3d/owlnest-furniture.mjs",
  "home3d/owlnest-scene.mjs",
  "home3d/render-hit.mjs",
  "lib/public-asset-policy.js", "lib/services/product-analytics.js", "lib/routes/product-analytics.js", "lib/adapters/product-analytics-observer.js",
  "lib/adapters/ha-connection-probe.js", "lib/routes/ha-reconnect.js", "lib/ha-connection-test.js",
  "home3d/soft-furniture.mjs", "home3d/detail-scene.mjs", "home3d/surface-materials.mjs", "home3d/reference-models.mjs",
  "vendor/models/reference-sofa.glb", "vendor/models/REFERENCE_MODELS.md",
  "home3d/furniture-placement-preview.mjs", "home3d/plan-calibration.mjs", "home3d/plan-calibration-dialog.mjs", "home3d/device-presentation.mjs",
  "home3d/room-connections.mjs", "home3d/household-assistant.mjs", "home3d/household-memory.mjs", "lib/services/identity-observation.js",
  "lib/household-situation.js", "lib/services/household-situation.js", "lib/services/household-situation-events.js",
  "lib/household-history-view.js", "lib/household-planning-memory.js",
  "lib/automation-learning-model.js", "lib/adapters/automation-learning-model.js", "lib/household-learning-knowledge.js", "lib/services/household-learning-knowledge.js", "lib/automation-learning-budget.js", "lib/services/automation-learning-background.js", "lib/lifecycle/application-control.js", "lib/automation-learning.js", "lib/services/automation-learning.js", "lib/routes/automation-learning.js",
  "lib/adapters/automation-learning-evidence.js", "lib/lifecycle/automation-learning.js", "lib/lifecycle/server-startup-log.js",
  "lib/household-history-query.js", "lib/services/household-history.js", "lib/routes/home3d-household-history.js",
  "lib/household-goal-plan.js", "lib/services/household-goal-planner.js", "lib/routes/home3d-household-goals.js",
  "home3d/household-context.mjs", "lib/household-context.js", "lib/automation-event-scope.js",
  "home3d/room-scan.mjs", "home3d/scan-scene.mjs",
  "lib/room-scan-model.js", "lib/services/room-scans.js", "lib/routes/room-scans.js",
  "vendor/three/GLTFLoader.js", "vendor/three/BufferGeometryUtils.js",
  "home3d/app.mjs",
  "home3d/light-editor.mjs",
  "home3d/device-rotation.mjs",
  "home3d/object-translation.mjs",
  "home3d/fridge-binding.mjs",
  "home3d/fridge-panel.mjs",
  "home3d/xiaoai-speaker-visual.mjs",
  "home3d/workspace-panels.mjs",
  "home3d/spatial-device-navigation.mjs",
  'home3d/appliance-model-state.mjs','home3d/appliance-model-display.mjs','home3d/appliance-model-scene.mjs',"home3d/label-plan-cache.mjs", "home3d/overview-label-policy.mjs", "home3d/editor-toolbar.mjs",
  "home3d/device-anchor.mjs",
  "home3d/display-policy.mjs",
  "home3d/entry.mjs",
  "home3d/flat-scene.mjs",
  "home3d/lighting.mjs",
  "home3d/local-plan-review.mjs",
  "home3d/plan-review-canvas.mjs",
  "home3d/object-dialog.mjs", "home3d/objects.mjs",
  "home3d/plan-recognition.mjs",
  "home3d/plan-closed-regions.mjs",
  "home3d/plan-window-evidence.mjs",
  "home3d/plan-open-region-evidence.mjs",
  "home3d/plan-exterior-gap-evidence.mjs",
  "home3d/plan-closure-recovery.mjs",
  "home3d/plan-multiresolution.mjs",
  "home3d/plan-protected-expansion.mjs",
  "home3d/room-experience.mjs",
  "home3d/room-live.mjs",
  "home3d/room-overlay-editor.mjs",
  "home3d/room-photos.mjs",
  "home3d/scene.mjs",
  "home3d/spatial-waypoints.mjs",
  "home3d/spatial-navigation-map.mjs",
  "home3d/navigation-point-editor.mjs",
  "home3d/spatial-presence.mjs",
  "home3d/semantic-review.mjs",
  "home3d/space-navigation.mjs",
  "home3d/state-observation.mjs",
  "home3d/workspace.css",
  "lib/account-recheck.js",
  "lib/account-routes.js",
  "lib/routes/setup-onboarding.js",
  "lib/product-analytics-config.js",
  "lib/accounts.js",
  "lib/admin-recheck.js",
  "lib/adapters/go2rtc-preview.js",
  "lib/adapters/ha-camera-observation.js",
  "lib/adapters/ha-client.js",
  "lib/adapters/legacy-face-helper.js",
  "lib/adapters/rtsp-control.js",
  "lib/adapters/rtsp-native-preview.js",
  "lib/adapters/rtsp-packet-preview.js",
  "lib/adaptive-vad.js",
  "lib/atomic-json.js",
  "lib/automation-aggregate-store.js",
  "lib/automation-corrections.js",
  "lib/automation-definition-service.js",
  "lib/automation-definition-store.js",
  "lib/automation-dispatch-authority.js",
  "lib/automation-draft.js",
  "lib/automation-evidence.js",
  "lib/automation-execution.js",
  "lib/automation-history.js",
  "lib/automation-mode.js",
  "lib/automation-policy-evidence.js",
  "lib/automation-restore-review.js",
  "lib/automation-run-store.js",
  "lib/automation-session-result.js",
  "lib/automation-storage-migration.js",
  "lib/automation-timeline.js",
  "lib/camera-matrix.js",
  "lib/camera-routes.js",
  "lib/decision-quality.js",
  "lib/device-status-qa.js",
  "lib/embedded-memory.js",
  "lib/family-world-model.js",
  "lib/frame-quality.js",
  "lib/ha-realtime.js",
  "lib/home-history-qa.js",
  "lib/home-plan-evaluation.js",
  "lib/home-plan-semantic.js",
  "lib/home-state.js",
  "lib/space-occupancy.js",
  "lib/sensor-spatial-scope.js",
  "lib/sensor-spatial-context.js",
  "lib/http/router.js",
  "lib/http/server.js",
  "lib/identity-context.js",
  "lib/lifecycle/automation-runtime.js",
  "lib/lifecycle/ha-connection.js",
  "lib/lifecycle/periodic-tasks.js",
  "lib/lifecycle/spatial-context.js",
  "lib/light-verification.js",
  "lib/lighting-context.js",
  "lib/lighting-executor.js",
  "lib/lighting-journal.js",
  "lib/lighting-observer.js",
  "lib/lighting-options.js",
  "lib/lighting-preview.js",
  "lib/lighting-runner.js",
  "lib/lighting-session.js",
  "lib/media-preview.js",
  "lib/memory-client.js",
  "lib/memory-connection.js",
  "lib/personal-memory.js",
  "lib/preference-evidence.js",
  "lib/preference-review.js",
  "lib/preview-bundle.js",
  "lib/photo-link-scope.js",
  "lib/room-confirmed-links.js",
  "lib/room-generation-model.js",
  "lib/room-view-model.js",
  "lib/routes/automation-control.js",
  "lib/routes/automation-definitions.js",
  "lib/routes/automation.js",
  "lib/routes/camera.js",
  "lib/routes/care.js",
  "lib/routes/commands.js",
  "lib/routes/faces.js",
  "lib/routes/home3d.js",
  "lib/routes/household.js",
  "lib/routes/ha-select.js",
  "lib/routes/perception.js",
  "lib/routes/insights.js",
  "lib/routes/lighting.js",
  "lib/routes/media.js",
  "lib/routes/settings.js",
  "lib/routes/space-sources.js",
  "lib/routes/usage.js",
  "lib/routes/voice.js",
  "lib/rtp-payload.js",
  "lib/rtsp-packet-stream.js",
  "lib/rtsp-preview-profile.js",
  "lib/rule-episode-gate.js",
  "lib/rule-policy.js",
  "lib/runtime-ledger.js",
  "lib/runtime-paths.js",
  "lib/security-boundary.js",
  "lib/services/assistant.js",
  "lib/services/audio-transcription.js",
  "lib/services/automation-definition-view.js",
  "lib/services/automation-engine.js",
  "lib/services/automation-scope.js",
  "lib/services/camera-profile.js",
  "lib/services/camera-runtime.js",
  "lib/services/camera-live-pool.js",
  "lib/services/default-automation.js",
  "lib/services/device-actions.js",
  "lib/services/environment.js",
  "lib/services/face-identity.js",
  "lib/services/ha-space-reconciliation.js",
  "lib/services/home-layout-store.js",
  "lib/services/home-layout-schemes.js",
  "lib/services/home-memory.js",
  "lib/services/home-plan-understanding.js",
  "lib/adapters/floorplan-model-request.js",
  "lib/adapters/plan-review-image.js",
  "lib/adapters/plan-review-png.js",
  "lib/adapters/plan-local-candidates.js",
  "lib/adapters/plan-candidate-image.js",
  "lib/adapters/plan-candidate-sheet.js",
  "lib/adapters/plan-candidate-selection.js",
  "lib/adapters/plan-model-image.js",
  "lib/services/household-care.js",
  "lib/services/local-biometrics.js",
  "lib/services/member-identity.js",
  "lib/services/room-experience-evidence.js",
  "lib/services/room-experience.js",
  "lib/services/room-generation.js",
  "lib/services/room-overlay-helper.js",
  "lib/services/room-photos.js",
  "lib/services/room-video.js",
  "lib/services/shared-camera-capture.js",
  "lib/services/space-registry-config.js",
  "lib/services/speech.js",
  "lib/services/token-usage.js",
  "lib/services/vision-errors.js",
  "lib/services/vision.js",
  "lib/services/voice-pipeline.js",
  "lib/session-store.js",
  "lib/settings-patch.js",
  "lib/space-config.js",
  "lib/space-projection.js",
  "lib/space-sources.js",
  "lib/spatial-intelligence.js",
  "lib/utf8-body.js",
  "lib/view-signature.js",
  "lib/visual-question.js",
  "lib/voice-conversation.js",
  "lib/voice-output-router.js",
  "scripts/architecture-check.js",
  "scripts/automation-storage.js",
  "scripts/build-family-world.js",
  "scripts/container-smoke.js",
  "scripts/container-onboarding-smoke.js",
  "scripts/container-entrypoint.js",
  "scripts/onboarding-smoke.js",
  "scripts/build-docker-starter.js",
  "scripts/container-smoke-state.js",
  "scripts/data-admin.js",
  "scripts/evaluate-home-plan.js",
  "scripts/face-vision.swift",
  "scripts/identity-local.py",
  "scripts/init-admin.js",
  "scripts/install-identity.py",
  "scripts/privacy-check.js",
  "scripts/release-check.js",
  "scripts/release-license-gates.js",
  "scripts/room-preview-server.js",
  "scripts/stage-preview.js",
  "scripts/start.sh",
  "scripts/ui-check.js",
  "scripts/verify-container-source.js",
  "scripts/verify-memory-snapshot.js",
  "vendor/memory-core/LICENSE", "vendor/memory-core/README.md",
  "vendor/memory-core/SNAPSHOT.json",
  "vendor/memory-core/lib/memory-store.js",
  "vendor/memory-core/lib/preferences.js",
  "vendor/three/LICENSE",
  "vendor/three/OrbitControls.js",
  "vendor/three/SOURCE.md",
  "vendor/three/three.core.min.js",
  "vendor/three/three.module.min.js",
]);
const PUBLIC_TREE_SET = new Set(PUBLIC_TREE_FILES);
const EXTENSIONS = new Set(['.js', '.mjs', '.css', '.html', '.json', '.md', '.py', '.sh', '.swift', '.ts', '.txt']);
const PRIVATE_PARTS = new Set(['runtime', 'config', 'logs', 'sessions', 'photos', 'snapshots', 'audio', 'backups', 'node_modules', 'data', 'home3d-data', 'face-data', 'member-features', 'identity-models']);
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_FILES = 5000;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw Error(message); };
const validPath = value => typeof value === 'string' && value.length <= 400 &&
  value.split('/').every(part => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part) && !PRIVATE_PARTS.has(part)) &&
  !value.includes('\\');
function allowedFile(relative) {
  if (ROOT_FILES.includes(relative)) return true;
  if (!validPath(relative) || !PUBLIC_TREE_SET.has(relative)) return false;
  const name = path.posix.basename(relative);
  if (/\.(bak|log|sqlite|db)(\.|$)/i.test(name)) return false;
  return EXTENSIONS.has(path.posix.extname(relative)) || relative === 'vendor/memory-core/LICENSE' || relative === 'vendor/three/LICENSE' || relative === 'vendor/owlnest/LICENSE' || Object.hasOwn(PUBLIC_ASSET_HASHES,relative);
}
function statNoLink(file) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink()) fail('Symbolic links are not allowed');
  return stat;
}
function noLinkedAncestors(file) {
  const absolute = path.resolve(file), root = path.parse(absolute).root;
  let current = root;
  for (const part of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    statNoLink(current);
  }
  return absolute;
}
function stamp(stat) { return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs, stat.mode].join(':'); }
function readFile(file, relative) {
  const before = statNoLink(file);
  if (!before.isFile() || before.size > MAX_FILE_BYTES) fail('Only bounded regular public text files are allowed');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd);
    if (stamp(opened) !== stamp(before)) fail('Source changed while reading; retry staging');
    const bytes = fs.readFileSync(fd);
    if (bytes.length > MAX_FILE_BYTES) fail('Source exceeds file size limit');
    if (Object.hasOwn(PUBLIC_ASSET_HASHES,relative)) {
      // Only this reviewed public reference asset may contain binary bytes.
      if (!isReviewedPublicAsset(relative,bytes)) fail('Reference asset provenance mismatch');
    } else {
      if (bytes.includes(0)) fail('Unknown binary content is not allowed');
      try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { fail('Unknown binary content is not allowed'); }
    }
    if (stamp(fs.fstatSync(fd)) !== stamp(before) || stamp(statNoLink(file)) !== stamp(before)) fail('Source changed while reading; retry staging');
    return { bytes, stamp: stamp(before) };
  } finally { fs.closeSync(fd); }
}
function inventory(root, { bundle = false } = {}) {
  if (!statNoLink(root).isDirectory()) fail('Snapshot root must be a directory');
  const files = [], directories = [], stamps = [];let totalBytes = 0;
  function visit(relative) {
    if (!validPath(relative)) fail('Unapproved public source path');
    const absolute = path.join(root, relative), stat = statNoLink(absolute);
    stamps.push([relative, stamp(stat)]);
    if (stat.isDirectory()) {
      if (!SOURCE_DIRS.includes(relative.split('/')[0]) || !PUBLIC_TREE_FILES.some(file => file.startsWith(relative + '/'))) fail('Unapproved source directory');
      directories.push(relative);
      for (const name of fs.readdirSync(absolute).sort()) visit(relative + '/' + name);
    } else {
      if (!allowedFile(relative)) fail('Unapproved public source file');
      const value = readFile(absolute, relative);
      totalBytes += value.bytes.length;
      if (totalBytes > 128 * 1024 * 1024) fail('Snapshot exceeds the bounded public source size');
      files.push({ path: relative, size: value.bytes.length, sha256: sha256(value.bytes) });
      if (files.length > MAX_FILES) fail('Snapshot has too many files');
    }
  }
  const rootEntries = fs.readdirSync(root).sort();
  if (bundle) {
    const expected = new Set([...ROOT_FILES, ...SOURCE_DIRS, MANIFEST]);
    if (rootEntries.some(name => !expected.has(name))) fail('Snapshot contains extra files or directories');
  }
  for (const relative of [...ROOT_FILES, ...SOURCE_DIRS].sort()) visit(relative);
  const present = new Set(files.map(file => file.path));
  const required = [...ROOT_FILES, ...PUBLIC_TREE_FILES];
  if (present.size !== required.length || required.some(file => !present.has(file))) fail('Required public source inventory is incomplete');
  return { files: files.sort((a, b) => a.path.localeCompare(b.path, 'en')), directories: directories.sort(), stamps: stamps.sort() };
}
function contentHash(files, directories) { return sha256(JSON.stringify({ files, directories })); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function verifyPreview({ bundleDir } = {}) {
  if (typeof bundleDir !== 'string' || !bundleDir) fail('Explicit bundle directory is required');
  const root = noLinkedAncestors(bundleDir);
  let manifest;
  try { manifest = JSON.parse(readFile(path.join(root, MANIFEST)).bytes.toString('utf8')); }
  catch { fail('Snapshot manifest cannot be read safely'); }
  const keys = ['schemaVersion', 'purpose', 'releaseReadiness', 'privacyReviewed', 'bundleId', 'entry', 'nodeVersion', 'files', 'directories', 'contentHash'].sort();
  if (!manifest || !same(Object.keys(manifest).sort(), keys) || manifest.schemaVersion !== 1 ||
    manifest.purpose !== 'local-preview' || manifest.releaseReadiness !== 'not-release-ready' || manifest.privacyReviewed !== false ||
    !/^[a-f0-9]{32}$/.test(manifest.bundleId) || manifest.entry !== 'server.js' || !/^v\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(manifest.nodeVersion) ||
    !Array.isArray(manifest.files) || !Array.isArray(manifest.directories)) fail('Snapshot manifest contract is invalid');
  const actual = inventory(root, { bundle: true }), stable = inventory(root, { bundle: true });
  if (!same(actual, stable) || !same(manifest, JSON.parse(readFile(path.join(root, MANIFEST)).bytes.toString('utf8')))) fail('Snapshot changed while verifying');
  if (!same(actual.files, manifest.files) || !same(actual.directories, manifest.directories) || contentHash(actual.files, actual.directories) !== manifest.contentHash) fail('Snapshot content does not match its manifest');
  return { verified: true, bundleId: manifest.bundleId, contentHash: manifest.contentHash, fileCount: actual.files.length,
    purpose: 'local-preview', releaseReadiness: 'not-release-ready', privacyReviewed: false };
}
function makeReadonly(root, directories, files) {
  for (const file of [...files.map(item => item.path), MANIFEST]) fs.chmodSync(path.join(root, file), 0o444);
  for (const dir of [...directories].sort((a, b) => b.length - a.length)) fs.chmodSync(path.join(root, dir), 0o555);
  fs.chmodSync(root, 0o555);
}
function cleanup(root) {
  if (!root) return;
  function unlock(dir) {
    fs.chmodSync(dir, 0o700);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory()) unlock(path.join(dir, entry.name));
  }
  try { unlock(root); fs.rmSync(root, { recursive: true, force: true }); } catch { /* Preserve the original failure; no successful target is reported. */ }
}
function exists(file) {
  try { fs.lstatSync(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
function stagePreview({ sourceDir, targetDir } = {}) {
  if (typeof sourceDir !== 'string' || !sourceDir || typeof targetDir !== 'string' || !targetDir) fail('Explicit source and new target directories are required');
  const source = noLinkedAncestors(sourceDir), target = path.resolve(targetDir), parent = noLinkedAncestors(path.dirname(target));
  if (!fs.statSync(parent).isDirectory()) fail('Target parent must already exist');
  if (target === source || !path.relative(source, target).startsWith('..' + path.sep) && path.relative(source, target) !== '..') fail('Target must be outside the source directory');
  if (exists(target)) fail('Existing targets cannot be overwritten');
  let temporary, lock;
  const lockPath = path.join(parent, '.' + path.basename(target) + '.preview-lock');
  try {
    lock = fs.openSync(lockPath, 'wx', 0o600);
    if (exists(target)) fail('Existing targets cannot be overwritten');
    const before = inventory(source);
    temporary = fs.mkdtempSync(path.join(parent, '.local-preview-stage-'));
    fs.chmodSync(temporary, 0o700);
    for (const dir of before.directories) fs.mkdirSync(path.join(temporary, dir), { recursive: true, mode: 0o700 });
    for (const file of before.files) {
      const read = readFile(path.join(source, file.path), file.path);
      if (read.bytes.length !== file.size || sha256(read.bytes) !== file.sha256) fail('Source changed while copying; retry staging');
      fs.writeFileSync(path.join(temporary, file.path), read.bytes, { flag: 'wx', mode: 0o600 });
    }
    const after = inventory(source);
    if (!same(before, after)) fail('Source changed while copying; retry staging');
    const manifest = { schemaVersion: 1, purpose: 'local-preview', releaseReadiness: 'not-release-ready', privacyReviewed: false,
      bundleId: randomBytes(16).toString('hex'), entry: 'server.js', nodeVersion: process.version,
      files: before.files, directories: before.directories, contentHash: contentHash(before.files, before.directories) };
    fs.writeFileSync(path.join(temporary, MANIFEST), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    const result = verifyPreview({ bundleDir: temporary });
    makeReadonly(temporary, before.directories, before.files);
    // Refuse targets observed before rename; the lock serializes this tool's
    // writers. Node rename is not native NO_REPLACE against unrelated writers.
    try { fs.lstatSync(target); fail('Existing targets cannot be overwritten'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    fs.renameSync(temporary, target); temporary = null;
    return result;
  } finally {
    cleanup(temporary);
    if (lock !== undefined) { fs.closeSync(lock); fs.unlinkSync(lockPath); }
  }
}
module.exports = { stagePreview, verifyPreview, ROOT_FILES, SOURCE_DIRS, PUBLIC_TREE_FILES, MANIFEST, allowedFile };
