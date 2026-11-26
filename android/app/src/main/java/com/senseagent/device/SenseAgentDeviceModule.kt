// android/app/src/main/java/com/senseagent/device/SenseAgentDeviceModule.kt
// SenseAgent's own small Android module (Step 10). It does the phone things JavaScript cannot:
//   1. speak     - Android's TextToSpeech (offline voice), tells JS when a sentence has ended
//   2. playTone  - the two short sounds: rising "mic on", falling "mic off" (made in code, no files)
//   3. haptic    - Android's CONFIRM / REJECT buzz (HapticFeedbackConstants, Android 11+)
//   4. setAlarm  - Clock app alarm (AlarmClock.ACTION_SET_ALARM, needs the SET_ALARM permission)
//   5. openApp   - opens an app by name ("whatsapp", "camera"...)
// The Java class NativeSenseAgentDeviceSpec is written by React Native's Codegen from
// specs/NativeSenseAgentDevice.ts. This file fills in its methods.
package com.senseagent.device

import android.content.ActivityNotFoundException
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.AlarmClock
import android.provider.ContactsContract
import android.provider.MediaStore
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import android.view.HapticFeedbackConstants
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.senseagent.specs.NativeSenseAgentDeviceSpec
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.PI
import kotlin.math.sin

class SenseAgentDeviceModule(reactContext: ReactApplicationContext) :
    NativeSenseAgentDeviceSpec(reactContext), TextToSpeech.OnInitListener {

  // ---------- 1. Voice ----------
  private var tts: TextToSpeech? = null
  @Volatile private var creating = false
  @Volatile private var ready = false
  @Volatile private var failed = false
  private val counter = AtomicInteger(0)
  private val waiting = ConcurrentHashMap<String, Promise>() // sentence id → the JS promise
  // A sentence asked for before the voice engine finished starting
  @Volatile private var pending: Triple<String, Double, Promise>? = null
  private val lock = Any() // speak() and onInit() run on different threads

  override fun getName() = NAME

  // Start the voice engine early (called on the Getting ready screen), so the first sentence is quick
  override fun prepare() {
    startEngine()
  }

  private fun startEngine() {
    if (tts != null || creating || failed) return
    creating = true
    UiThreadUtil.runOnUiThread {
      tts = TextToSpeech(reactApplicationContext, this)
    }
  }

  override fun onInit(status: Int) {
    creating = false
    val t = tts
    if (status != TextToSpeech.SUCCESS || t == null) {
      val lost = synchronized(lock) {
        failed = true
        pending.also { pending = null }
      }
      lost?.third?.reject("NO_TTS", "This phone has no working text-to-speech voice")
      return
    }
    // Keep the phone's own English voice. If the phone's voice is not English, use English
    // (India first: the closest accent for Pakistani users), then UK, then US.
    val current = t.voice?.locale ?: t.defaultVoice?.locale
    if (current?.language != "en") {
      for (tag in listOf("en-IN", "en-GB", "en-US")) {
        val r = t.setLanguage(Locale.forLanguageTag(tag))
        if (r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED) break
      }
    }
    t.setAudioAttributes(
        AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build())
    t.setOnUtteranceProgressListener(
        object : UtteranceProgressListener() {
          override fun onStart(utteranceId: String?) {}

          override fun onDone(utteranceId: String?) {
            waiting.remove(utteranceId ?: return)?.resolve(true)
          }

          @Deprecated("Deprecated in Java")
          override fun onError(utteranceId: String?) {
            waiting.remove(utteranceId ?: return)?.resolve(false)
          }

          override fun onError(utteranceId: String?, errorCode: Int) {
            waiting.remove(utteranceId ?: return)?.resolve(false)
          }

          override fun onStop(utteranceId: String?, interrupted: Boolean) {
            waiting.remove(utteranceId ?: return)?.resolve(false)
          }
        })
    val queued = synchronized(lock) {
      ready = true
      pending.also { pending = null }
    }
    queued?.let { (text, rate, promise) -> say(t, text, rate, promise) }
  }

  override fun speak(text: String, rate: Double, promise: Promise) {
    if (failed) {
      promise.reject("NO_TTS", "This phone has no working text-to-speech voice")
      return
    }
    val t = synchronized(lock) {
      val engine = tts
      if (!ready || engine == null) {
        pending?.third?.resolve(false) // an older sentence that never started: the newest one wins
        pending = Triple(text, rate, promise)
        null
      } else {
        engine
      }
    }
    if (t == null) {
      startEngine() // the sentence is spoken as soon as the engine is ready (onInit)
      return
    }
    say(t, text, rate, promise)
  }

  private fun say(t: TextToSpeech, text: String, rate: Double, promise: Promise) {
    finishWaiting() // the newest sentence replaces any sentence still being spoken
    val id = "senseagent-" + counter.incrementAndGet()
    waiting[id] = promise
    t.setSpeechRate(rate.toFloat())
    if (t.speak(text, TextToSpeech.QUEUE_FLUSH, Bundle(), id) != TextToSpeech.SUCCESS) {
      waiting.remove(id)?.reject("TTS_ERROR", "Text-to-speech could not start")
    }
  }

  // Barge-in: the user tapped a button, so stop talking at once
  override fun stopSpeaking() {
    val lost = synchronized(lock) { pending.also { pending = null } }
    lost?.third?.resolve(false)
    tts?.stop()
    finishWaiting()
  }

  private fun finishWaiting() {
    for (id in waiting.keys.toList()) waiting.remove(id)?.resolve(false)
  }

  // ---------- 2. Two short sounds ----------
  // A 160 ms tone that glides up (mic on: D5 → A5) or down (mic off). Made in code, so no sound files.
  override fun playTone(kind: String, promise: Promise) {
    try {
      val sampleRate = 22050
      val ms = 160
      val n = sampleRate * ms / 1000
      val from = if (kind == "micOff") 880.0 else 587.0
      val to = if (kind == "micOff") 587.0 else 880.0
      val pcm = ShortArray(n)
      var phase = 0.0
      for (i in 0 until n) {
        val freq = from + (to - from) * i / n
        phase += 2.0 * PI * freq / sampleRate
        // soft start (10 ms) and soft end (20 ms), so it doesn't click
        val fade = minOf(1.0, i / (sampleRate * 0.010), (n - i) / (sampleRate * 0.020))
        pcm[i] = (sin(phase) * 0.5 * fade * Short.MAX_VALUE).toInt().toShort()
      }
      val track =
          AudioTrack.Builder()
              .setAudioAttributes(
                  AudioAttributes.Builder()
                      .setUsage(AudioAttributes.USAGE_ASSISTANT)
                      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                      .build())
              .setAudioFormat(
                  AudioFormat.Builder()
                      .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                      .setSampleRate(sampleRate)
                      .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                      .build())
              .setTransferMode(AudioTrack.MODE_STATIC)
              .setBufferSizeInBytes(n * 2)
              .build()
      track.write(pcm, 0, n)
      track.play()
      // resolve after the sound has ended, so the mic never records our own beep
      Handler(Looper.getMainLooper())
          .postDelayed(
              {
                track.release()
                promise.resolve(true)
              },
              ms + 60L)
    } catch (e: Exception) {
      promise.resolve(false) // no sound is not a reason to stop the app
    }
  }

  // ---------- 3. Buzz ----------
  // Android's guidance: use the action constants (CONFIRM / REJECT), "less is more".
  // They follow the user's own "touch feedback" setting.
  override fun haptic(kind: String) {
    UiThreadUtil.runOnUiThread {
      val view = reactApplicationContext.currentActivity?.window?.decorView ?: return@runOnUiThread
      val effect =
          if (Build.VERSION.SDK_INT >= 30) {
            if (kind == "reject") HapticFeedbackConstants.REJECT else HapticFeedbackConstants.CONFIRM
          } else {
            if (kind == "reject") HapticFeedbackConstants.LONG_PRESS else HapticFeedbackConstants.VIRTUAL_KEY
          }
      view.performHapticFeedback(effect)
    }
  }

  // ---------- 4. Alarm (direct door) ----------
  override fun setAlarm(hour: Double, minute: Double, message: String, promise: Promise) {
    val intent =
        Intent(AlarmClock.ACTION_SET_ALARM).apply {
          putExtra(AlarmClock.EXTRA_HOUR, hour.toInt())
          putExtra(AlarmClock.EXTRA_MINUTES, minute.toInt())
          if (message.isNotBlank()) putExtra(AlarmClock.EXTRA_MESSAGE, message)
          putExtra(AlarmClock.EXTRA_SKIP_UI, true) // ask the Clock app to set it without its own screen
        }
    promise.resolve(start(intent))
  }

  // ---------- 5. Open an app (direct door) ----------
  override fun openApp(name: String, promise: Promise) {
    val key = name.lowercase(Locale.ROOT).replace(Regex("[^a-z]"), "")
    // Android's standard doors first (they work with any brand's app)
    val intent: Intent? =
        when (key) {
          "camera" -> Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)
          "settings" -> Intent(Settings.ACTION_SETTINGS)
          "phone", "dialer" -> Intent(Intent.ACTION_DIAL)
          "contacts" -> Intent(Intent.ACTION_VIEW, ContactsContract.Contacts.CONTENT_URI)
          "clock", "alarm", "alarms" -> Intent(AlarmClock.ACTION_SHOW_ALARMS)
          "messages", "message", "sms", "messaging" -> category(Intent.CATEGORY_APP_MESSAGING)
          "calendar" -> category(Intent.CATEGORY_APP_CALENDAR)
          "gallery", "photos" -> category(Intent.CATEGORY_APP_GALLERY)
          "calculator" -> category(Intent.CATEGORY_APP_CALCULATOR)
          "browser", "internet" -> category(Intent.CATEGORY_APP_BROWSER)
          "music" -> category(Intent.CATEGORY_APP_MUSIC)
          else -> null
        }
    if (intent != null) {
      val ok = start(intent)
      Log.i(TAG, "openApp key=$key standard door started=$ok")
      promise.resolve(ok)
      return
    }
    // Well-known apps by package name.
    // Step 10f (phone test 26 Nov, Android 13): "Open WhatsApp" did not open with only the
    // MAIN/LAUNCHER + setPackage intent. Android's standard way to launch an app is
    // getLaunchIntentForPackage(); on Android 11+ it needs the app in the manifest's <queries>
    // list (added by tools/step10f_setup.ps1). The old way stays as a second try.
    val packages = PACKAGES[key]
    if (packages == null) {
      Log.i(TAG, "openApp key=$key not in the app list")
      promise.resolve(false)
      return
    }
    val pm = reactApplicationContext.packageManager
    for (pkg in packages) {
      val launch =
          try {
            pm.getLaunchIntentForPackage(pkg)
          } catch (e: Exception) {
            null
          }
      Log.i(TAG, "openApp key=$key pkg=$pkg launchIntent=${launch != null}")
      if (launch != null && start(launch)) {
        promise.resolve(true)
        return
      }
      if (start(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg))) {
        promise.resolve(true)
        return
      }
    }
    promise.resolve(false)
  }

  private fun category(cat: String): Intent = Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, cat)

  // Start another app. false = no app on this phone can do it (Android's recommended way:
  // just try, and catch ActivityNotFoundException).
  private fun start(intent: Intent): Boolean {
    val activity = reactApplicationContext.currentActivity
    return try {
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        reactApplicationContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
      Log.i(TAG, "started $intent")
      true
    } catch (e: ActivityNotFoundException) {
      Log.w(TAG, "no app for $intent")
      false
    } catch (e: SecurityException) {
      Log.w(TAG, "not allowed: $intent", e)
      false
    } catch (e: Exception) {
      Log.w(TAG, "could not start $intent", e) // Step 10f: never fail silently
      false
    }
  }

  // The app is closing: free the voice engine
  override fun invalidate() {
    stopSpeaking()
    tts?.shutdown()
    tts = null
    ready = false
    super.invalidate()
  }

  companion object {
    const val NAME = "NativeSenseAgentDevice"
    // logcat tag: adb logcat -d -s SenseAgentDevice
    private const val TAG = "SenseAgentDevice"

    private val PACKAGES: Map<String, List<String>> =
        mapOf(
            "whatsapp" to listOf("com.whatsapp", "com.whatsapp.w4b"),
            "youtube" to listOf("com.google.android.youtube"),
            "maps" to listOf("com.google.android.apps.maps"),
            "googlemaps" to listOf("com.google.android.apps.maps"),
            "chrome" to listOf("com.android.chrome"),
            "gmail" to listOf("com.google.android.gm"),
            "facebook" to listOf("com.facebook.katana", "com.facebook.lite"),
            "messenger" to listOf("com.facebook.orca"),
            "instagram" to listOf("com.instagram.android"),
            "playstore" to listOf("com.android.vending"),
        )
  }
}
