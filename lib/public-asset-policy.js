// Reviewed public assets only. No user uploads or household data belong here.
const {createHash}=require('node:crypto');
const PUBLIC_ASSET_HASHES=Object.freeze({
  "vendor/models/reference-sofa.glb": "5349e042ad41e695e89f1110230c4ee0c75b2bc62ef830c7016be6ecf665bfb6",
  "vendor/owlnest/models/loungeDesignSofa.glb": "b4f4e6850118e409da301df678228c703b6ac02e94fbb9dbde61543af817fa53",
  "vendor/owlnest/models/loungeDesignChair.glb": "f0766a7d5698974b711adac18a2108f0e74e3a036fa4e4e0ccf91195b0ee5abf",
  "vendor/owlnest/models/tableCoffee.glb": "e38bea760fbd514efbb75528d09b4752c91af44677bbb97e6d4386c263525179",
  "vendor/owlnest/models/table.glb": "ff1a94498d023957f4bc3ff6f55a7a82977d336dbf01a573b3364f03afe5ff61",
  "vendor/owlnest/models/bedDouble.glb": "c49b33e7d797d2ba1111895587dba7ff63b17a712eb9b4ceeb40a598f73e476c",
  "vendor/owlnest/models/televisionModern.glb": "d89519ad0a5f28b5b0dccb0d83209dccf610cda959578238dd21bbf9e219cfc6",
  "vendor/owlnest/models/kitchenFridge.glb": "8af4f4bbb1b5525ad8226e97926a5af60fa8fb20a3cb74dbda5328a9d320dbab",
  "vendor/owlnest/models/cabinetTelevision.glb": "811719593d676ff76f7b5904d52c845ce0396af2bc9a6a2636c4818ead320b99"
});
function isReviewedPublicAsset(name,bytes){
 return Object.hasOwn(PUBLIC_ASSET_HASHES,name) && Buffer.isBuffer(bytes) && createHash('sha256').update(bytes).digest('hex')===PUBLIC_ASSET_HASHES[name];
}
module.exports={PUBLIC_ASSET_HASHES,isReviewedPublicAsset};
