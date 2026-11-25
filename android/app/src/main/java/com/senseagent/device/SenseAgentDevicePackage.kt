// android/app/src/main/java/com/senseagent/device/SenseAgentDevicePackage.kt
// Tells React Native that our module exists (registered in MainApplication.kt).
// Same pattern as React Native 0.87's official guide (BaseReactPackage + ReactModuleInfo).
package com.senseagent.device

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class SenseAgentDevicePackage : BaseReactPackage() {

  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
      if (name == SenseAgentDeviceModule.NAME) {
        SenseAgentDeviceModule(reactContext)
      } else {
        null
      }

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(
        SenseAgentDeviceModule.NAME to
            ReactModuleInfo(
                name = SenseAgentDeviceModule.NAME,
                className = SenseAgentDeviceModule.NAME,
                canOverrideExistingModule = false,
                needsEagerInit = false,
                isCxxModule = false,
                isTurboModule = true,
            ))
  }
}
