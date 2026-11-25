# tools/step10_setup.ps1 - Step 10 native setup. Run ONCE from the SenseAgent folder:
#   powershell -ExecutionPolicy Bypass -File tools\step10_setup.ps1
# It makes 3 small edits and prints a check for each:
#   1. package.json      - Codegen settings, so React Native builds our module's Java "contract"
#   2. AndroidManifest   - permission to ask the Clock app for an alarm (SET_ALARM)
#   3. MainApplication   - registers our module (SenseAgentDevicePackage)
# Running it twice is safe: it skips what is already there.

$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
if (-not (Test-Path (Join-Path $root 'package.json'))) { throw 'Run this from the SenseAgent folder (D:\dev\SenseAgent).' }

# ---------- 1. package.json ----------
Write-Host '1/3 package.json: Codegen settings'
npm pkg set codegenConfig.name=SenseAgentSpecs codegenConfig.type=modules codegenConfig.jsSrcsDir=specs codegenConfig.android.javaPackageName=com.senseagent.specs
if ($LASTEXITCODE -ne 0) { throw 'npm pkg set failed' }

# ---------- 2. AndroidManifest.xml ----------
Write-Host '2/3 AndroidManifest.xml: SET_ALARM permission'
$manifest = Join-Path $root 'android\app\src\main\AndroidManifest.xml'
$x = [System.IO.File]::ReadAllText($manifest)
$alarm = '<uses-permission android:name="com.android.alarm.permission.SET_ALARM" />'
if ($x -notmatch 'com\.android\.alarm\.permission\.SET_ALARM') {
  $afterContacts = [regex]::new('(<uses-permission[^>]*READ_CONTACTS[^>]*/>)')
  if ($afterContacts.IsMatch($x)) {
    $x = $afterContacts.Replace($x, '$1' + "`r`n    " + $alarm, 1)
  } else {
    $x = [regex]::new('(<manifest[^>]*>)').Replace($x, '$1' + "`r`n    " + $alarm, 1)
  }
  [System.IO.File]::WriteAllText($manifest, $x)
}

# ---------- 3. MainApplication.kt ----------
Write-Host '3/3 MainApplication.kt: register SenseAgentDevicePackage'
$app = Get-ChildItem -Path (Join-Path $root 'android\app\src\main\java') -Recurse -Filter 'MainApplication.kt' | Select-Object -First 1
if (-not $app) { throw 'MainApplication.kt not found. Send Claude the output of: Get-ChildItem android\app\src\main\java -Recurse' }
$k = [System.IO.File]::ReadAllText($app.FullName)
if ($k -notmatch 'SenseAgentDevicePackage') {
  $anchor = 'PackageList(this).packages.apply {'
  if (-not $k.Contains($anchor)) { throw ('Could not find "' + $anchor + '" in ' + $app.FullName + '. Send that file to Claude.') }
  $k = $k.Replace($anchor, $anchor + "`n          add(com.senseagent.device.SenseAgentDevicePackage())")
  [System.IO.File]::WriteAllText($app.FullName, $k)
}

# ---------- Checks ----------
Write-Host ''
Write-Host 'CHECK (each line below must show something):'
Select-String -Path (Join-Path $root 'package.json') -Pattern 'javaPackageName'
Select-String -Path $manifest -Pattern 'SET_ALARM'
Select-String -Path $app.FullName -Pattern 'SenseAgentDevicePackage'
Write-Host 'Step 10 setup done.'
