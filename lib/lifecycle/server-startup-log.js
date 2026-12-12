// Called explicitly after listen; importing this module performs no work.
function logServerStartup({PORT,SECURITY,config,primaryCameraUrl}) {
  console.log(`\n${"=".repeat(50)}`);
  console.log(`  Smart Home AI Control Panel`);
  console.log(`${"=".repeat(50)}`);
  console.log(`  Server:    http://${SECURITY.host}:${PORT}`);
  console.log(
    `  Access:    ${SECURITY.localOnly ? "local only" : "token protected"}`,
  );
  console.log(`  HA:        ${config.homeAssistant.url}`);
  console.log(`  Camera:    ${primaryCameraUrl().replace(/:[^@]+@/, ":***@")}`);
  console.log(`  AI Model:  ${config.ai.model}`);
  if (config.voiceControl?.enabled === true) {
    console.log(
      `  Voice:     ENABLED, wake words: ${(config.voiceControl.wakeWords || []).join(", ")}`,
    );
  } else {
    console.log(`  Voice:     disabled (POST /api/voice/start to enable)`);
  }
  console.log(`${"=".repeat(50)}\n`);
}
module.exports={logServerStartup};
