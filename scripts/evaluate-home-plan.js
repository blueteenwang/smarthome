#!/usr/bin/env node
// All inputs/outputs are explicit local files. Do not commit household references or reports.
const crypto = require("node:crypto");
const fs = require("node:fs"),
  path = require("node:path"),
  {
    evaluateHomePlan,
    normalizeLayoutRooms,
  } = require("../lib/home-plan-evaluation");
function generate(reference, raw, proposal, image) {
  const baseline = evaluateHomePlan(reference, raw.rooms),
    accepted = evaluateHomePlan(
      reference,
      normalizeLayoutRooms(proposal.rooms, proposal.plan),
    );
  let calibration = null;
  if (reference.calibration) {
    const c = reference.calibration,
      span = c.horizontalSpanPixels?.[1] - c.horizontalSpanPixels?.[0];
    if (span > 0 && c.referenceImageWidth > 0 && c.horizontalSpanMeters > 0) {
      const suggestedWidth =
        c.horizontalSpanMeters / (span / c.referenceImageWidth);
      calibration = {
        currentImageWidth: proposal.plan.width,
        suggestedImageWidth: suggestedWidth,
        withinTolerance:
          Math.abs(proposal.plan.width / suggestedWidth - 1) <= 0.05,
        note: "由人工近似尺寸线取点估计，需重新校准，不能当作精确测绘值",
      };
      if (!calibration.withinTolerance) accepted.passed = false;
    }
  }
  const result = {
    version: 1,
    calibration,
    referenceMethod: reference.method || "人工参考",
    groupingNotes: reference.groupingNotes || [],
    raw: baseline,
    accepted,
    proposalGeneratedAt: proposal.generatedAt,
    imageId: proposal.imageId,
  };
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const pct = (v) => (v * 100).toFixed(1) + "%";
  const refRegions = reference.regions,
    modelRegions = raw.rooms;
  const outlines = (items, color) =>
    items
      .map(
        (r) =>
          `<polygon points="${r.polygon.map((p) => p.join(",")).join(" ")}" fill="${color}" fill-opacity=".08" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"><title>${esc(r.name)}</title></polygon>`,
      )
      .join("");
  const png = Buffer.isBuffer(image) ? image : fs.readFileSync(image),
    width = png.readUInt32BE(16),
    height = png.readUInt32BE(20);
  if (
    reference.imageSha256 &&
    crypto.createHash("sha256").update(png).digest("hex") !==
      reference.imageSha256
  )
    throw Error("参考标注与图片不匹配");
  const geometryCard = (title, report) => {
    const metric = report.geometryMetrics;
    if (!report.referenceCount) return `<div class="card"><h2>${esc(title)}</h2><strong>尚无有效人工参考</strong></div>`;
    return `<div class="card"><h2>${esc(title)}</h2><strong>边界匹配 ${metric.tp}/${report.referenceCount}</strong><p>误框 ${metric.fp} · 漏框 ${metric.fn}</p><p class="muted">名称对应 ${report.matchedNames}/${report.referenceCount}，不等于边界正确。</p></div>`;
  };
  const geometryPair = (report, index) => report.geometryMetrics.pairs.find(pair => pair.referenceIndex === index);
  const geometryCell = (report, index) => {
    const pair = geometryPair(report, index);
    return pair ? pct(pair.iou) : '未达到匹配门槛';
  };
  const geometryRows = reference.regions.map((region, index) => `<tr><td>${esc(region.name)}</td><td>${esc(region.printedArea ?? '')}</td><td>${geometryCell(baseline,index)}</td><td>${geometryCell(accepted,index)}</td><td>${geometryPair(accepted,index) ? '达到暂定边界门槛' : '边界需核对'}</td></tr>`).join('');
  const uncertainty = accepted.geometryMetrics.uncertainReferenceIds.length;
  const suppliedAreas = refRegions.filter(region => typeof region.printedArea === 'number' && Number.isFinite(region.printedArea) && region.printedArea > 0).length;
  const totalProvided = typeof reference.printedTotalArea === 'number' && Number.isFinite(reference.printedTotalArea) && reference.printedTotalArea > 0;
  const areaNote = suppliedAreas === refRegions.length && suppliedAreas
    ? `标注面积相加 ${baseline.printedAreaSum}㎡；${totalProvided ? `与图示总面积 ${reference.printedTotalArea}㎡${baseline.areaConsistent ? '一致' : '需核对'}` : '图示总面积未提供，不核算总面积'}`
    : suppliedAreas ? `仅 ${suppliedAreas} 个区域提供有效标注面积，不核算总面积` : '未提供有效标注面积，不核算总面积';
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>户型识别对照报告</title><style>body{max-width:1160px;margin:32px auto;padding:0 20px;font:15px/1.7 system-ui;background:#101b22;color:#e4edf4}h1{font-size:26px}h2{font-size:19px}.metrics,.compare{display:grid;grid-template-columns:1fr 1fr;gap:20px}.card{border:1px solid #32434e;padding:20px;border-radius:12px;background:#15252e}strong{font-size:24px}.warning{border-left:3px solid #e0b575;padding:12px;background:#3b3020;color:#ffe1b6}.muted{color:#a7bac8;font-size:13px}.table{overflow:auto}table{border-collapse:collapse;width:100%;white-space:nowrap}td,th{padding:10px;text-align:left;border-bottom:1px solid #32434e}th{color:#a7bac8;font-weight:500}svg{width:100%;height:auto;background:white}li{margin:8px 0}@media(max-width:700px){.metrics,.compare{grid-template-columns:1fr}body{margin:16px auto}}@media print{body{background:white;color:black}.card{background:white;border-color:#aaa}.muted{color:#555}}</style><h1>户型识别对照报告</h1><p class="warning">结论：${accepted.passed ? "通过本图暂定门槛，仍需用户确认" : "未达到完整验收门槛，不能作为已验证空间"}。名称识别正确，不代表墙体与房间边界正确。</p><p class="muted">参考：${esc(result.referenceMethod)}。边界是人工近似描绘，不是测绘真值；本次不是盲测，也不能代表其他图纸。</p><div class="metrics">${geometryCard("模型原始输出",baseline)}${geometryCard("几何校验后方案",accepted)}</div>${uncertainty ? `<p class="warning">${uncertainty} 个参考有歧义，仍计入统计；请核对人工参考的边界。</p>` : ""}<h2>独立核对依据</h2><p>图中标注区域 ${reference.regions.length} 个，${esc(areaNote)}。这只核对清单，不验证轮廓。</p><ul>${result.groupingNotes.map((n) => "<li>" + esc(n) + "</li>").join("")}</ul><div class="compare"><div class="card"><h2>人工近似参考 · 绿色</h2><svg viewBox="0 0 1000 1000" style="aspect-ratio:${width}/${height}" preserveAspectRatio="none" role="img" aria-label="人工参考边界叠加"><image href="data:image/png;base64,${png.toString("base64")}" width="1000" height="1000" preserveAspectRatio="none"/>${outlines(refRegions, "#00a572")}</svg></div><div class="card"><h2>模型原始边界 · 橙色</h2><svg viewBox="0 0 1000 1000" style="aspect-ratio:${width}/${height}" preserveAspectRatio="none" role="img" aria-label="模型边界叠加"><image href="data:image/png;base64,${png.toString("base64")}" width="1000" height="1000" preserveAspectRatio="none"/>${outlines(modelRegions, "#ed7419")}</svg></div></div><h2>跨区覆盖提示</h2><ul>${baseline.merged.map((m) => "<li>模型候选“" + esc(m.name) + "”覆盖：" + esc(m.regions.join("、")) + "；需要核对独立房间与开放功能区边界。</li>").join("") || "<li>未发现显著跨区覆盖。</li>"}</ul><h2>逐区对照</h2><div class="table"><table><thead><tr><th>区域</th><th>标注面积㎡</th><th>模型原始边界 IoU</th><th>校验后边界 IoU</th><th>校验后状态</th></tr></thead><tbody>${geometryRows}</tbody></table></div>${calibration ? `<h2>比例校准核对</h2><p class="warning">图纸尺寸线不是整张海报宽度。根据人工近似取点，整图宽度应约为 ${calibration.suggestedImageWidth.toFixed(2)} 米；当前设置 ${calibration.currentImageWidth.toFixed(2)} 米。${calibration.withinTolerance ? "比例在暂定容差内，仍需核对。" : "比例需要重新校准，否则 3D 面积与距离也会偏差。"}</p>` : ""}<h2>验收口径</h2><p>旧综合门槛（名称对应后）：名称完整、无多余/重复空间，平均 IoU ≥ ${pct(accepted.thresholds.meanIoU)}、每区 IoU ≥ ${pct(accepted.thresholds.minimumIoU)}，且没有显著错误拆分或合并。IoU 为参考与预测轮廓的交集面积除以并集面积，使用固定栅格近似。模型自评可信度不作为准确率。</p><p class="muted">本报告含户型图片与边界，仅存本机私有目录；不要提交 Git 或公开分享。未修改现有布局或执行设备操作。</p></html>`;
  return { result, html };
}
// Replace the directory entry rather than following or retaining permissions
// from an older report. Private bytes are never written into a public old file.
function writePrivateReport(file, data) {
  const next = path.join(path.dirname(file), '.' + path.basename(file) + '.' + crypto.randomBytes(12).toString('hex') + '.tmp');
  let fd, created = false;
  try {
    fd = fs.openSync(next, 'wx', 0o600); created = true;
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(next, file);
  } finally {
    try { if (fd !== undefined) fs.closeSync(fd); }
    finally { if (created) try { fs.unlinkSync(next); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
  }
}
function main(args) {
  if (args.length !== 5)
    throw Error(
      "用法：node scripts/evaluate-home-plan.js REFERENCE_JSON MODEL_JSON PROPOSAL_JSON IMAGE_PNG OUTPUT_DIRECTORY",
    );
  const [reference, raw, proposal, image, out] = args.map((v) =>
    path.resolve(v),
  );
  const a = JSON.parse(fs.readFileSync(reference)),
    b = JSON.parse(fs.readFileSync(raw)),
    p = JSON.parse(fs.readFileSync(proposal));
  const { result, html } = generate(a, b.source || b, p, image);
  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  writePrivateReport(path.join(out, "evaluation.json"), JSON.stringify(result, null, 2));
  writePrivateReport(path.join(out, "evaluation-report.html"), html);
  console.log(
    JSON.stringify({
      passed: result.accepted.passed,
      labels: result.accepted.matchedNames,
      referenceLabels: result.accepted.referenceCount,
      meanIoU: result.accepted.meanIoU,
      geometryMetrics: {
        tp: result.accepted.geometryMetrics.tp,
        fp: result.accepted.geometryMetrics.fp,
        fn: result.accepted.geometryMetrics.fn,
        precision: result.accepted.geometryMetrics.precision,
        recall: result.accepted.geometryMetrics.recall,
        f1: result.accepted.geometryMetrics.f1,
      },
    }),
  );
}
if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch {
    console.error("评测失败，请检查输入文件和轮廓格式；未输出私有内容");
    process.exitCode = 1;
  }
}
module.exports = { generate };
