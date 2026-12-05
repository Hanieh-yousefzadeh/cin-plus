import { createECDH, createPrivateKey } from 'node:crypto';

// Public certificates for the local TLS fixture. The deliberately public leaf scalar is 2.
export function tlsFixtureKey() {
  const scalar = Buffer.alloc(32);
  scalar[31] = 2;
  const curve = createECDH('prime256v1');
  curve.setPrivateKey(scalar);
  const point = curve.getPublicKey();
  return createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC', crv: 'P-256', d: scalar.toString('base64url'),
      x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'),
    },
  });
}

export const root = `-----BEGIN CERTIFICATE-----
MIIBRzCB7qADAgECAgFuMAoGCCqGSM49BAMCMCIxIDAeBgNVBAMMF0NJTiBQbHVz
IFRMUyBmaXh0dXJlIENBMCAXDTIwMDEwMTAwMDAwMFoYDzIwOTAwMTAxMDAwMDAw
WjAiMSAwHgYDVQQDDBdDSU4gUGx1cyBUTFMgZml4dHVyZSBDQTBZMBMGByqGSM49
AgEGCCqGSM49AwEHA0IABGsX0fLhLEJH+Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW
T+NC4v4af5uO5+tKfA+eFivOM1drMV7Oy7ZAaDe/UfWjEzARMA8GA1UdEwEB/wQF
MAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIgKjpnzr5UkJnLNheqHy6X//2R8V0mWJEH
JZLCheVQi3QCIQCWgpCT8f6L5yUsWyNgyd96SaJohzIaHf/6Xce90bQL3g==
-----END CERTIFICATE-----
`;

export const leaf = `-----BEGIN CERTIFICATE-----
MIIBWTCCAQCgAwIBAgIBbzAKBggqhkjOPQQDAjAiMSAwHgYDVQQDDBdDSU4gUGx1
cyBUTFMgZml4dHVyZSBDQTAgFw0yMDAxMDEwMDAwMDBaGA8yMDkwMDEwMTAwMDAw
MFowJjEkMCIGA1UEAwwbTG9vcGJhY2sgUG9zdGdyZVNRTCBmaXh0dXJlMFkwEwYH
KoZIzj0CAQYIKoZIzj0DAQcDQgAEfPJ7GI0DT36KUjgDBLUaw8CJaeJ38hs1pgtI
/EdmmXgHd1UQ247QQCk9msafdDDbun2t5jzpgimeBLedInhz0aMhMB8wDAYDVR0T
AQH/BAIwADAPBgNVHREECDAGhwR/AAABMAoGCCqGSM49BAMCA0cAMEQCIAGmwpIQ
+eobJNrOIArLUkVf7N7lCZdZDfCv72IwTf0BAiBWgODulmyLu1kq1NOKKTPwmTgU
9WQAc9x84IfksuNwdA==
-----END CERTIFICATE-----
`;

export const wrongHostLeaf = `-----BEGIN CERTIFICATE-----
MIIBajCCARCgAwIBAgIBcDAKBggqhkjOPQQDAjAiMSAwHgYDVQQDDBdDSU4gUGx1
cyBUTFMgZml4dHVyZSBDQTAgFw0yMDAxMDEwMDAwMDBaGA8yMDkwMDEwMTAwMDAw
MFowKDEmMCQGA1UEAwwdV3JvbmctaG9zdCBQb3N0Z3JlU1FMIGZpeHR1cmUwWTAT
BgcqhkjOPQIBBggqhkjOPQMBBwNCAAR88nsYjQNPfopSOAMEtRrDwIlp4nfyGzWm
C0j8R2aZeAd3VRDbjtBAKT2axp90MNu6fa3mPOmCKZ4Et50ieHPRoy8wLTAMBgNV
HRMBAf8EAjAAMB0GA1UdEQQWMBSCEndyb25nLWhvc3QuaW52YWxpZDAKBggqhkjO
PQQDAgNIADBFAiEAqT7DJ33xNy37L+0nwoBg9cUSNMWzrkqsNCk+GEI/4kYCIGkD
hbhmDgFombfbeStQX/5ZzZ2l4cWcabqsJOufvXCT
-----END CERTIFICATE-----
`;
