package ai.weightmate.app

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.Locale

/**
 * Device speech input and read-aloud for the AI coach, without adding an Expo
 * package (and without needing `expo prebuild`).
 *
 * Speech recognition uses the system SpeechRecognizer service (needs the
 * RECORD_AUDIO runtime permission and a recognition service on the device);
 * read-aloud uses the system TextToSpeech engine. Both stay on the main thread,
 * which is where Android requires these APIs to be created and called.
 */
class VoiceModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var pendingSpeech: Promise? = null

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingSpeak: PendingSpeak? = null

    private data class PendingSpeak(val text: String, val lang: String, val promise: Promise)

    override fun getName() = "Voice"

    // ------------------------------------------------------------ recognition

    @ReactMethod
    fun isSpeechAvailable(promise: Promise) {
        try {
            promise.resolve(SpeechRecognizer.isRecognitionAvailable(reactApplicationContext))
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun startListening(lang: String, promise: Promise) {
        mainHandler.post {
            try {
                if (!SpeechRecognizer.isRecognitionAvailable(reactApplicationContext)) {
                    promise.reject("E_UNAVAILABLE", "Speech recognition is not available on this device")
                    return@post
                }

                // One session at a time: cancel whatever was running before.
                pendingSpeech?.reject("E_CANCELLED", "Listening restarted")
                pendingSpeech = null
                destroyRecognizer()

                val sr = SpeechRecognizer.createSpeechRecognizer(reactApplicationContext)
                recognizer = sr
                pendingSpeech = promise

                var finished = false
                fun finish(result: String?, code: String? = null, message: String? = null) {
                    if (finished) return
                    finished = true
                    if (pendingSpeech === promise) pendingSpeech = null
                    destroyRecognizer()
                    if (result != null) {
                        promise.resolve(result)
                    } else {
                        promise.reject(code ?: "E_FAILED", message ?: "Speech recognition failed")
                    }
                }

                sr.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {}
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {}
                    override fun onPartialResults(partialResults: Bundle?) {}
                    override fun onEvent(eventType: Int, params: Bundle?) {}

                    override fun onError(error: Int) {
                        val errorName = when (error) {
                            SpeechRecognizer.ERROR_AUDIO -> "audio"
                            SpeechRecognizer.ERROR_CLIENT -> "client"
                            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "permission"
                            SpeechRecognizer.ERROR_NETWORK -> "network"
                            SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network_timeout"
                            SpeechRecognizer.ERROR_NO_MATCH -> "no_match"
                            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy"
                            SpeechRecognizer.ERROR_SERVER -> "server"
                            SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "speech_timeout"
                            else -> "error_$error"
                        }
                        finish(null, "E_$errorName", "Speech recognition error: $errorName")
                    }

                    override fun onResults(results: Bundle?) {
                        val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        val text = matches?.firstOrNull()?.trim().orEmpty()
                        if (text.isEmpty()) {
                            finish(null, "E_NO_MATCH", "No speech recognized")
                        } else {
                            finish(text)
                        }
                    }
                })

                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                    putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, reactApplicationContext.packageName)
                }
                sr.startListening(intent)
            } catch (e: Exception) {
                destroyRecognizer()
                pendingSpeech = null
                promise.reject("E_START", e.message ?: "Failed to start listening")
            }
        }
    }

    @ReactMethod
    fun stopListening() {
        mainHandler.post {
            try {
                recognizer?.stopListening()
            } catch (_: Exception) {
                // no-op
            }
        }
    }

    @ReactMethod
    fun cancelListening() {
        mainHandler.post {
            pendingSpeech?.reject("E_CANCELLED", "Listening cancelled")
            pendingSpeech = null
            destroyRecognizer()
        }
    }

    private fun destroyRecognizer() {
        try {
            recognizer?.destroy()
        } catch (_: Exception) {
            // no-op
        }
        recognizer = null
    }

    // -------------------------------------------------------------------- TTS

    @ReactMethod
    fun speak(text: String, lang: String, promise: Promise) {
        mainHandler.post {
            try {
                val clean = text.trim()
                if (clean.isEmpty()) {
                    promise.resolve(false)
                    return@post
                }
                if (tts == null) ensureTts()
                if (ttsReady) {
                    promise.resolve(doSpeak(clean, lang))
                } else {
                    pendingSpeak?.promise?.reject("E_TTS_REPLACED", "Replaced by a newer utterance")
                    pendingSpeak = PendingSpeak(clean, lang, promise)
                }
            } catch (e: Exception) {
                promise.reject("E_TTS", e.message ?: "Text to speech failed")
            }
        }
    }

    @ReactMethod
    fun stopSpeaking() {
        mainHandler.post {
            try {
                tts?.stop()
            } catch (_: Exception) {
                // no-op
            }
        }
    }

    private fun ensureTts() {
        if (tts != null) return
        tts = TextToSpeech(reactApplicationContext) { status ->
            mainHandler.post {
                if (status == TextToSpeech.SUCCESS) {
                    ttsReady = true
                    tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}
                        override fun onDone(utteranceId: String?) {}
                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {}
                    })
                    val pending = pendingSpeak
                    pendingSpeak = null
                    if (pending != null) {
                        if (doSpeak(pending.text, pending.lang)) {
                            pending.promise.resolve(true)
                        } else {
                            pending.promise.reject("E_TTS", "Text to speech failed to start")
                        }
                    }
                } else {
                    ttsReady = false
                    val pending = pendingSpeak
                    pendingSpeak = null
                    pending?.promise?.reject("E_TTS_INIT", "Text to speech initialization failed")
                }
            }
        }
    }

    private fun doSpeak(text: String, lang: String): Boolean {
        val engine = tts ?: return false
        val locale = try {
            Locale.forLanguageTag(lang)
        } catch (_: Exception) {
            Locale.getDefault()
        }
        try {
            engine.language = locale
        } catch (_: Exception) {
            // keep engine default locale if this one is unavailable
        }
        val utteranceId = "wm-${System.currentTimeMillis()}"
        return engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId) == TextToSpeech.SUCCESS
    }

    override fun invalidate() {
        pendingSpeech?.reject("E_CANCELLED", "Module invalidated")
        pendingSpeech = null
        pendingSpeak?.promise?.reject("E_CANCELLED", "Module invalidated")
        pendingSpeak = null
        destroyRecognizer()
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (_: Exception) {
            // no-op
        }
        tts = null
        ttsReady = false
        super.invalidate()
    }
}
