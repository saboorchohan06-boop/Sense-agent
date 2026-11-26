# tools/step10f_setup.ps1 - Step 10f: let SenseAgent open other apps by name on Android 11+.
# Run ONCE from the SenseAgent folder:
#   powershell -ExecutionPolicy Bypass -File tools\step10f_setup.ps1
# It adds a <queries> list to AndroidManifest.xml with the apps SenseAgent can open
# (Android's package visibility rule: an app must name the other apps it launches by package).
# Only these named apps are added - NOT the restricted QUERY_ALL_PACKAGES permission.
# Running it twice is safe: it skips what is already there.

$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$manifest = Join-Path $root 'android\app\src\main\AndroidManifest.xml'
if (-not (Test-Path $manifest)) { throw 'Run this from the SenseAgent folder (D:\dev\SenseAgent).' }

$packages = @(
  'com.whatsapp', 'com.whatsapp.w4b',
  'com.google.android.youtube', 'com.google.android.apps.maps', 'com.android.chrome',
  'com.google.android.gm', 'com.facebook.katana', 'com.facebook.lite', 'com.facebook.orca',
  'com.instagram.android', 'com.android.vending'
)

$x = [System.IO.File]::ReadAllText($manifest)
if ($x -match 'android:name="com\.whatsapp"') {
  Write-Host 'Already done: the <queries> list is in the manifest.'
} else {
  $lines = ($packages | ForEach-Object { '        <package android:name="' + $_ + '" />' }) -join "`r`n"
  if ($x -match '<queries>') {
    # a <queries> block exists already: add our apps inside it
    $x = [regex]::new('<queries>').Replace($x, "<queries>`r`n" + $lines, 1)
  } else {
    $block = "`r`n    <!-- Step 10f: apps SenseAgent can open by name (Android 11+ package visibility) -->`r`n    <queries>`r`n" + $lines + "`r`n    </queries>"
    $x = [regex]::new('(<manifest[^>]*>)').Replace($x, '$1' + $block, 1)
  }
  [System.IO.File]::WriteAllText($manifest, $x)
  Write-Host 'Added the <queries> list to AndroidManifest.xml'
}

Write-Host ''
Write-Host 'CHECK (must show 2 lines: com.whatsapp and com.whatsapp.w4b):'
Select-String -Path $manifest -Pattern 'com\.whatsapp'
Write-Host 'Step 10f setup done.'
