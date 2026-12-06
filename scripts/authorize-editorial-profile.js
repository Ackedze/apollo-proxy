'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const authority=require('../src/skills/editorial/authorization');
// The caller holds the separate release-authority key; no package can nominate a key.
function authorize({descriptor,root,issuer,privateKey}){
  const value=structuredClone({...descriptor,schemaVersion:authority.SCHEMA,authorization:{issuer,signature:''}});
  authority.shape(value,value.id);
  for(const pin of value.files){
    const file=path.join(path.resolve(root),pin.path),stat=fs.lstatSync(file),bytes=fs.readFileSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(file)!==file||bytes.length!==pin.bytes||crypto.createHash('sha256').update(bytes).digest('hex')!==pin.sha256)throw Error('EDITORIAL_SOURCE_INVALID');
  }
  const key=crypto.createPrivateKey(privateKey);
  if(key.asymmetricKeyType!=='ed25519')throw Error('EDITORIAL_AUTHORIZATION_INVALID');
  value.authorization.signature=crypto.sign(null,authority.message(value),key).toString('base64');
  authority.verify(value,value.id);
  return value;
}
module.exports={authorize};
