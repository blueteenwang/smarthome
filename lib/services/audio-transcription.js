const fs = require("node:fs");
const https = require("node:https");

function createAudioTranscription({
  AUDIO_PATH,
  AutomationEngine,
  TokenUsage,
  config,
}) {
  let audioTranscripts = [];
  const pending=new Set();let generation=0;

  const MAX_TRANSCRIPTS = 50;

  function transcribeAudio() {
    return new Promise((resolve, reject) => {
      const epoch=generation;
      const allowed = () => config.audio?.enabled === true && config.perception?.enabled!==false && epoch===generation;
      const revoked = () => Object.assign(new Error("Audio analysis is disabled"), { code: "AUDIO_ANALYSIS_DISABLED" });
      if (!allowed()) return reject(revoked());
      if (!fs.existsSync(AUDIO_PATH)) {
        return reject(new Error("No audio file"));
      }

      const audioBase64 = fs.readFileSync(AUDIO_PATH).toString("base64");
      const basePrompt =
        config.audio?.transcribePrompt ||
        '请转写这段音频内容。如果有人说话，逐字转写；如果只有环境音，简述听到的声音（如电视声、水声、脚步声等）。用JSON格式回复：{"has_speech": true/false, "text": "转写或环境描述", "emotion": "neutral/happy/angry/sad/excited"}';
      const audioPrompt = basePrompt + AutomationEngine.promptFragment("audio");

      const payload = JSON.stringify({
        model: "qwen-omni-turbo",
        input: {
          messages: [
            {
              role: "user",
              content: [
                { audio: `data:audio/wav;base64,${audioBase64}` },
                { text: audioPrompt },
              ],
            },
          ],
        },
      });

      const options = {
        hostname: "dashscope.aliyuncs.com",
        path: "/api/v1/services/aigc/multimodal-generation/generation",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.ai.apiKey}`,
          "Content-Length": Buffer.byteLength(payload),
        },
      };

      if (!allowed()) return reject(revoked());
      let usageRecorded=false;
      const req = https.request(options, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            const result = JSON.parse(data);
            if(!usageRecorded)TokenUsage.recordFromResponse(
              "qwen-omni-turbo",
              "audio_transcribe",
              result,
              { deployment: "remote", statusCode: res.statusCode },
            );
            usageRecorded=true;
            if (!allowed()) return reject(revoked());
            const content =
              result.output?.choices?.[0]?.message?.content?.[0]?.text || "";

            let parsed;
            try {
              const jsonMatch = content.match(/\{[\s\S]*\}/);
              if (jsonMatch) parsed = JSON.parse(jsonMatch[0]);
            } catch (e) {
              parsed = { has_speech: false, text: content, emotion: "neutral" };
            }

            const transcript = {
              timestamp: Date.now(),
              time: new Date().toLocaleTimeString("zh-CN"),
              has_speech: parsed?.has_speech || false,
              text: parsed?.text || content || "无明显声音",
              emotion: parsed?.emotion || "neutral",
            };

            audioTranscripts.push(transcript);
            if (audioTranscripts.length > MAX_TRANSCRIPTS) {
              audioTranscripts = audioTranscripts.slice(-MAX_TRANSCRIPTS);
            }

            const icon = transcript.has_speech ? "🗣️" : "🔊";
            console.log(`[Audio] ${icon} ${transcript.text.slice(0, 60)}`);
            // Fire audio-triggered automation rules
            AutomationEngine.updateMatches(
              "audio",
              parsed?.matched_rules || [],
              transcript.text,
            );
            resolve(transcript);
          } catch (e) {
            reject(e);
          }
        });
      });

      pending.add(req);req.once("close",()=>pending.delete(req));
      req.on("error",error=>{if(!usageRecorded){usageRecorded=true;TokenUsage.recordFromResponse("qwen-omni-turbo","audio_transcribe",null,{deployment:"remote",statusCode:error.code==="PERCEPTION_PAUSED"?499:502});}reject(error);});
      if (!allowed()) { req.destroy(); return reject(revoked()); }
      req.write(payload);
      req.end();
    });
  }
  return {
    transcribeAudio,
    cancelPending(){generation++;for(const req of pending)req.destroy(Object.assign(Error("自动感知已暂停"),{code:"PERCEPTION_PAUSED"}));pending.clear();},
    get transcripts() {
      return audioTranscripts;
    },
  };
}
module.exports = { createAudioTranscription };
