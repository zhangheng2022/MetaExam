// The internal key remains retired even if its identifier is changed.
export function isRetiredLicenseKey(kid: string, fingerprint: string) {
  return (
    /^(?:internal-test|test(?:-|$))/i.test(kid) ||
    fingerprint.toLowerCase() === '463736646e1f97a3118da3568180d10991d3bc63b019bfaa929262426b75786f'
  );
}
