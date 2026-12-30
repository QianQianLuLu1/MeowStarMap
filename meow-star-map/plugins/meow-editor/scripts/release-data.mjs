import assert from 'node:assert/strict'

// The source package includes these verification scripts too. Build the PEM
// markers at runtime so the detector does not find its own source code.
const markers=['','RSA ','DSA ','EC ','OPENSSH ','ENCRYPTED '].map(type=>'-----BEGIN '+type+'PRIVATE KEY-----')
export function checkReleaseData(name,data){
  assert.doesNotMatch(name,/(?:^|\/)\.lab(?:\/|$)|\.(?:key|pem|pfx|p12|jwk|env)$/i)
  const bytes=Buffer.from(data.buffer,data.byteOffset,data.byteLength)
  for(const marker of markers)assert.ok(!bytes.includes(marker),name)
}
