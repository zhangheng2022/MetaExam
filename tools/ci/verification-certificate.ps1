param()
$ErrorActionPreference='Stop'
# Only public certificate material is used; no certificate-store or root-trust mutation.
$source=Join-Path (Get-Location) 'artifacts/release/MetaExam-CodeSigning.cer'
$certificate=New-Object Security.Cryptography.X509Certificates.X509Certificate2 $source
$pin=(Get-Content installer/signing/signing-certificate.json -Raw -Encoding utf8 | ConvertFrom-Json).thumbprint
if ($certificate.Thumbprint -cne $pin -or $certificate.HasPrivateKey) { throw 'VERIFICATION_CERTIFICATE_INVALID' }
$directory=Join-Path (Get-Location) '.local/verification-certificate'
New-Item -ItemType Directory -Path $directory | Out-Null
Copy-Item -LiteralPath $source -Destination (Join-Path $directory 'MetaExam-CodeSigning.cer')
@{thumbprint=$pin;notAfter=$certificate.NotAfter.ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content (Join-Path $directory 'certificate.json') -Encoding utf8
"METAEXAM_SIGNING_HOME=$directory" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
