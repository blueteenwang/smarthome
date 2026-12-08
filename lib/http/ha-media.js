const {createHaMediaAdapter}=require('../adapters/ha-media');
const {createHaMediaService}=require('../services/ha-media');
const {createHaMediaRoutes}=require('../routes/ha-media');
const {createAdminRecheck}=require('../admin-recheck');
const {resolveSecurity}=require('../security-boundary');
// HTTP composition only; reuse the existing configuration/account instances.
function createHouseholdMediaRoute({config,accounts,haRequest}){
  const authorize=createAdminRecheck({accounts,security:resolveSecurity(config)});
  const adapter=createHaMediaAdapter({getConnection:()=>config.homeAssistant,haRequest});
  const media=createHaMediaService({adapter});
  async function body(req,max){
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>max)throw Object.assign(Error('ha_media_invalid_input'),{status:413,code:'ha_media_invalid_input'});chunks.push(chunk);}
    return Buffer.concat(chunks);
  }
  return createHaMediaRoutes({media,body,authorize});
}
module.exports={createHouseholdMediaRoute};
