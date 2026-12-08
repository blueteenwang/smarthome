const {decodeReviewPng,encodeReviewPng}=require('./plan-review-png');
/** Re-encode pixel data before every model path, including free-geometry fallback.
 * No PNG ancillary metadata or trailing application data may leave this boundary. */
function sanitizePlanModelImage(bytes){
 const image=decodeReviewPng(bytes);
 if(!image)throw Object.assign(Error('户型图片格式或尺寸不受支持，请重新导入图纸后重试'),{status:400});
 // White-background compositing removes invisible RGB carried by transparent
 // pixels; providers receive exactly the visible floorplan, never hidden data.
 for(let offset=0;offset<image.rgba.length;offset+=4){
  const alpha=image.rgba[offset+3]/255;
  for(let channel=0;channel<3;channel++)image.rgba[offset+channel]=Math.round(image.rgba[offset+channel]*alpha+255*(1-alpha));
  image.rgba[offset+3]=255;
 }
 const clean=encodeReviewPng(image);
 if(clean.length>8*1024*1024)throw Object.assign(Error('户型图片过大，请重新导入图纸后重试'),{status:400});
 return {bytes:clean,width:image.width,height:image.height};
}
module.exports={sanitizePlanModelImage};
