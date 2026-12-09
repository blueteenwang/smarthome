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
// Documentation-only images are reviewed independently of runtime model assets.
// Keeping this map separate prevents documentation files from becoming runtime routes.
const PUBLIC_DOC_ASSET_HASHES=Object.freeze({
  'docs/images/home-dining-automation-demo.png': 'f74151ce7cb2174669f296f9acb72b9fc59fe405f01e99f86ae2aa2b4905eaee',
  'docs/images/wechat-appreciation.png': '6e931ee4fb3e8f5d94bcd1282eb3abf324dab9416108e08b1870f23b0191e218',
  'docs/images/3d-home-concept.png': '8075fe3762af4a56cba8eca0bda95a5df2aed190299edb3c1e46621ac5224d7c',
  'docs/images/3d-home-interface-demo.png': '589335c11fb6782d762834ef307d12ead88ce4d84dc86054e5a462c6355a981e',
});
function isReviewedPublicAsset(name,bytes){
 const expected=Object.hasOwn(PUBLIC_ASSET_HASHES,name)?PUBLIC_ASSET_HASHES[name]:Object.hasOwn(PUBLIC_DOC_ASSET_HASHES,name)?PUBLIC_DOC_ASSET_HASHES[name]:null;
 return Boolean(expected) && Buffer.isBuffer(bytes) && createHash('sha256').update(bytes).digest('hex')===expected;
}
module.exports={PUBLIC_ASSET_HASHES,PUBLIC_DOC_ASSET_HASHES,isReviewedPublicAsset};
